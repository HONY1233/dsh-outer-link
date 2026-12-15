import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import test from 'node:test'

import { WebSocket, WebSocketServer } from 'ws'

import { allowed, createIngressDoor, installIngress } from '../../lib/mobile-v2/ingress.js'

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
    if (req.url === '/api/mobile/v2/health') {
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
    { basePath: '/api/mobile/v2', ingress: { enabled: true, host: '127.0.0.1', port } },
  )

  const response = await waitFor(`http://127.0.0.1:${port}/api/mobile/v2/health`)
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
    { basePath: '/api/mobile/v2', ingress: { enabled: true, host: '127.0.0.1', port } },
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

test('allowlist covers only the v2 base and signaling', () => {
  assert.equal(allowed('/api/mobile/v2/health', '/api/mobile/v2'), true)
  assert.equal(allowed('/api/mobile/v2/sessions/1/stream?x=1', '/api/mobile/v2'), true)
  assert.equal(allowed('/rtc/ws', '/api/mobile/v2'), true)
  assert.equal(allowed('/api/mobile/v20/health', '/api/mobile/v2'), false)
  assert.equal(allowed('/rtc/wsx', '/api/mobile/v2'), false)
  assert.equal(allowed('/', '/api/mobile/v2'), false)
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
    { basePath: '/api/mobile/v2', ingress: { enabled: true, host: '127.0.0.1', port } },
    {
      provider: (key) => {
        if (key === 'upstreamPort') return () => targetPort
        if (key === 'hostAddress') return () => '127.0.0.2'
        if (key === 'logger') return () => ({ info() {}, warn() {} })
        return null
      },
    },
  )
  const response = await waitFor(`http://127.0.0.1:${port}/api/mobile/v2/health`)
  assert.deepEqual(await response.json(), { host: '127.0.0.2' })
  await door.stop()
  await new Promise((resolve) => target.close(resolve))
})
