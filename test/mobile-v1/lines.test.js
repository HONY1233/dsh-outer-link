import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { normalizeConfig, saveConfig } = await import('../../lib/mobile-v1/config.js')
const { hostLines, mountV1Lines } = await import('../../lib/mobile-v1/lines.js')
const { mountMobileV1 } = await import('../../lib/mobile-v1/index.js')

function freePort() {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}

async function waitForJson(url, attempts = 80) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url)
      if (response.ok) return response.json()
    } catch { /* not listening yet */ }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`ingress did not answer: ${url}`)
}

function fakeRegistry() {
  const entries = new Map()
  const mounts = {}
  const stops = {}
  return {
    entries,
    mounts,
    stops,
    adopt({ name, fingerprint, providers, mount }) {
      let entry = entries.get(name)
      if (providers && typeof providers === 'object') {
        entry = entry || { fingerprint: null, door: null, providers: {}, disposers: [] }
        entry.providers = { ...entry.providers, ...providers }
        entries.set(name, entry)
      }
      if (typeof mount !== 'function') return entry ? entry.door : null
      if (entry && entry.door && fingerprint === entry.fingerprint) return entry.door
      if (entry && entry.door && typeof entry.door.stop === 'function') {
        stops[name] = (stops[name] ?? 0) + 1
        try { entry.door.stop() } catch { /* stopped */ }
      }
      entry = entry || { providers: {} }
      entry.fingerprint = fingerprint
      entry.providers = entry.providers ?? {}
      const bag = {
        provider: (key) => (typeof entry.providers[key] === 'function' ? entry.providers[key] : null),
        warn: () => {},
        effect: (fn) => { const dispose = fn(); entry.disposers.push(dispose); return dispose },
      }
      entry.door = mount(bag)
      entries.set(name, entry)
      mounts[name] = (mounts[name] ?? 0) + 1
      return entry.door
    },
  }
}

function fakeContext(registry) {
  const effects = []
  return {
    effects,
    ctx: {
      logger: { info() {}, warn() {}, error() {} },
      on() {
        return () => true
      },
      effect(fn) {
        const dispose = fn()
        effects.push(dispose)
        return dispose
      },
      get(name) {
        if (name === 'dshMobileTransportExtraLines') return registry ?? null
        return null
      },
      webServer: {
        port: 4000,
        host: '127.0.0.1',
        register() {
          return () => {}
        },
        registerUpgrade() {
          return () => {}
        },
      },
    },
  }
}

test('hostLines publishes LAN and tailnet ingress addresses only when ingress is non-loopback', () => {
  const interfaces = {
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }],
    tailscale0: [{ address: '100.64.1.9', family: 'IPv4', internal: false }],
  }
  const lanConfig = normalizeConfig({ enabled: true, ingress: { enabled: true, host: '0.0.0.0', port: 51887 } })
  assert.deepEqual(hostLines(lanConfig, {}, interfaces), [
    { url: 'http://192.168.1.20:51887', name: '局域网', transport: 'http', source: 'host' },
    { url: 'http://100.64.1.9:51887', name: 'Tailscale', transport: 'http', source: 'host' },
  ])

  const loopbackConfig = normalizeConfig({ enabled: true, ingress: { enabled: true, host: '127.0.0.1', port: 51887 } })
  assert.deepEqual(hostLines(loopbackConfig, {}, interfaces), [])

  const tailnetConfig = normalizeConfig({ enabled: true, ingress: { enabled: true, host: '100.100.2.3', port: 51887 } })
  assert.deepEqual(hostLines(tailnetConfig, {}, interfaces), [
    { url: 'http://100.100.2.3:51887', name: 'Tailscale', transport: 'http', source: 'host' },
  ])
})

test('hostLines keeps provider channel metadata when it overlaps the Cloudflare door line', () => {
  const config = normalizeConfig({
    enabled: true,
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
    cloudflare: { enabled: true, mode: 'named', token: 'secret-token', hostname: 'dsh.example.com' },
  })
  const doors = {
    cloudflare: { lines: () => [{ url: 'https://dsh.example.com', name: 'Raw Door', transport: 'http', source: 'host' }] },
  }
  const providerLine = {
    url: 'https://dsh.example.com/',
    name: 'Door',
    transport: 'http',
    source: 'host',
    channel: 'cloudflared',
    accessLayer: [],
    rotates: false,
  }
  const merged = hostLines(config, doors, {}, [providerLine])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].channel, 'cloudflared')
  assert.equal(merged[0].name, 'Door')
  const suppressed = hostLines(config, doors, {}, [providerLine], { includeCloudflareDoor: false })
  assert.equal(suppressed.length, 1)
  assert.equal(suppressed[0].channel, 'cloudflared')
  assert.ok(!JSON.stringify(merged).includes('secret-token'))
})

test('hostLines merges Cloudflare lines without leaking secrets', () => {
  const config = normalizeConfig({
    enabled: true,
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
    cloudflare: { enabled: true, mode: 'named', token: 'secret-token', hostname: 'dsh.example.com' },
  })
  const lines = hostLines(config, {
    cloudflare: { lines: () => [{ url: 'https://dsh.example.com', name: '家里', transport: 'http', source: 'host' }] },
  }, {})
  assert.deepEqual(lines, [{ url: 'https://dsh.example.com', name: '家里', transport: 'http', source: 'host' }])
  assert.ok(!JSON.stringify(lines).includes('cf-test-token'))
})

test('same-fingerprint reload adopts the existing ingress door and refreshes its upstream port', { timeout: 15_000 }, async () => {
  let marker = 'upstream-a'
  const upstreamA = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ marker }))
  })
  const portA = await listen(upstreamA)
  const ingressPort = await freePort()
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'lines1',
    ingress: { enabled: true, host: '127.0.0.1', port: ingressPort },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const registry = fakeRegistry()
  const first = fakeContext(registry)
  const mounted1 = mountV1Lines(first.ctx, config, { webPort: portA })
  assert.equal(mounted1.continuity, true)
  const door = mounted1.doors.ingress
  assert.deepEqual(await waitForJson(`http://127.0.0.1:${ingressPort}/api/mobile/v1/health`), { marker: 'upstream-a' })

  // Second generation: same fingerprint and same door, new host port provider.
  const upstreamB = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ marker: 'upstream-b' }))
  })
  const portB = await listen(upstreamB)
  const second = fakeContext(registry)
  const mounted2 = mountV1Lines(second.ctx, config, { webPort: portB })
  assert.equal(mounted2.doors.ingress, door)
  assert.equal(registry.mounts['mobile-v1-ingress'], 1)
  assert.equal(registry.entries.get('mobile-v1-ingress').providers.upstreamPort(), portB)
  assert.deepEqual(await waitForJson(`http://127.0.0.1:${ingressPort}/api/mobile/v1/health`), { marker: 'upstream-b' })

  // Different port fingerprint stops the old door and mounts a new one.
  const nextPort = await freePort()
  const third = fakeContext(registry)
  const changedConfig = normalizeConfig({
    enabled: true,
    instanceId: 'lines1',
    ingress: { enabled: true, host: '127.0.0.1', port: nextPort },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const mounted3 = mountV1Lines(third.ctx, changedConfig, { webPort: portB })
  assert.notEqual(mounted3.doors.ingress, door)
  assert.equal(registry.mounts['mobile-v1-ingress'], 2)
  assert.equal(registry.stops['mobile-v1-ingress'], 1)
  assert.deepEqual(await waitForJson(`http://127.0.0.1:${nextPort}/api/mobile/v1/health`), { marker: 'upstream-b' })

  await mounted3.doors.ingress.stop()
  for (const server of [upstreamA, upstreamB]) {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  }
})

test('disabling a door disposes the adopted instance', () => {
  const registry = fakeRegistry()
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'lines2',
    ingress: { enabled: true, host: '127.0.0.1', port: 1 },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  // Avoid binding port 1: use a no-op-like path by stopping immediately after adopt.
  const first = fakeContext(registry)
  const mounted = mountV1Lines(first.ctx, config, { webPort: 4000 })
  const door = mounted.doors.ingress
  assert.ok(door)
  const disabledConfig = normalizeConfig({
    enabled: true,
    instanceId: 'lines2',
    ingress: { enabled: false, host: '127.0.0.1', port: 1 },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const second = fakeContext(registry)
  const next = mountV1Lines(second.ctx, disabledConfig, { webPort: 4000 })
  assert.equal(next.doors.ingress.status().enabled, false)
  assert.equal(registry.stops['mobile-v1-ingress'], 1)
  return door.stop()
})

test('legacy shells without the registry fall back to direct mount and report restart continuity', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-lines-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    saveConfig({ enabled: true, instanceId: 'legacy1', discovery: { enabled: false }, rtc: { enabled: false } }, { path: join(dir, 'mobile-v1.json') })
    const { ctx } = fakeContext(null)
    const routes = []
    const upgrades = []
    ctx.webServer.register = (route) => { routes.push(route); return () => {} }
    ctx.webServer.registerUpgrade = (route) => { upgrades.push(route); return () => {} }
    const result = mountMobileV1(ctx, { instanceId: 'host', webPort: 4000 })
    assert.equal(result.enabled, true)
    assert.equal(result.continuity, false)
    assert.equal(result.status().restartRequiredForContinuity, true)
    const capabilities = routes.find((route) => route.path === '/api/mobile/v1/capabilities')
    assert.ok(capabilities)
    const res = {
      statusCode: 200,
      headers: {},
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers) },
      end() {},
    }
    // Invoke handler with a minimal request and parse through a capture shim.
    let payload = ''
    res.end = (chunk) => { payload += chunk ? String(chunk) : '' }
    const req = {
      method: 'GET',
      url: '/api/mobile/v1/capabilities',
      headers: { host: '127.0.0.1:3090' },
      socket: { remoteAddress: '127.0.0.1' },
      on() {},
      destroy() {},
    }
    await capabilities.handler(req, res)
    assert.equal(JSON.parse(payload).restartRequiredForContinuity, true)
    assert.deepEqual(upgrades, [])
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('direct-mount fallback still exposes provider lines', () => {
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'lines3',
    ingress: { enabled: false, host: '127.0.0.1', port: 51887 },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const { ctx } = fakeContext(null)
  const mounted = mountV1Lines(ctx, config, {
    webPort: 4000,
    providerLines: () => [{
      url: 'https://zero.example.com/',
      name: 'ZeroNews',
      transport: 'http',
      source: 'host',
      channel: 'zeronews',
      accessLayer: [],
      rotates: false,
    }],
  })
  assert.equal(mounted.continuity, false)
  const rows = mounted.lines()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].channel, 'zeronews')
})
