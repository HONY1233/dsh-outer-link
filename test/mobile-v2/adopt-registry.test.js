import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import test from 'node:test'

import { RTCPeerConnection } from 'werift'
import { WebSocket } from 'ws'

const { normalizeConfig } = await import('../../lib/mobile-v2/config.js')
const { mountV2Lines } = await import('../../lib/mobile-v2/lines.js')
const { createOptionalLineRegistry } = await import('../../lib/shell/optional-lines.js')
const { FRAME, frame, parseFrame } = await import('../../lib/mobile-v2/rtc/tunnel.js')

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

test('adopted ingress keeps an in-flight SSE response alive across generation swap', { timeout: 20_000 }, async () => {
  let releaseSecond
  const secondGate = new Promise((resolve) => { releaseSecond = resolve })
  const upstream = http.createServer(async (req, res) => {
    if (req.url !== '/api/mobile/v2/stream') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
    })
    res.write('data: {"seq":1}\n\n')
    await secondGate
    res.end('data: {"seq":2}\n\n')
  })
  const upstreamPort = await listen(upstream)
  const ingressPort = await freePort()
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'adopt02',
    ingress: { enabled: true, host: '127.0.0.1', port: ingressPort },
    discovery: { enabled: false },
    rtc: { enabled: false },
  })
  const shell = shellContext()
  const registry = createOptionalLineRegistry({ ctx: shell.ctx })
  try {
    const gen1 = generationContext(registry)
    mountV2Lines(gen1.ctx, config, { webPort: upstreamPort })
    const response = await fetch(`http://127.0.0.1:${ingressPort}/api/mobile/v2/stream`)
    assert.equal(response.status, 200)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const first = await reader.read()
    assert.match(decoder.decode(first.value), /"seq":1/)

    // Same-fingerprint generation swap: the in-flight response must not be cut.
    for (const dispose of gen1.disposers) dispose()
    const gen2 = generationContext(registry)
    mountV2Lines(gen2.ctx, config, { webPort: upstreamPort })
    releaseSecond()
    let text = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    assert.match(text, /"seq":2/, 'SSE response continued after generation swap')
  } finally {
    releaseSecond()
    for (const dispose of shell.disposers) {
      try { dispose() } catch { /* shell already disposed */ }
    }
    upstream.closeAllConnections?.()
    await new Promise((resolve) => upstream.close(resolve))
  }
})

test('adopted RTC door keeps an established peer forwarding after generation swap', { timeout: 30_000 }, async () => {
  let marker = 'gen-a'
  const upstream = http.createServer((req, res) => {
    if (req.url === '/api/mobile/v2/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ marker }))
      return
    }
    res.writeHead(404).end()
  })
  const upstreamPort = await listen(upstream)
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'adopt03',
    ingress: { enabled: false },
    discovery: { enabled: false },
    rtc: { enabled: true },
  })
  const shell = shellContext()
  const registry = createOptionalLineRegistry({ ctx: shell.ctx })
  const signaling = http.createServer((_req, res) => res.writeHead(404).end())
  signaling.on('upgrade', (req, socket, head) => {
    registry.get('mobile-v2-rtc')?.handleUpgrade(req, socket, head)
  })
  const signalingPort = await listen(signaling)
  let ws
  let pc
  try {
    const gen1 = generationContext(registry)
    const first = mountV2Lines(gen1.ctx, config, { webPort: upstreamPort, host: '127.0.0.1' })
    const door = registry.get('mobile-v2-rtc')
    assert.ok(door)
    assert.equal(first.doors.rtc, door)

    ws = new WebSocket(`ws://127.0.0.1:${signalingPort}/rtc/ws`)
    const messages = []
    const waiters = []
    const nextMessage = (match) => {
      const queued = messages.findIndex(match)
      if (queued >= 0) return Promise.resolve(messages.splice(queued, 1)[0])
      return new Promise((resolve) => waiters.push({ match, resolve }))
    }
    ws.on('message', (raw) => {
      const message = JSON.parse(String(raw))
      const index = waiters.findIndex((waiter) => waiter.match(message))
      if (index >= 0) waiters.splice(index, 1)[0].resolve(message)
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
      channel.stateChanged.subscribe((state) => {
        if (state === 'open') resolve()
      })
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
    assert.equal(door.size, 1)

    // Same-fingerprint swap: the peer and DataChannel stay open.
    for (const dispose of gen1.disposers) dispose()
    const gen2 = generationContext(registry)
    const second = mountV2Lines(gen2.ctx, config, { webPort: upstreamPort, host: '127.0.0.1' })
    assert.equal(second.doors.rtc, door)
    assert.equal(registry.get('mobile-v2-rtc'), door)
    assert.equal(door.size, 1, 'existing RTC peer must survive the generation swap')

    marker = 'gen-b'
    channel.send(frame(FRAME.ping, 7, Buffer.alloc(0)))
    const pong = await nextFrame((item) => item.type === FRAME.pong)
    assert.equal(pong.id, 7)

    channel.send(frame(FRAME.request, 8, Buffer.from(JSON.stringify({
      method: 'GET',
      path: '/api/mobile/v2/health',
      headers: { Accept: ['application/json'] },
      hasBody: false,
    }))))
    const head = await nextFrame((item) => item.type === FRAME.responseHead && item.id === 8)
    assert.equal(JSON.parse(head.payload.toString('utf8')).status, 200)
    const chunks = []
    let ended = false
    while (!ended) {
      const item = await nextFrame((entry) => entry.id === 8 && (entry.type === FRAME.responseBody || entry.type === FRAME.responseEnd))
      if (item.type === FRAME.responseBody) chunks.push(item.payload)
      else ended = true
    }
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), { marker: 'gen-b' })
  } finally {
    try { pc?.close() } catch { /* already closed */ }
    try { ws?.close() } catch { /* already closed */ }
    for (const dispose of shell.disposers) {
      try { dispose() } catch { /* shell already disposed */ }
    }
    signaling.closeAllConnections?.()
    await new Promise((resolve) => signaling.close(resolve))
    upstream.closeAllConnections?.()
    await new Promise((resolve) => upstream.close(resolve))
  }
})
