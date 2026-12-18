import assert from 'node:assert/strict'
import net from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { normalizeConfig } from '../../lib/mobile-v1/config.js'
import { createProviderService } from '../../lib/mobile-v1/providers.js'
import { createProviderRuntime } from '../../lib/mobile-v1/provider-runtime.js'
import { mountMobileV1 } from '../../lib/mobile-v1/index.js'

const adminActor = { scope: 'admin', sixStepVerified: true }

function freePort() {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

function tempHome(relay) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-provider-runtime-'))
  if (relay !== undefined) writeFileSync(join(dir, 'relay.json'), JSON.stringify(relay))
  return dir
}

const interfaces = {
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
  eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }],
  tailscale0: [{ address: '100.64.1.9', family: 'IPv4', internal: false }],
}

test('runtime discovers host provider lines from public relay facts and tailnet interfaces', () => {
  const home = tempHome({
    zeroNewsUrl: 'https://zero.example.com/tunnel',
    cloudflareNamedUrl: 'https://named.example.com',
    cloudflareUrl: 'https://quick.trycloudflare.com',
    jdxbUrl: 'https://map.example.com/app',
    secretToken: 'super-secret-token',
  })
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'rt1',
    ingress: { enabled: true, host: '0.0.0.0', port: 51887 },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const service = createProviderService({ audit: () => {} })
  const runtime = createProviderRuntime({ config, service, home, interfaces })
  try {
    const report = runtime.refresh()
    assert.equal(report.filter((row) => row.adopted).length, 4)
    const byChannel = Object.fromEntries(service.lines().map((row) => [row.channel, row]))
    assert.equal(byChannel.cloudflared.url, 'https://named.example.com/')
    assert.equal(byChannel.cloudflared.rotates, false)
    assert.equal(byChannel.cloudflared.source, 'host')
    assert.equal(byChannel.zeronews.url, 'https://zero.example.com/tunnel')
    assert.equal(byChannel.zeronews.rotates, false)
    assert.equal(byChannel['iepose-map'].url, 'https://map.example.com/app')
    assert.equal(byChannel['iepose-map'].rotates, true)
    assert.equal(byChannel.tailnet.url, 'http://100.64.1.9:51887/')
    assert.equal(byChannel.tailnet.channel, 'tailnet')
    assert.ok(!service.lines().some((row) => row.url.includes('trycloudflare')))
    assert.ok(!JSON.stringify(service.lines()).includes('secret-token'))
    assert.ok(!JSON.stringify(service.statusRows()).includes('secret-token'))
    for (const provider of ['tailnet', 'cloudflared', 'zeronews', 'iepose']) {
      assert.equal(service.stateOf(provider), 'online')
    }
    assert.equal(service.linesRevision(), 4)

    // Idempotent refresh: no revision bump when nothing changed.
    runtime.refresh()
    assert.equal(service.linesRevision(), 4)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('runtime refreshes online channel URLs but respects panel unbind and preserves other channels', () => {
  const home = tempHome({ zeroNewsUrl: 'https://old.example.com', jdxbUrl: 'https://map-old.example.com' })
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'rt2',
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const service = createProviderService({ audit: () => {} })
  const runtime = createProviderRuntime({ config, service, home, interfaces })
  try {
    runtime.refresh()
    assert.equal(service.stateOf('zeronews'), 'online')
    const rev = service.linesRevision()

    writeFileSync(join(home, 'relay.json'), JSON.stringify({ zeroNewsUrl: 'https://new.example.com', jdxbUrl: 'https://map-new.example.com' }))
    runtime.refresh()
    assert.equal(service.lines().find((row) => row.channel === 'zeronews').url, 'https://new.example.com/')
    assert.equal(service.linesRevision(), rev + 2)

    // Unbind is panel-owned; later discovery must not silently re-publish.
    service.write({ provider: 'zeronews', action: 'unbind', actor: adminActor, confirmed: true, requestId: 'unbind-z' })
    assert.equal(service.stateOf('zeronews'), 'revoked')
    runtime.refresh()
    assert.equal(service.stateOf('zeronews'), 'revoked')
    assert.equal(service.lines().filter((row) => row.channel === 'zeronews').length, 0)

    // Rebind iepose manually with map+mesh; discovery replaces only the map channel.
    service.write({ provider: 'iepose', action: 'unbind', actor: adminActor, confirmed: true, requestId: 'i-unbind' })
    service.write({ provider: 'iepose', action: 'login', actor: adminActor, confirmed: true, requestId: 'i-login' })
    service.write({
      provider: 'iepose', action: 'bind', actor: adminActor, confirmed: true, requestId: 'i-bind',
      payload: {
        channels: [
          { channel: 'iepose-map', url: 'https://manual-map.example.com' },
          { channel: 'iepose-mesh', url: 'http://100.66.1.2:8080' },
        ],
      },
    })
    const originalMesh = service.lines().find((row) => row.channel === 'iepose-mesh')
    assert.ok(originalMesh)
    runtime.refresh()
    const rows = service.lines()
    assert.equal(rows.find((row) => row.channel === 'iepose-map').url, 'https://map-new.example.com/')
    assert.equal(rows.find((row) => row.channel === 'iepose-mesh').url, 'http://100.66.1.2:8080/')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('runtime fails closed without ingress and rejects plain HTTP or malformed mappings', () => {
  const home = tempHome({
    zeroNewsUrl: 'http://plain.example.com',
    cloudflareUrl: 'https://quick.trycloudflare.com',
    jdxbUrl: 'http://100.66.1.2:8080',
  })
  const disabled = normalizeConfig({
    enabled: true,
    instanceId: 'rt3',
    ingress: { enabled: false, host: '127.0.0.1', port: 51887 },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const service = createProviderService({ audit: () => {} })
  const runtime = createProviderRuntime({ config: disabled, service, home, interfaces })
  try {
    runtime.refresh()
    assert.deepEqual(service.lines(), [])
    assert.equal(service.linesRevision(), 0)

    const enabled = normalizeConfig({
      enabled: true,
      instanceId: 'rt3',
      ingress: { enabled: true, host: '127.0.0.1', port: 51888 },
      discovery: { enabled: false },
      rtc: { enabled: false },
    })
    const active = createProviderRuntime({ config: enabled, service, home, interfaces })
    active.refresh()
    const byChannel = Object.fromEntries(service.lines().map((row) => [row.channel, row]))
    assert.equal(byChannel.cloudflared.url, 'https://quick.trycloudflare.com/')
    assert.equal(byChannel.cloudflared.rotates, true)
    assert.equal(byChannel['iepose-mesh'].url, 'http://100.66.1.2:8080/')
    assert.equal(byChannel.zeronews, undefined)
    // Tailnet is not published for loopback ingress and Funnel URLs never appear.
    assert.equal(byChannel.tailnet, undefined)
    const serialized = JSON.stringify(service.lines())
    assert.ok(!serialized.includes('ts.net'))
    assert.ok(!serialized.includes('authenticatedUrl'))
    assert.ok(!serialized.includes('funnel'))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('runtime prefers the active Cloudflare door over relay state and never exposes its token', () => {
  const home = tempHome({ cloudflareNamedUrl: 'https://old.example.com' })
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'rt4',
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
    cloudflare: { enabled: true, mode: 'named', binary: 'cloudflared', token: 'cf-token-test-value', hostname: 'door.example.com', name: 'Door' },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const service = createProviderService({ audit: () => {} })
  const runtime = createProviderRuntime({
    config,
    service,
    home,
    interfaces,
    doors: { cloudflare: { lines: () => [{ url: 'https://door.example.com', name: 'Door', transport: 'http', source: 'host' }] } },
  })
  try {
    runtime.refresh()
    assert.equal(service.lines()[0].url, 'https://door.example.com/')
    assert.equal(service.lines()[0].channel, 'cloudflared')
    assert.ok(!JSON.stringify(service.lines()).includes('cf-door-token'))
    assert.ok(!JSON.stringify(service.statusRows()).includes('cf-door-token'))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('mountMobileV1 wires discovered provider lines and revision into capabilities', async () => {
  const dir = tempHome({ zeroNewsUrl: 'https://zero.example.com' })
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const port = await freePort()
  try {
    writeFileSync(join(dir, 'mobile-v1.json'), JSON.stringify({
      enabled: true,
      instanceId: 'rt5',
      ingress: { enabled: true, host: '127.0.0.1', port },
      discovery: { enabled: false },
      rtc: { enabled: false },
    }))
    const routes = []
    const disposers = []
    const ctx = {
      get() { return null },
      on() { return () => true },
      effect(factory) {
        const dispose = factory()
        if (typeof dispose === 'function') disposers.push(dispose)
        return dispose
      },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      webServer: {
        host: '127.0.0.1',
        port: 3090,
        register(route) { routes.push(route); return () => {} },
        registerUpgrade() { return () => {} },
      },
    }
    const mounted = mountMobileV1(ctx, { instanceId: 'host', webPort: 3090 })
    assert.equal(mounted.enabled, true)
    assert.equal(mounted.providers.stateOf('zeronews'), 'online')
    assert.equal(mounted.providers.linesRevision(), 1)
    const capabilities = routes.find((route) => route.path === '/api/mobile/v1/capabilities')
    assert.ok(capabilities)
    let payload = ''
    const res = {
      statusCode: 200,
      headers: {},
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers) },
      end(chunk) { if (chunk !== undefined) payload += String(chunk) },
    }
    await capabilities.handler({
      method: 'GET',
      url: '/api/mobile/v1/capabilities',
      headers: { host: '127.0.0.1:3090' },
      socket: { remoteAddress: '127.0.0.1' },
    }, res)
    assert.equal(res.statusCode, 200)
    const body = JSON.parse(payload)
    assert.equal(body.linesRevision, 1)
    const line = body.lines.find((row) => row.channel === 'zeronews')
    assert.ok(line)
    assert.equal(line.url, 'https://zero.example.com/')
    assert.equal(line.source, 'host')
    // Provider state is a panel concept and never enters capabilities.
    assert.equal(JSON.stringify(body).includes('"authorizing"'), false)
    await new Promise((resolve) => setTimeout(resolve, 25))
    for (const dispose of disposers.reverse()) {
      try { await dispose() } catch { /* cleanup */ }
    }
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('provider runtime exposes low-frequency six-channel push probing without timers', async () => {
  const calls = []
  const probe = async (channel) => {
    calls.push(channel)
    return channel === 'lan' ? { ok: true } : { ok: false, errorCode: 'offline' }
  }
  const home = tempHome({ zeroNewsUrl: 'https://zero.example.com' })
  const service = createProviderService({ audit: () => {} })
  let clock = 1000
  const runtime = createProviderRuntime({
    config: normalizeConfig({
      instanceId: 'rt6',
      ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
      discovery: { enabled: false },
      rtc: { enabled: false },
    }),
    service,
    home,
    interfaces: {},
    probe,
    now: () => clock,
  })
  try {
    runtime.refresh()
    const first = await runtime.probePushHealth()
    assert.equal(first.probed.length, 6)
    assert.equal(runtime.pushHealth.status().lastSuccessChannel, 'lan')
    assert.equal(runtime.pushHealth.status().allDown, false)
    clock += 1000
    const early = await runtime.probePushHealth()
    assert.equal(early.probed.length, 0)
    assert.equal(calls.length, 6)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('provider runtime default probe checks the live line health endpoint', async () => {
  const home = tempHome({ zeroNewsUrl: 'https://zero.example.com' })
  const service = createProviderService({ audit: () => {} })
  const seen = []
  const runtime = createProviderRuntime({
    config: normalizeConfig({
      instanceId: 'rt7',
      ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
      discovery: { enabled: false },
      rtc: { enabled: false },
    }),
    service,
    home,
    interfaces: {},
    fetchImpl: async (url) => {
      seen.push(String(url))
      return { ok: true, status: 200 }
    },
  })
  try {
    runtime.refresh()
    const result = await runtime.probePushHealth()
    assert.equal(result.status.lastSuccessChannel, 'zeronews')
    assert.ok(seen.some((url) => url === 'https://zero.example.com/api/mobile/v1/health'))
    assert.equal(result.status.channels.find((row) => row.channel === 'zeronews').state, 'healthy')
    assert.equal(result.status.channels.find((row) => row.channel === 'lan').state, 'down')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
