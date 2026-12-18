import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'
import { dropDeviceStreams, listSessions, readMessages, streamMultiplex, streamSession } from '../../lib/mobile-v1/sessions.js'
import { expireInteractions, installInteractionAnswerers, subscribe } from '../../lib/mobile-v1/interactions.js'
import { pairingAllowed } from '../../lib/mobile-v1/routes.js'

const BASE = '/api/mobile/v1'

/** A durable assistant message record with a dense event seq. */
function record(seq, text = `m${seq}`) {
  return {
    event: {
      type: 'assistant/message',
      seq,
      time: seq,
      data: { message: { id: `msg_${seq}`, content: [{ type: 'text', text }] } },
    },
  }
}

/** Controller double that serves prepared pages in order. */
function pagedController(pages) {
  let index = 0
  return {
    async page() {
      const page = pages[Math.min(index, pages.length - 1)]
      index += 1
      return page
    },
  }
}

test('afterSeq backfill walks pages until the watermark is covered', async () => {
  const controller = pagedController([
    { records: [20, 21, 22, 23, 24, 25].map((seq) => record(seq)), cursor: 25, hasMore: true },
    { records: [12, 13, 14, 15, 16, 17, 18, 19].map((seq) => record(seq)), cursor: 12, hasMore: true },
    { records: [8, 9, 10, 11].map((seq) => record(seq)), cursor: 8, hasMore: false },
  ])
  const page = await readMessages(controller, 's1', { afterSeq: 10, limit: 50 })
  assert.equal(page.resyncRequired, false)
  assert.equal(page.lastSeq, 25)
  assert.deepEqual(page.items.map((item) => item.seq), [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25])
})

test('loadOlder uses 50 and loadThrough uses 200 per page with seq-range dedupe', async () => {
  const seenLimits = []
  let pages = []
  const controller = {
    async page(request) {
      seenLimits.push({ maxMessages: request.maxMessages, beforeSeq: request.beforeSeq })
      return pages.shift()
    },
  }
  pages = [{ records: [44, 45, 46, 47, 48, 49].map((seq) => record(seq)), cursor: 44, hasMore: true }]
  const older = await readMessages(controller, 's1', { beforeSeq: 50, limit: 50 })
  assert.equal(seenLimits[0].maxMessages, 50)
  assert.equal(seenLimits[0].beforeSeq, 50)
  assert.equal(older.hasMore, true)
  assert.ok(older.items.every((item) => item.seq < 50))

  // Duplicate seq across backfill pages folds to one item, and the request
  // limit is clipped to the 200-message per-page bound.
  pages = [
    { records: [201, 202, 203].map((seq) => record(seq)), cursor: 203, hasMore: true },
    { records: [199, 200, 201].map((seq) => record(seq)), cursor: 199, hasMore: false },
  ]
  const through = await readMessages(controller, 's1', { afterSeq: 200, limit: 500 })
  assert.equal(seenLimits[1].maxMessages, 200)
  assert.equal(through.resyncRequired, false)
  assert.deepEqual(through.items.map((item) => item.seq), [201, 202, 203])
  assert.equal(new Set(through.items.map((item) => item.seq)).size, through.items.length)
})

test('a watermark older than retained history asks for a full resync', async () => {
  const controller = pagedController([
    { records: [20, 21, 22].map((seq) => record(seq)), cursor: 20, hasMore: false },
  ])
  const page = await readMessages(controller, 's1', { afterSeq: 5, limit: 50 })
  assert.equal(page.resyncRequired, true)
  assert.equal(page.hasMore, false)
})

test('the bounded backfill window gives up instead of paging forever', async () => {
  const controller = {
    async page() {
      return { records: [1000].map((seq) => record(seq)), cursor: 1000, hasMore: true }
    },
  }
  const page = await readMessages(controller, 's1', { afterSeq: 5, limit: 50 })
  assert.equal(page.resyncRequired, true)
})

test('afterSeq 0 is a tail read, not a resync', async () => {
  const controller = pagedController([
    { records: [1, 2, 3].map((seq) => record(seq)), cursor: 3, hasMore: false },
  ])
  const page = await readMessages(controller, 's1', { afterSeq: 0, limit: 50 })
  assert.equal(page.resyncRequired, false)
  assert.deepEqual(page.items.map((item) => item.seq), [1, 2, 3])
})

/** Minimal ServerResponse double. */
function mockResponse() {
  return {
    statusCode: 0,
    headers: {},
    text: '',
    headersSent: false,
    writeHead(status, headers) {
      this.statusCode = status
      Object.assign(this.headers, headers ?? {})
      this.headersSent = true
    },
    write(chunk) {
      this.text += chunk
    },
    end(chunk) {
      if (chunk !== undefined) this.text += chunk
    },
  }
}

/** IncomingMessage double that only emits close when aborted. */
function mockRequest(url) {
  const req = new EventEmitter()
  req.url = url
  req.headers = { host: '127.0.0.1:3090' }
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroy = () => {}
  return req
}

/** Auth envelope with derived session keys for one device. */
function authFor(deviceId = 'dev_0123456789abcdef') {
  const deviceKey = randomBytes(32)
  return {
    device: { deviceId },
    keys: e2ee.deriveSessionKeys(deviceKey),
    request: { ts: Date.now(), nonce: e2ee.b64url(randomBytes(12)) },
  }
}

/** Controller double that never produces durable frames. */
function quietController() {
  return {
    async state() {
      return { cursor: 100, running: false }
    },
    async *follow(_request, signal) {
      yield { type: 'snapshot', cursor: 100 }
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    },
  }
}

/** Wait until a predicate holds. */
async function until(predicate) {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error('condition not reached')
}

/** Decrypt one SSE wire payload. */
function framesOf(text, keys, path, ts, nonce) {
  const frames = []
  for (const chunk of text.split('\n\n')) {
    const dataLine = chunk.split('\n').find((line) => line.startsWith('data: '))
    if (dataLine === undefined) continue
    const envelope = JSON.parse(dataLine.slice(6))
    const sealed = Buffer.concat([
      Buffer.from(envelope.n, 'base64url'),
      Buffer.from(envelope.c, 'base64'),
    ])
    frames.push(JSON.parse(e2ee.open(
      keys.down,
      sealed,
      e2ee.sseAad(path, ts, nonce, frames.length + 1),
    ).toString('utf8')))
  }
  return frames
}

test('the stream echoes the requested resume cursor', async () => {
  const auth = authFor()
  const path = `${BASE}/sessions/s1/stream`
  const req = mockRequest(`${path}?after=42`)
  const res = mockResponse()
  const done = streamSession(quietController(), req, res, auth, 's1', path)
  await until(() => res.text.includes('data: '))
  const baseline = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)[0]
  assert.equal(baseline.type, 'baseline')
  assert.equal(baseline.seq, 100)
  assert.equal(baseline.data.resumeFrom, 42)
  assert.equal(baseline.data.cursorState, 'stale')
  const stale = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)[1]
  assert.equal(stale.type, 'stale-cursor')
  assert.equal(stale.seq, 100)
  assert.equal(stale.data.code, 'STALE_CURSOR')
  assert.equal(stale.data.resumeFrom, 42)
  assert.equal(stale.data.lastSeq, 100)
  req.emit('close')
  await done
})

test('a matching resume watermark is not stale', async () => {
  const auth = authFor()
  const path = `${BASE}/sessions/s1/stream`
  const req = mockRequest(`${path}?after=100`)
  const res = mockResponse()
  const done = streamSession(quietController(), req, res, auth, 's1', path)
  await until(() => res.text.includes('data: '))
  const frames = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)
  assert.equal(frames[0].data.cursorState, 'ok')
  assert.equal(frames.some((frame) => frame.type === 'stale-cursor'), false)
  req.emit('close')
  await done
})

test('Last-Event-ID is accepted when the query is absent', async () => {
  const auth = authFor()
  const path = `${BASE}/sessions/s1/stream`
  const req = mockRequest(path)
  req.headers['last-event-id'] = '77'
  const res = mockResponse()
  const done = streamSession(quietController(), req, res, auth, 's1', path)
  await until(() => res.text.includes('data: '))
  const baseline = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)[0]
  assert.equal(baseline.data.resumeFrom, 77)
  assert.equal(baseline.data.cursorState, 'stale')
  req.emit('close')
  await done
})

test('an invalid resume cursor is rejected before the stream opens', async () => {
  const auth = authFor()
  const path = `${BASE}/sessions/s1/stream`
  const req = mockRequest(`${path}?after=abc`)
  const res = mockResponse()
  await streamSession(quietController(), req, res, auth, 's1', path)
  assert.equal(res.statusCode, 400)
  assert.equal(JSON.parse(res.text).error.code, 'invalid-argument')
})

test('revoking a device aborts its live streams', async () => {
  const deviceId = 'dev_89abcdef01234567'
  const auth = authFor(deviceId)
  const path = `${BASE}/sessions/s1/stream`
  const req = mockRequest(path)
  const res = mockResponse()
  const done = streamSession(quietController(), req, res, auth, 's1', path)
  await until(() => res.text.includes('data: '))
  assert.equal(dropDeviceStreams(deviceId), 1)
  await done
  assert.equal(dropDeviceStreams(deviceId), 0)
})

/** Controller double for a multiplexed stream with fixed per-session cursors. */
function multiplexController() {
  return {
    async state({ sessionId }) {
      if (sessionId === 'mux-s1') return { cursor: 10, running: false }
      if (sessionId === 'mux-s2') return { cursor: 20, running: true }
      throw new Error('unknown session')
    },
    async *follow(request, signal) {
      const sessionId = request.address.sessionId
      if (sessionId === 'mux-s1') {
        yield {
          type: 'assistant-stream',
          frame: { type: 'chunk', time: 10, turn: 1, step: 1, chunk: { type: 'text-chunks', texts: ['hel'] } },
        }
        yield {
          event: {
            type: 'assistant/message',
            seq: 11,
            time: 11,
            data: { message: { id: 'msg_11', content: [{ type: 'text', text: 'hello' }] } },
          },
        }
      }
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    },
  }
}

test('multiplex stream carries per-session cursors and one connection sequence', async () => {
  const auth = authFor('dev_mux_0123456789')
  const path = `${BASE}/stream`
  const req = mockRequest(`${path}?sessionIds=mux-s1,mux-s2`)
  const res = mockResponse()
  const done = streamMultiplex(multiplexController(), req, res, auth, ['mux-s1', 'mux-s2'], path)
  await until(() => framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce).length >= 2)
  const frames = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)
  const baseline = frames[0]
  assert.equal(baseline.type, 'baseline')
  assert.equal(baseline.seq, 0)
  assert.equal(baseline.data.lastSeq, 0)
  assert.deepEqual(baseline.data.sessions.map((row) => [row.sessionId, row.lastSeq, row.running]), [
    ['mux-s1', 10, false],
    ['mux-s2', 20, true],
  ])
  assert.equal(baseline.data.pendingApprovals, 0)
  const chunk = frames.find((frame) => frame.type === 'assistant/chunk')
  assert.ok(chunk)
  assert.equal(chunk.sessionId, 'mux-s1')
  assert.equal(chunk.sessionSeq, 10)
  assert.equal(chunk.seq, 0)
  assert.equal(chunk.data.text, 'hel')
  const live = frames.find((frame) => frame.type === 'assistant/message')
  assert.ok(live)
  assert.equal(live.sessionId, 'mux-s1')
  assert.equal(live.sessionSeq, 11)
  assert.equal(live.seq, 1)
  req.emit('close')
  await done
})

test('multiplex stream flags a stale connection cursor', async () => {
  const auth = authFor('dev_mux_stale_0123')
  const path = `${BASE}/stream`
  const req = mockRequest(`${path}?after=42`)
  const res = mockResponse()
  const done = streamMultiplex(quietController(), req, res, auth, ['mux-s1'], path)
  await until(() => res.text.includes('data: '))
  const frames = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)
  assert.equal(frames[0].data.resumeFrom, 42)
  assert.equal(frames[0].data.cursorState, 'stale')
  assert.equal(frames[1].type, 'stale-cursor')
  assert.equal(frames[1].data.code, 'STALE_CURSOR')
  assert.equal(frames[1].data.lastSeq, 0)
  req.emit('close')
  await done
})

test('multiplex stream reports cross-session approvals and aborts on revocation', async () => {
  const handlers = new Map()
  installInteractionAnswerers({
    on(name, listener) {
      handlers.set(name, listener)
      return () => true
    },
  })
  const off = subscribe('mux-approval-s2', () => {})
  const pending = handlers.get('approval/request')(
    { agent: { session: { id: 'mux-approval-s2' } }, toolName: 'bash' },
    () => new Promise(() => {}),
  )
  const deviceId = 'dev_mux_revoke_0123'
  const auth = authFor(deviceId)
  const path = `${BASE}/stream`
  const req = mockRequest(`${path}?sessionIds=mux-approval-s1,mux-approval-s2`)
  const res = mockResponse()
  const done = streamMultiplex(quietController(), req, res, auth, ['mux-approval-s1', 'mux-approval-s2'], path)
  await until(() => res.text.includes('data: '))
  const baseline = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)[0]
  assert.ok(baseline.data.pendingApprovals >= 1)
  const card = baseline.data.pendingInteractions.find((row) => row.sessionId === 'mux-approval-s2')
  assert.ok(card)
  assert.equal(card.kind, 'approval')
  assert.equal(typeof card.rpcId, 'string')
  assert.equal(dropDeviceStreams(deviceId), 1)
  await done
  expireInteractions('mux-approval-s2')
  assert.equal(await pending, 'cancelled')
  off()
})

test('pairing attempts are rate limited per window', () => {
  const key = `203.0.113.9|${randomBytes(4).toString('hex')}`
  const now = 1_000_000
  for (let i = 0; i < 20; i += 1) assert.equal(pairingAllowed(key, now + i), true)
  assert.equal(pairingAllowed(key, now + 20), false)
  assert.equal(pairingAllowed(key, now + 61_000), true)
})

test('the session list annotates pins and hides archived rows by default', async () => {
  const controller = {
    async list() {
      return {
        items: [
          { sessionId: 's1', updatedAt: 3, running: false, blank: false },
          { sessionId: 's2', updatedAt: 2, running: false, blank: false },
          { sessionId: 's3', updatedAt: 1, running: false, blank: false },
        ],
      }
    },
  }
  const pinned = new Set(['s1'])
  const archived = new Set(['s3'])
  const active = await listSessions(controller, undefined, { pinned, archived })
  assert.deepEqual(active.map((row) => row.sessionId), ['s1', 's2'])
  assert.equal(active[0].pinned, true)
  assert.equal(active[1].pinned, false)
  assert.equal(active[0].archived, false)

  const hidden = await listSessions(controller, undefined, { pinned, archived, archivedOnly: true })
  assert.deepEqual(hidden.map((row) => row.sessionId), ['s3'])
  assert.equal(hidden[0].archived, true)
})

/** Controller double whose follow throws the supplied failure. */
function failingController(error) {
  return {
    async state() {
      return { cursor: 100, running: false }
    },
    async *follow() {
      throw error
    },
  }
}

test('X5: a business continuity failure terminates the single stream visibly without retry', async () => {
  const auth = authFor('dev_x5_continuity_01')
  const path = `${BASE}/sessions/archived-s1/stream`
  const req = mockRequest(path)
  const res = mockResponse()
  const failure = Object.assign(new Error('session archived'), { code: 'session/archived' })
  await streamSession(failingController(failure), req, res, auth, 'archived-s1', path)
  const frames = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)
  const errorFrame = frames.find((frame) => frame.type === 'error')
  assert.ok(errorFrame)
  assert.equal(errorFrame.data.code, 'not-found')
  assert.equal(errorFrame.data.retryable, false)
  assert.equal(errorFrame.data.message, '会话已归档')
  assert.equal(res.headersSent, true)
})

test('X5: a physical/transient follow failure remains retryable while the stream ends', async () => {
  const auth = authFor('dev_x5_physical_01')
  const path = `${BASE}/sessions/s1/stream`
  const req = mockRequest(path)
  const res = mockResponse()
  const failure = Object.assign(new Error('socket reset'), { code: 'ECONNRESET' })
  await streamSession(failingController(failure), req, res, auth, 's1', path)
  const frames = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)
  const errorFrame = frames.find((frame) => frame.type === 'error')
  assert.ok(errorFrame)
  assert.equal(errorFrame.data.code, 'host-error')
  assert.equal(errorFrame.data.retryable, true)
})

test('X5: a continuity failure in one multiplexed session ends the shared stream', async () => {
  const auth = authFor('dev_x5_mux_01')
  const path = `${BASE}/stream`
  const req = mockRequest(`${path}?sessionIds=mux-s1,mux-s2`)
  const res = mockResponse()
  const controller = {
    async state({ sessionId }) {
      return { cursor: sessionId === 'mux-s1' ? 10 : 20, running: false }
    },
    async *follow(request, signal) {
      if (request.address.sessionId === 'mux-s1') {
        throw Object.assign(new Error('session closed'), { code: 'session/closed' })
      }
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    },
  }
  await streamMultiplex(controller, req, res, auth, ['mux-s1', 'mux-s2'], path)
  const frames = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)
  const errorFrame = frames.find((frame) => frame.type === 'error')
  assert.ok(errorFrame)
  assert.equal(errorFrame.sessionId, 'mux-s1')
  assert.equal(errorFrame.data.retryable, false)
})

test('multiplex rejects duplicate or excessive session batches', async () => {
  const auth = authFor('dev_x5_mux_limit')
  const path = `${BASE}/stream`
  for (const ids of [['s1', 's1'], Array.from({ length: 17 }, (_, i) => `s${i}`), ['']]) {
    const req = mockRequest(path)
    const res = mockResponse()
    await streamMultiplex(quietController(), req, res, auth, ids, path)
    assert.equal(res.statusCode, 400)
    assert.equal(JSON.parse(res.text).error.code, 'invalid-argument')
  }
})
