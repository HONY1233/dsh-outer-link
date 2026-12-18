import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import test from 'node:test'

import { WebSocket, WebSocketServer } from 'ws'

import { allowed, createIngressDoor, installIngress } from '../../lib/mobile-v1/ingress.js'
import { normalizeConfig } from '../../lib/mobile-v1/config.js'
import { registerRoutes } from '../../lib/mobile-v1/routes.js'

function freePort() {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

async function waitFor(url, attempts = 50) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url)
      if (response.ok) return response
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`ingress did not start: ${url}`)
}

test('forwards only the mobile API and rewrites Host', { timeout: 15_000 }, async () => {
  let seenHost = ''
  let seenForwarded = ''
  const target = http.createServer((req, res) => {
    seenHost = req.headers.host
    seenForwarded = req.headers['x-forwarded-host'] ?? ''
    if (req.url === '/api/mobile/v1/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"ok":true}')
      return
    }
    res.writeHead(404).end()
  })
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
  const targetPort = target.address().port

  const port = await freePort()
  const disposers = []
  installIngress(
    {
      webServer: { port: targetPort },
      logger: { info() {}, warn() {} },
      effect(factory) {
        disposers.push(factory())
      },
    },
    { basePath: '/api/mobile/v1', ingress: { enabled: true, host: '127.0.0.1', port } },
  )

  const response = await waitFor(`http://127.0.0.1:${port}/api/mobile/v1/health`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  assert.equal(seenHost, `127.0.0.1:${targetPort}`)
  assert.equal(seenForwarded, `127.0.0.1:${port}`)

  const blocked = await fetch(`http://127.0.0.1:${port}/api/other`)
  assert.equal(blocked.status, 404)
  await blocked.text()

  for (const dispose of disposers) dispose()
  await new Promise((resolve) => target.close(resolve))
})

test('proxies websocket upgrades for signaling', { timeout: 15_000 }, async () => {
  let upgradeHost = ''
  const wss = new WebSocketServer({ noServer: true })
  const target = http.createServer((req, res) => res.writeHead(404).end())
  target.on('upgrade', (req, socket, head) => {
    upgradeHost = req.headers.host ?? ''
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (data) => ws.send(`echo:${String(data)}`))
    })
  })
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
  const targetPort = target.address().port

  const port = await freePort()
  const disposers = []
  installIngress(
    {
      webServer: { port: targetPort },
      logger: { info() {}, warn() {} },
      effect(factory) {
        disposers.push(factory())
      },
    },
    { basePath: '/api/mobile/v1', ingress: { enabled: true, host: '127.0.0.1', port } },
  )

  const ws = new WebSocket(`ws://127.0.0.1:${port}/rtc/ws`)
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  const reply = new Promise((resolve) => ws.once('message', (data) => resolve(String(data))))
  ws.send('hello')
  assert.equal(await reply, 'echo:hello')
  assert.equal(upgradeHost, `127.0.0.1:${targetPort}`)

  ws.terminate()
  for (const dispose of disposers) dispose()
  for (const client of wss.clients) client.terminate()
  wss.close()
  target.closeAllConnections?.()
  await new Promise((resolve) => target.close(resolve))
})

test('allowlist covers only the v1 base and signaling', () => {
  assert.equal(allowed('/api/mobile/v1/health', '/api/mobile/v1'), true)
  assert.equal(allowed('/api/mobile/v1/sessions/1/stream?x=1', '/api/mobile/v1'), true)
  assert.equal(allowed('/rtc/ws', '/api/mobile/v1'), true)
  assert.equal(allowed('/api/mobile/v10/health', '/api/mobile/v1'), false)
  assert.equal(allowed('/rtc/wsx', '/api/mobile/v1'), false)
  assert.equal(allowed('/', '/api/mobile/v1'), false)
})


test('forwards to a non-default upstream bind host', { timeout: 15_000 }, async () => {
  const target = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"host":"127.0.0.2"}')
  })
  await new Promise((resolve) => target.listen(0, '127.0.0.2', resolve))
  const targetPort = target.address().port
  const port = await freePort()
  const door = createIngressDoor(
    { basePath: '/api/mobile/v1', ingress: { enabled: true, host: '127.0.0.1', port } },
    {
      provider: (key) => {
        if (key === 'upstreamPort') return () => targetPort
        if (key === 'hostAddress') return () => '127.0.0.2'
        if (key === 'logger') return () => ({ info() {}, warn() {} })
        return null
      },
    },
  )
  const response = await waitFor(`http://127.0.0.1:${port}/api/mobile/v1/health`)
  assert.deepEqual(await response.json(), { host: '127.0.0.2' })
  await door.stop()
  await new Promise((resolve) => target.close(resolve))
})

function rawRequest(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.end()
  })
}

async function rawRequestReady(port, path, headers = {}) {
  let lastError
  for (let i = 0; i < 60; i += 1) {
    try {
      return await rawRequest(port, path, headers)
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  throw lastError
}

test('external channel requests cross ingress Host rewrite into the v1 trust fence', { timeout: 15_000 }, async () => {
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'ing1',
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const routes = []
  registerRoutes({
    effect(factory) { return factory() },
    on() { return () => true },
    logger: { error() {}, warn() {}, info() {}, debug() {} },
    webServer: {
      register(route) { routes.push(route); return () => {} },
      registerUpgrade() { return () => {} },
    },
  }, config, {
    hostLines: () => [{
      url: 'https://zero.example.com/',
      name: 'ZeroNews',
      transport: 'http',
      source: 'host',
      channel: 'zeronews',
      accessLayer: [],
      rotates: false,
    }],
  })
  const capabilities = routes.find((route) => route.path === '/api/mobile/v1/capabilities')
  assert.ok(capabilities)
  const seen = []
  const target = http.createServer((req, res) => {
    seen.push({ host: req.headers.host, forwardedHost: req.headers['x-forwarded-host'], forwardedFor: req.headers['x-forwarded-for'] })
    void capabilities.handler(req, res)
  })
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
  const targetPort = target.address().port
  const port = await freePort()
  const door = createIngressDoor(
    normalizeConfig({ ...config, ingress: { enabled: true, host: '127.0.0.1', port } }),
    {
      provider: (key) => {
        if (key === 'upstreamPort') return () => targetPort
        if (key === 'hostAddress') return () => '127.0.0.1'
        if (key === 'logger') return () => ({ info() {}, warn() {} })
        return null
      },
    },
  )
  try {
    const ok = await rawRequestReady(port, '/api/mobile/v1/capabilities', {
      host: 'zero.example.com',
      'x-forwarded-host': 'zero.example.com',
      'x-forwarded-for': '203.0.113.9',
      origin: 'https://zero.example.com',
    })
    // Browser Origin from an external hostname is not echoed trust; native
    // clients omit it. This assertion documents the fence answer.
    assert.equal(ok.status, 403)

    const native = await rawRequestReady(port, '/api/mobile/v1/capabilities', {
      host: 'zero.example.com',
      'x-forwarded-host': 'zero.example.com',
      'x-forwarded-for': '203.0.113.9',
    })
    assert.equal(native.status, 200)
    const body = JSON.parse(native.body)
    assert.equal(body.proto, 1)
    assert.equal(body.lines.find((row) => row.channel === 'zeronews').url, 'https://zero.example.com/')
    const upstream = seen.at(-1)
    assert.equal(upstream.host, `127.0.0.1:${targetPort}`)
    assert.equal(upstream.forwardedHost, 'zero.example.com')
    assert.match(upstream.forwardedFor, /203\.0\.113\.9/)

    const blocked = await rawRequest(port, '/api/other', { host: 'zero.example.com' })
    assert.equal(blocked.status, 404)

    const direct = await rawRequest(targetPort, '/api/mobile/v1/capabilities', {
      host: 'zero.example.com',
      'x-forwarded-host': '127.0.0.1:3090',
      'x-forwarded-for': '127.0.0.1',
    })
    assert.equal(direct.status, 403)
    assert.equal(JSON.parse(direct.body).error.code, 'FORBIDDEN_ORIGIN')

    const crossSite = await rawRequestReady(port, '/api/mobile/v1/capabilities', {
      host: 'zero.example.com',
      'sec-fetch-site': 'cross-site',
    })
    assert.equal(crossSite.status, 403)
    assert.equal(JSON.parse(crossSite.body).error.code, 'FORBIDDEN_ORIGIN')
  } finally {
    await door.stop()
    target.closeAllConnections?.()
    await new Promise((resolve) => target.close(resolve))
  }
})
