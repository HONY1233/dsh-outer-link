import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'

import { RTCPeerConnection } from 'werift'
import { WebSocket } from 'ws'

import { createRtcHost } from '../../lib/mobile-v2/rtc/server.js'
import { FRAME, MAX_FRAME_PAYLOAD, frame, parseFrame } from '../../lib/mobile-v2/rtc/tunnel.js'

function startHost(options = {}) {
  const host = createRtcHost(options)
  const server = http.createServer((req, res) => {
    res.writeHead(404).end()
  })
  server.on('upgrade', (req, socket, head) => host.handleUpgrade(req, socket, head))
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        host,
        url: `ws://127.0.0.1:${port}/rtc/ws`,
        close: () =>
          new Promise((done) => {
            host.close()
            server.close(done)
          }),
      })
    })
  })
}

/** Minimal JSON message inbox: waits for a message matching a predicate. */
function inbox(ws) {
  const queue = []
  const waiters = []
  ws.on('message', (raw) => {
    const message = JSON.parse(String(raw))
    const index = waiters.findIndex((waiter) => waiter.match(message))
    if (index >= 0) {
      waiters.splice(index, 1)[0].resolve(message)
    } else {
      queue.push(message)
    }
  })
  return (match) => {
    const queued = queue.findIndex(match)
    if (queued >= 0) return Promise.resolve(queue.splice(queued, 1)[0])
    return new Promise((resolve) => waiters.push({ match, resolve }))
  }
}

test('answers an offer and echoes a DataChannel ping', { timeout: 20_000 }, async () => {
  const server = await startHost()
  const ws = new WebSocket(server.url)
  const next = inbox(ws)
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })

  const hello = await next((message) => message.type === 'hello')
  assert.equal(hello.version, 1)
  assert.equal(hello.relayOnly, false)
  assert.ok(Array.isArray(hello.iceServers))

  const pc = new RTCPeerConnection({ iceGatheringCompletion: 'standard' })
  const channel = pc.createDataChannel('dsh')
  const opened = new Promise((resolve) => {
    channel.stateChanged.subscribe((state) => {
      if (state === 'open') resolve()
    })
  })
  pc.onIceCandidate.subscribe((candidate) => {
    if (!candidate) return
    ws.send(JSON.stringify({ type: 'ice', candidate }))
  })

  // The answer arrives first; remote candidates trickle in after it and must
  // wait for setRemoteDescription before addIceCandidate.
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

  const answer = await next((message) => message.type === 'answer')
  assert.ok(answer.sdp.includes('m=application'))
  await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
  remoteReady = true
  for (const candidate of remoteCandidates.splice(0)) await pc.addIceCandidate(candidate)
  await opened

  const pong = new Promise((resolve) => {
    channel.onMessage.subscribe((data) => resolve(JSON.parse(String(data))))
  })
  channel.send(JSON.stringify({ t: 'ping', seq: 7 }))

  const reply = await pong
  assert.equal(reply.t, 'pong')
  assert.equal(reply.seq, 7)
  assert.equal(typeof reply.now, 'number')
  assert.equal(server.host.size, 1)

  pc.close()
  ws.close()
  await server.close()
})

test('advertises relay-only and ICE servers from config', { timeout: 20_000 }, async () => {
  const server = await startHost({
    iceServers: [{ urls: ['turn:127.0.0.1:3478?transport=tcp'], username: 'u', credential: 'p' }],
    relayOnly: true,
  })
  const ws = new WebSocket(server.url)
  const next = inbox(ws)
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  const hello = await next((message) => message.type === 'hello')
  assert.equal(hello.relayOnly, true)
  assert.deepEqual(hello.iceServers, [
    { urls: ['turn:127.0.0.1:3478?transport=tcp'], username: 'u', credential: 'p' },
  ])
  ws.close()
  await server.close()
})

// ── tunnel ────────────────────────────────────────────────────────────────

function startUpstream(handler) {
  const server = http.createServer(handler)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

/** Frame inbox for a DataChannel. */
function channelInbox(channel) {
  const queue = []
  const waiters = []
  channel.onMessage.subscribe((data) => {
    const parsed = parseFrame(data)
    if (!parsed) return
    const index = waiters.findIndex((waiter) => waiter.match(parsed))
    if (index >= 0) waiters.splice(index, 1)[0].resolve(parsed)
    else queue.push(parsed)
  })
  return (match) => {
    const queued = queue.findIndex(match)
    if (queued >= 0) return Promise.resolve(queue.splice(queued, 1)[0])
    return new Promise((resolve) => waiters.push({ match, resolve }))
  }
}

async function openTunnelClient(server, upstream) {
  const ws = new WebSocket(server.url)
  const nextSignal = inbox(ws)
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  await nextSignal((message) => message.type === 'hello')

  const pc = new RTCPeerConnection({ iceGatheringCompletion: 'standard' })
  const channel = pc.createDataChannel('dsh')
  const opened = new Promise((resolve) => {
    channel.stateChanged.subscribe((state) => {
      if (state === 'open') resolve()
    })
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
  const answer = await nextSignal((message) => message.type === 'answer')
  await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
  remoteReady = true
  for (const candidate of remoteCandidates.splice(0)) await pc.addIceCandidate(candidate)
  await opened

  return {
    pc,
    channel,
    frames: channelInbox(channel),
    close: () => {
      pc.close()
      ws.close()
    },
  }
}

test('forwards HTTP through DataChannel frames', { timeout: 20_000 }, async () => {
  const upstream = await startUpstream((req, res) => {
    if (req.url === '/api/mobile/v2/sessions') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'X-Dsh-Test': 'yes' })
      res.end('{"ok":true,"items":[1,2,3]}')
      return
    }
    res.writeHead(404).end()
  })
  const server = await startHost({ upstream: upstream.url })
  const client = await openTunnelClient(server, upstream.url)

  client.channel.send(
    frame(FRAME.request, 1, Buffer.from(JSON.stringify({
      method: 'GET',
      path: '/api/mobile/v2/sessions',
      headers: { Accept: ['application/json'] },
      hasBody: false,
    }))),
  )

  const head = await client.frames((item) => item.type === FRAME.responseHead)
  const meta = JSON.parse(head.payload.toString('utf8'))
  assert.equal(meta.status, 200)
  assert.equal(meta.headers['x-dsh-test'][0], 'yes')

  const body = await client.frames((item) => item.type === FRAME.responseBody && item.id === 1)
  assert.equal(body.payload.toString('utf8'), '{"ok":true,"items":[1,2,3]}')
  await client.frames((item) => item.type === FRAME.responseEnd)

  client.close()
  await server.close()
  await upstream.close()
})

test('reassembles POST bodies and answers binary ping', { timeout: 20_000 }, async () => {
  let received = ''
  const upstream = await startUpstream((req, res) => {
    if (req.url !== '/api/mobile/v2/prompt') {
      res.writeHead(404).end()
      return
    }
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      received = Buffer.concat(chunks).toString('utf8')
      res.writeHead(201, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ method: req.method, body: received }))
    })
  })
  const server = await startHost({ upstream: upstream.url })
  const client = await openTunnelClient(server, upstream.url)

  const payload = Buffer.from('x'.repeat(20_000))
  client.channel.send(
    frame(FRAME.request, 2, Buffer.from(JSON.stringify({
      method: 'POST',
      path: '/api/mobile/v2/prompt',
      headers: { 'Content-Type': ['application/json'] },
      hasBody: true,
    }))),
  )
  for (let offset = 0; offset < payload.length; offset += MAX_FRAME_PAYLOAD) {
    client.channel.send(frame(FRAME.requestBody, 2, payload.subarray(offset, offset + MAX_FRAME_PAYLOAD)))
  }
  client.channel.send(frame(FRAME.requestEnd, 2, Buffer.alloc(0)))

  client.channel.send(frame(FRAME.ping, 99, Buffer.alloc(0)))
  const pong = await client.frames((item) => item.type === FRAME.pong)
  assert.equal(pong.id, 99)

  const head = await client.frames((item) => item.type === FRAME.responseHead)
  assert.equal(JSON.parse(head.payload.toString('utf8')).status, 201)
  const chunks = []
  let end = false
  while (!end) {
    const item = await client.frames((frame) => frame.id === 2)
    if (item.type === FRAME.responseBody) chunks.push(item.payload)
    else if (item.type === FRAME.responseEnd) end = true
  }
  assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), {
    method: 'POST',
    body: 'x'.repeat(20_000),
  })

  client.close()
  await server.close()
  await upstream.close()
})

test('streams SSE chunks before the response ends', { timeout: 20_000 }, async () => {
  const upstream = await startUpstream((req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
    })
    res.write('event: message\ndata: {"seq":1}\n\n')
    setTimeout(() => res.end('event: message\ndata: {"seq":2}\n\n'), 50)
  })
  const server = await startHost({ upstream: upstream.url })
  const client = await openTunnelClient(server, upstream.url)

  client.channel.send(
    frame(FRAME.request, 3, Buffer.from(JSON.stringify({
      method: 'GET',
      path: '/api/mobile/v2/stream',
      headers: { Accept: ['text/event-stream'] },
      hasBody: false,
    }))),
  )

  const head = await client.frames((item) => item.type === FRAME.responseHead)
  assert.equal(JSON.parse(head.payload.toString('utf8')).status, 200)

  const chunks = []
  let end = false
  while (!end) {
    const item = await client.frames((frame) => frame.id === 3)
    if (item.type === FRAME.responseBody) chunks.push(item.payload.toString('utf8'))
    else if (item.type === FRAME.responseEnd) end = true
  }
  const text = chunks.join('')
  assert.ok(text.includes('{"seq":1}'))
  assert.ok(text.includes('{"seq":2}'))
  assert.ok(chunks.length >= 2, 'each upstream write should arrive as its own frame')

  client.close()
  await server.close()
  await upstream.close()
})
