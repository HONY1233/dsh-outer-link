import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const home = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-lan-'))
process.env.DSH_HOME = home
const require = createRequire(import.meta.url)
const { createLanProxy } = require('../../lib/relay/lan-proxy.js')
const { WebSocketServer, WebSocket } = require('ws')

const BASE = '/api/mobile/v1'

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}

async function waitForHttp(url, attempts = 80) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url)
      if (response.status !== 0) return response
    } catch { /* not listening yet */ }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`proxy did not start: ${url}`)
}

test('unified v1 requests bypass legacy authentication and are not served from the v1 snapshot', { timeout: 20_000 }, async () => {
  let seenAuth = 'missing'
  let seenPath = ''
  const upstream = http.createServer((req, res) => {
    seenAuth = req.headers.authorization ?? ''
    seenPath = req.url
    if (req.url === `${BASE}/health`) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, service: 'dsh-mobile' }))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: false }))
  })
  const upstreamPort = await listen(upstream)

  const proxy = createLanProxy({
    lanPort: 0,
    ingressPort: 0,
    ipv4Enabled: true,
    pairingCode: '123456',
    instanceId: 'v1test01',
    lanSecret: 'secret',
    upstreamPort,
    upstreamHost: '127.0.0.1',
    readSnapshot: () => ({ ok: true, shouldNeverBeUsed: true }),
    onLog: () => {},
  })
  await proxy.start()
  try {
    const port = proxy.port()
    const response = await waitForHttp(`http://127.0.0.1:${port}${BASE}/health`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true, service: 'dsh-mobile' })
    assert.equal(seenPath, `${BASE}/health`)
    assert.equal(seenAuth, '', 'v1 credentials must not be injected into v2 requests')

    // A v1 path without a credential still gets the anonymous 404 treatment.
    const denied = await fetch(`http://127.0.0.1:${port}/api/other`)
    assert.equal(denied.status, 404)
    assert.equal(seenPath, `${BASE}/health`, 'denied request must not reach the upstream')
  } finally {
    await proxy.stop()
    upstream.closeAllConnections?.()
    await new Promise((resolve) => upstream.close(resolve))
    rmSync(home, { recursive: true, force: true })
  }
})

test('unified v1 websocket upgrades are tunneled to the upstream without v1 auth', { timeout: 20_000 }, async () => {
  const wss = new WebSocketServer({ noServer: true })
  const target = http.createServer((req, res) => res.writeHead(404).end())
  let upgradePath = ''
  let upgradeAuth = 'missing'
  target.on('upgrade', (req, socket, head) => {
    upgradePath = req.url
    upgradeAuth = req.headers.authorization ?? ''
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (data) => ws.send(`echo:${String(data)}`))
    })
  })
  const upstreamPort = await listen(target)

  const proxy = createLanProxy({
    lanPort: 0,
    ingressPort: 0,
    ipv4Enabled: true,
    pairingCode: '123456',
    instanceId: 'v1test01',
    lanSecret: 'secret',
    upstreamPort,
    upstreamHost: '127.0.0.1',
    onLog: () => {},
  })
  await proxy.start()
  try {
    const port = proxy.port()
    await waitForHttp(`http://127.0.0.1:${port}/api/mobile/v1/health`)
    const ws = new WebSocket(`ws://127.0.0.1:${port}/rtc/ws`)
    await new Promise((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
    })
    const reply = new Promise((resolve) => ws.once('message', (data) => resolve(String(data))))
    ws.send('hello')
    assert.equal(await reply, 'echo:hello')
    assert.equal(upgradePath, '/rtc/ws')
    assert.equal(upgradeAuth, '')
    ws.terminate()
  } finally {
    await proxy.stop()
    for (const client of wss.clients) client.terminate()
    wss.close()
    target.closeAllConnections?.()
    await new Promise((resolve) => target.close(resolve))
    rmSync(home, { recursive: true, force: true })
  }
})
