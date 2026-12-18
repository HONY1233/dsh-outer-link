import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { RTCPeerConnection } from 'werift'
import { WebSocket } from 'ws'

import { apply } from '../../lib/mobile-v1/index.js'
import { FRAME, frame, parseFrame } from '../../lib/mobile-v1/rtc/tunnel.js'
import { DeviceStore } from '../../lib/mobile-v1/store.js'

function freePort() {
  return new Promise((resolve) => {
    const probe = http.createServer()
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

function routeMatches(route, pathname) {
  if (route.kind === 'prefix') return pathname === route.path || pathname.startsWith(`${route.path}/`)
  return pathname === route.path
}

test('ingress -> RTC upgrade -> DataChannel -> unified v1 route chain works with device auth', { timeout: 30_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-m1-chain-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const disposers = []
  let ws
  let pc
  let upstream
  const sockets = new Set()
  const routes = []
  const upgrades = []
  const ctx = {
    webServer: {
      port: 0,
      host: '127.0.0.1',
      register(route) { routes.push(route); return () => {} },
      registerUpgrade(route) { upgrades.push(route); return () => {} },
    },
    effect(factory) {
      const dispose = factory()
      disposers.push(dispose)
      return dispose
    },
    on() { return () => true },
    logger: { error() {}, warn() {}, info() {}, debug() {} },
  }
  try {
    const store = new DeviceStore()
    const device = store.create({
      name: 'Chain Phone',
      keyId: 'chain-key-1',
      deviceKey: 'placeholder-device-key',
      credential: 'chain-credential',
      scope: 'admin',
    })
    assert.ok(device.deviceId)

    upstream = http.createServer((req, res) => {
      const pathname = new URL(req.url ?? '/', 'http://gateway.invalid').pathname
      const route = routes.find((candidate) => routeMatches(candidate, pathname))
      if (!route) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: { code: 'not-found', message: 'missing' } }))
        return
      }
      Promise.resolve(route.handler(req, res)).catch((error) => {
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' })
        res.end(error instanceof Error ? error.message : 'error')
      })
    })
    upstream.on('upgrade', (req, socket, head) => {
      const pathname = new URL(req.url ?? '/', 'http://gateway.invalid').pathname
      const route = upgrades.find((candidate) => candidate.path === pathname)
      if (!route) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        return
      }
      route.handler(req, socket, head)
    })
    upstream.on('connection', (socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    })
    const upstreamPort = await listen(upstream)
    ctx.webServer.port = upstreamPort
    const ingressPort = await freePort()
    apply(ctx, {
      enabled: true,
      instanceId: 'chain01',
      discovery: { enabled: false },
      ingress: { enabled: true, host: '127.0.0.1', port: ingressPort },
      rtc: { enabled: true, iceServers: [], relayOnly: false },
    })

    let capabilities
    for (let i = 0; i < 80; i += 1) {
      try {
        const response = await fetch(`http://127.0.0.1:${ingressPort}/api/mobile/v1/capabilities`)
        if (response.ok) { capabilities = await response.json(); break }
      } catch { /* ingress not listening yet */ }
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.ok(capabilities, 'ingress did not answer capabilities')
    assert.equal(capabilities.proto, 1)

    // Unauthenticated signaling upgrade is rejected before a peer is created.
    await assert.rejects(
      new Promise((resolve, reject) => {
        const denied = new WebSocket(`ws://127.0.0.1:${ingressPort}/rtc/ws`)
        denied.once('open', () => { denied.terminate(); resolve() })
        denied.once('error', reject)
      }),
      /401/,
    )

    ws = new WebSocket(`ws://127.0.0.1:${ingressPort}/rtc/ws`, {
      headers: { 'x-dsh-device-credential': 'chain-credential' },
    })
    const messages = []
    const messageWaiters = []
    const nextMessage = (match) => {
      const queued = messages.findIndex(match)
      if (queued >= 0) return Promise.resolve(messages.splice(queued, 1)[0])
      return new Promise((resolve) => messageWaiters.push({ match, resolve }))
    }
    ws.on('message', (raw) => {
      const message = JSON.parse(String(raw))
      const index = messageWaiters.findIndex((waiter) => waiter.match(message))
      if (index >= 0) messageWaiters.splice(index, 1)[0].resolve(message)
      else messages.push(message)
    })
    await new Promise((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
    })
    await nextMessage((message) => message.type === 'hello')

    pc = new RTCPeerConnection({ iceGatheringCompletion: 'standard' })
    const channel = pc.createDataChannel('dsh')
    const opened = new Promise((resolve) => {
      channel.stateChanged.subscribe((state) => { if (state === 'open') resolve() })
    })
    const frames = []
    const frameWaiters = []
    const nextFrame = (match) => {
      const queued = frames.findIndex(match)
      if (queued >= 0) return Promise.resolve(frames.splice(queued, 1)[0])
      return new Promise((resolve) => frameWaiters.push({ match, resolve }))
    }
    channel.onMessage.subscribe((data) => {
      const parsed = parseFrame(data)
      if (!parsed) return
      const index = frameWaiters.findIndex((waiter) => waiter.match(parsed))
      if (index >= 0) frameWaiters.splice(index, 1)[0].resolve(parsed)
      else frames.push(parsed)
    })
    pc.onIceCandidate.subscribe((candidate) => {
      if (candidate) ws.send(JSON.stringify({ type: 'ice', candidate }))
    })
    let remoteReady = false
    const remoteCandidates = []
    ws.on('message', async (raw) => {
      const message = JSON.parse(String(raw))
      if (message.type !== 'ice') return
      if (remoteReady) await pc.addIceCandidate(message.candidate)
      else remoteCandidates.push(message.candidate)
    })
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    ws.send(JSON.stringify({ type: 'offer', sdp: offer.sdp }))
    const answer = await nextMessage((message) => message.type === 'answer')
    await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
    remoteReady = true
    for (const candidate of remoteCandidates.splice(0)) await pc.addIceCandidate(candidate)
    await opened

    channel.send(frame(FRAME.request, 1, Buffer.from(JSON.stringify({
      method: 'GET',
      path: '/api/mobile/v1/capabilities',
      headers: { Accept: ['application/json'] },
      hasBody: false,
    }))))
    const head = await nextFrame((item) => item.type === FRAME.responseHead && item.id === 1)
    const meta = JSON.parse(head.payload.toString('utf8'))
    assert.equal(meta.status, 200)
    const chunks = []
    let ended = false
    while (!ended) {
      const item = await nextFrame((entry) => entry.id === 1 && (entry.type === FRAME.responseBody || entry.type === FRAME.responseEnd))
      if (item.type === FRAME.responseBody) chunks.push(item.payload)
      else ended = true
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    assert.equal(body.proto, 1)
    assert.equal(body.features.includes('sessions'), true)
  } finally {
    try { pc?.close() } catch { /* closed */ }
    try { ws?.terminate() } catch { /* closed */ }
    for (const dispose of disposers.reverse()) {
      try { await dispose() } catch { /* disposed */ }
    }
    for (const socket of sockets) socket.destroy()
    if (upstream) {
      upstream.closeAllConnections?.()
      await new Promise((resolve) => upstream.close(() => resolve()))
    }
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
  }
})
