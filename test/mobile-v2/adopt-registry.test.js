import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import test from 'node:test'

const { normalizeConfig } = await import('../../lib/mobile-v2/config.js')
const { mountV2Lines } = await import('../../lib/mobile-v2/lines.js')
const { createOptionalLineRegistry } = await import('../../lib/shell/optional-lines.js')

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

function upstreamServer(marker) {
  return http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ marker }))
  })
}

function shellContext() {
  const disposers = []
  return {
    disposers,
    ctx: {
      effect(fn) {
        const dispose = fn()
        disposers.push(dispose)
        return dispose
      },
    },
  }
}

function generationContext(registry) {
  const disposers = []
  return {
    disposers,
    ctx: {
      logger: { info() {}, warn() {}, error() {} },
      on() { return () => true },
      effect(fn) {
        const dispose = fn()
        disposers.push(dispose)
        return dispose
      },
      get(name) {
        if (name === 'dshMobileTransportExtraLines') return registry
        return null
      },
      webServer: {
        port: 0,
        host: '127.0.0.1',
        register() { return () => {} },
        registerUpgrade() { return () => {} },
      },
    },
  }
}

test('real optional-line registry keeps the ingress door across generations and stops it on shell dispose', { timeout: 20_000 }, async () => {
  const upstreamA = upstreamServer('gen-a')
  const upstreamB = upstreamServer('gen-b')
  const portA = await listen(upstreamA)
  const portB = await listen(upstreamB)
  const ingressPort = await freePort()
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'adopt01',
    ingress: { enabled: true, host: '127.0.0.1', port: ingressPort },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const shell = shellContext()
  const registry = createOptionalLineRegistry({ ctx: shell.ctx })
  try {
    const gen1 = generationContext(registry)
    const first = mountV2Lines(gen1.ctx, config, { webPort: portA })
    assert.equal(first.continuity, true)
    const door = registry.get('mobile-v2-ingress')
    assert.ok(door)
    assert.equal(first.doors.ingress, door)
    assert.deepEqual(await waitForJson(`http://127.0.0.1:${ingressPort}/api/mobile/v2/health`), { marker: 'gen-a' })

    // Generation swap: disposal of gen1 does not stop the adopted door.
    for (const dispose of gen1.disposers) dispose()
    const gen2 = generationContext(registry)
    const second = mountV2Lines(gen2.ctx, config, { webPort: portB })
    assert.equal(second.doors.ingress, door)
    assert.equal(registry.get('mobile-v2-ingress'), door)
    assert.deepEqual(await waitForJson(`http://127.0.0.1:${ingressPort}/api/mobile/v2/health`), { marker: 'gen-b' })
  } finally {
    for (const dispose of shell.disposers) {
      try { dispose() } catch { /* shell already disposed */ }
    }
    for (const server of [upstreamA, upstreamB]) {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    }
  }
  assert.equal(registry.get('mobile-v2-ingress'), null)
})
