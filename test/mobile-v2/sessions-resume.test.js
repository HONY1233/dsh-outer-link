import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import test from 'node:test'

import e2ee from '../../lib/mobile-v2/vendor/e2ee.cjs'
import { dropDeviceStreams, listSessions, readMessages, streamSession } from '../../lib/mobile-v2/sessions.js'
import { pairingAllowed } from '../../lib/mobile-v2/routes.js'

const BASE = '/api/mobile/v2'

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
  req.headers = {}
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
