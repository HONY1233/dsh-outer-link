import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'
import { createTransferBudget, MIN_CHUNK_SIZE } from '../../lib/mobile-v1/file-transfer.js'
import { createSessionLog } from '../../lib/mobile-v1/local-lifecycle.js'
import { readMessages, streamSession } from '../../lib/mobile-v1/sessions.js'
import { DeviceStore } from '../../lib/mobile-v1/store.js'
import { createFileTransferService } from '../../lib/mobile-v1/workspace-transfer.js'

const BASE = '/api/mobile/v1'

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function tempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

test('M3-09 transfer: weak-network budget pauses before write and cancel cleans pending chunks', () => {
  const root = tempDir('dsh-m3-budget-')
  const chunkSize = MIN_CHUNK_SIZE
  const totalBytes = chunkSize * 3
  const data = Buffer.alloc(totalBytes, 7)
  const budget = createTransferBudget({ limitBytes: chunkSize * 2, windowMs: 60_000, monotonicNow: () => 1 })
  const service = createFileTransferService({ rootDir: root, budget, uploadTtlMs: 60_000, now: () => 1_000 })
  const uploadId = 'weak-net-1'
  const base = { uploadId, name: 'weak.bin', totalBytes, sha256: sha256(data), chunkSize }
  assert.equal(service.putChunk({ ...base, index: 0, data: data.subarray(0, chunkSize) }).ok, true)
  const duplicate = service.putChunk({ ...base, index: 0, data: data.subarray(0, chunkSize) })
  assert.equal(duplicate.ok, true)
  assert.equal(duplicate.duplicate, true)
  assert.equal(budget.used(), chunkSize)
  assert.equal(service.putChunk({ ...base, index: 1, data: data.subarray(chunkSize, chunkSize * 2) }).ok, true)
  const limited = service.putChunk({ ...base, index: 2, data: data.subarray(chunkSize * 2) })
  assert.equal(limited.ok, false)
  assert.equal(limited.status, 429)
  assert.equal(limited.code, 'rate-limited')
  assert.equal(limited.retryable, true)
  // The rejected chunk was not written and did not consume budget.
  assert.equal(budget.used(), chunkSize * 2)
  assert.equal(service.complete({ uploadId, sha256: sha256(data) }).status, 409)
  assert.equal(service.cancel({ uploadId }).cancelled, 'upload')
  assert.equal(service.complete({ uploadId, sha256: sha256(data) }).status, 404)
  budget.reset()
  assert.equal(service.putChunk({ ...base, index: 0, data: data.subarray(0, chunkSize) }).ok, true)
})

test('M3-09 transfer: interrupted upload, restart replay, atomic completed file and stale cleanup', () => {
  const root = tempDir('dsh-m3-transfer-')
  const bytes = Buffer.alloc(256 * 1024 + 400, 3)
  const digest = sha256(bytes)
  const uploadId = 'resume-1'
  let clock = 5_000
  const first = createFileTransferService({ rootDir: root, uploadTtlMs: 100, now: () => clock })
  const plan = { uploadId, name: 'big.bin', totalBytes: bytes.length, sha256: digest, chunkSize: 256 * 1024 }

  // First connection drops after chunk 0; reconnect resumes with chunk 1 and
  // an idempotent duplicate retry of chunk 0 does not double-count bytes.
  assert.equal(first.putChunk({ ...plan, index: 0, data: bytes.subarray(0, 256 * 1024) }).ok, true)
  assert.equal(first.putChunk({ ...plan, index: 0, data: bytes.subarray(0, 256 * 1024) }).duplicate, true)
  assert.equal(first.putChunk({ ...plan, index: 1, data: bytes.subarray(256 * 1024) }).ok, true)
  const completed = first.complete({ uploadId, sha256: digest })
  assert.equal(completed.ok, true)
  assert.equal(completed.sha256, digest)
  assert.equal(completed.size, bytes.length)
  const filePath = join(root, 'files', completed.fileId)
  assert.equal(statSync(filePath).mode & 0o777, 0o600)
  assert.equal(sha256(readFileSync(filePath)), digest)

  // A fresh service (host restart) replays completion by uploadId from disk.
  const restarted = createFileTransferService({ rootDir: root, uploadTtlMs: 100, now: () => clock })
  const replay = restarted.complete({ uploadId, sha256: digest })
  assert.equal(replay.ok, true)
  assert.equal(replay.replayed, true)
  assert.equal(replay.fileId, completed.fileId)
  assert.equal(restarted.readCompleted(completed.fileId).ok, true)

  // Pending in-memory uploads are not resurrected after a crash/restart.
  const crashedId = 'power-loss-1'
  assert.equal(restarted.putChunk({
    uploadId: crashedId,
    name: 'partial.bin',
    totalBytes: MIN_CHUNK_SIZE,
    sha256: sha256(Buffer.alloc(MIN_CHUNK_SIZE)),
    chunkSize: MIN_CHUNK_SIZE,
    index: 0,
    data: Buffer.alloc(MIN_CHUNK_SIZE),
  }).ok, true)
  const afterCrash = createFileTransferService({ rootDir: root, uploadTtlMs: 100, now: () => clock })
  assert.equal(afterCrash.complete({ uploadId: crashedId }).status, 404)
  assert.equal(afterCrash.readCompleted(completed.fileId).ok, true)

  // Idle upload sessions expire without any background timer/interval.
  const expiringId = 'idle-1'
  assert.equal(afterCrash.putChunk({
    uploadId: expiringId,
    name: 'idle.bin',
    totalBytes: MIN_CHUNK_SIZE,
    sha256: sha256(Buffer.alloc(MIN_CHUNK_SIZE)),
    chunkSize: MIN_CHUNK_SIZE,
    index: 0,
    data: Buffer.alloc(MIN_CHUNK_SIZE),
  }).ok, true)
  clock += 101
  assert.equal(afterCrash.complete({ uploadId: expiringId }).status, 404)
  assert.equal(afterCrash.pruneUploads(), 0)
})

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

function mockRequest(url) {
  const req = new EventEmitter()
  req.url = url
  req.headers = { host: '127.0.0.1:3090' }
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroy = () => {}
  return req
}

function authFor(deviceId) {
  const deviceKey = randomBytes(32)
  return {
    device: { deviceId },
    keys: e2ee.deriveSessionKeys(deviceKey),
    request: { ts: Date.now(), nonce: e2ee.b64url(randomBytes(12)) },
  }
}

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
    frames.push(JSON.parse(e2ee.open(keys.down, sealed, e2ee.sseAad(path, ts, nonce, frames.length + 1)).toString('utf8')))
  }
  return frames
}

test('M3-09 stream: physical disconnect is retryable, reconnect detects stale cursor and backfill dedupes', async () => {
  const auth = authFor('dev_m3_stream_01')
  const path = `${BASE}/sessions/s1/stream`
  const req = mockRequest(path)
  const res = mockResponse()
  const flaky = {
    async state() {
      return { cursor: 1, running: false }
    },
    async *follow() {
      yield {
        event: {
          type: 'assistant/message',
          seq: 1,
          time: 1,
          data: { message: { id: 'msg_1', content: [{ type: 'text', text: 'first' }] } },
        },
      }
      throw Object.assign(new Error('socket closed'), { code: 'ECONNRESET' })
    },
  }
  await streamSession(flaky, req, res, auth, 's1', path)
  const firstFrames = framesOf(res.text, auth.keys, path, auth.request.ts, auth.request.nonce)
  const errorFrame = firstFrames.find((frame) => frame.type === 'error')
  assert.ok(errorFrame)
  assert.equal(errorFrame.data.retryable, true)

  // Backfill after the last seen watermark returns only newer events.
  const pages = {
    async page() {
      return {
        records: [1, 2, 3].map((seq) => ({
          event: {
            type: 'assistant/message',
            seq,
            time: seq,
            data: { message: { id: `msg_${seq}`, content: [{ type: 'text', text: `m${seq}` }] } },
          },
        })),
        cursor: 3,
        hasMore: false,
      }
    },
  }
  const backfill = await readMessages(pages, 's1', { afterSeq: 1, limit: 50 })
  assert.equal(backfill.resyncRequired, false)
  assert.deepEqual(backfill.items.map((item) => item.seq), [2, 3])

  // Reconnect with the old watermark sees a stale cursor; current watermark is fresh.
  const staleReq = mockRequest(`${path}?after=1`)
  const staleRes = mockResponse()
  const quiet = {
    async state() {
      return { cursor: 3, running: false }
    },
    async *follow(_request, signal) {
      yield { type: 'snapshot', cursor: 3 }
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    },
  }
  const done = streamSession(quiet, staleReq, staleRes, auth, 's1', path)
  for (let i = 0; i < 50 && !staleRes.text.includes('data: '); i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  const staleFrames = framesOf(staleRes.text, auth.keys, path, auth.request.ts, auth.request.nonce)
  assert.equal(staleFrames[0].data.cursorState, 'stale')
  assert.equal(staleFrames[1].type, 'stale-cursor')
  staleReq.emit('close')
  await done
})

test('M3-09 isolation: device partitions and power-loss session logs stay separated', () => {
  const dir = tempDir('dsh-m3-isolation-')
  const keyId = 'key-shared'
  const deviceKey = randomBytes(32).toString('base64url')
  const hostA = new DeviceStore({ edition: 'remote', instanceId: 'hostA', path: join(dir, 'hostA.json') })
  hostA.create({ name: 'Phone A', keyId, deviceKey, credential: 'token-a', scope: 'operator' })
  assert.ok(hostA.findByKeyId(keyId))
  const hostB = new DeviceStore({ edition: 'remote', instanceId: 'hostB', path: join(dir, 'hostB.json') })
  assert.equal(hostB.findByKeyId(keyId), null)
  const wrongKey = new DeviceStore({ edition: 'remote', instanceId: 'hostB', path: join(dir, 'hostA.json') })
  assert.throws(() => wrongKey.read(), /partition does not match key/)

  const sessionRoot = tempDir('dsh-m3-session-log-')
  const log = createSessionLog({ sessionRoot })
  assert.equal(log.append('s1', { type: 'turn/start', seq: 1, data: { turn: 1 } }).written, true)
  assert.equal(log.append('s1', { type: 'assistant/message', seq: 2, data: { text: 'saved' } }).written, true)
  assert.equal(log.append('s1', { type: 'assistant/chunk', seq: 2, data: { text: 'ephemeral' } }).written, false)
  // Reopen after a simulated power loss: durable events survive, jobs do not.
  const reopened = createSessionLog({ sessionRoot })
  const read = reopened.read('s1')
  assert.equal(read.ok, true)
  assert.deepEqual(read.events.map((event) => event.type), ['turn/start', 'assistant/message'])
  const rebuilt = reopened.rebuild('s1')
  assert.equal(rebuilt.jobsResurrected, false)
  assert.deepEqual(rebuilt.interruptedTurns, [1])
})
