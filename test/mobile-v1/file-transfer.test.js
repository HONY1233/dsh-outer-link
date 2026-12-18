import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

import {
  CHUNK_SIZE,
  DEFAULT_HOURLY_BUDGET_BYTES,
  MIN_CHUNK_SIZE,
  chooseChunkSize,
  createChunkedUpload,
  createTransferBudget,
} from '../../lib/mobile-v1/file-transfer.js'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

test('chunked upload verifies whole-file SHA-256 out of order and is idempotent', () => {
  const data = Buffer.alloc(300_000)
  for (let i = 0; i < data.length; i += 1) data[i] = i % 251
  const upload = createChunkedUpload({ totalBytes: data.length, sha256: sha(data), requestId: 'u1' })
  assert.equal(upload.chunkSize, CHUNK_SIZE)
  assert.equal(upload.totalChunks, 2)
  assert.equal(upload.putChunk({ index: 1, bytes: data.subarray(CHUNK_SIZE) }).ok, true)
  assert.equal(upload.putChunk({ index: 1, bytes: data.subarray(CHUNK_SIZE) }).duplicate, true)
  assert.equal(upload.putChunk({ index: 1, bytes: Buffer.from('wrong') }).code, 'invalid-length')
  assert.equal(upload.complete().code, 'missing-chunks')
  assert.deepEqual(upload.missingIndexes(), [0])
  assert.equal(upload.putChunk({ index: 0, bytes: data.subarray(0, CHUNK_SIZE) }).ok, true)
  assert.equal(upload.receivedBytes(), data.length)
  assert.deepEqual(upload.receivedIndexes(), [0, 1])
  const done = upload.complete()
  assert.equal(done.ok, true)
  assert.equal(done.sha256, sha(data))
  assert.equal(done.bytes.equals(data), true)
  assert.equal(upload.state().state, 'complete')
  assert.equal(upload.putChunk({ index: 0, bytes: data.subarray(0, CHUNK_SIZE) }).code, 'already-complete')
})

test('chunk conflict, checksum mismatch, cancel and bounds', () => {
  const data = Buffer.alloc(MIN_CHUNK_SIZE, 1)
  const upload = createChunkedUpload({ totalBytes: data.length, sha256: '0'.repeat(64), chunkSize: MIN_CHUNK_SIZE })
  assert.equal(upload.putChunk({ index: 0, bytes: data }).ok, true)
  assert.equal(upload.putChunk({ index: 0, bytes: Buffer.alloc(MIN_CHUNK_SIZE, 2) }).code, 'chunk-conflict')
  assert.equal(upload.complete().code, 'CHECKSUM_MISMATCH')
  upload.cancel()
  assert.equal(upload.state().state, 'cancelled')
  assert.equal(upload.putChunk({ index: 0, bytes: data }).code, 'cancelled')
  assert.throws(() => createChunkedUpload({ totalBytes: 1, sha256: sha(data), chunkSize: 1024 }), /chunkSize/)
  assert.throws(() => createChunkedUpload({ totalBytes: -1, sha256: sha(data) }), /totalBytes/)
  assert.throws(() => createChunkedUpload({ totalBytes: 1, sha256: 'bad' }), /sha256/)
  const empty = createChunkedUpload({ totalBytes: 0, sha256: sha(Buffer.alloc(0)) })
  assert.equal(empty.totalChunks, 0)
  assert.equal(empty.complete().ok, true)
})

test('adaptive chunk sizing stays within 32 KiB..256 KiB and low battery only throttles', () => {
  assert.equal(chooseChunkSize({ rttMs: 100 }), CHUNK_SIZE)
  assert.equal(chooseChunkSize({ currentSize: CHUNK_SIZE, rttMs: 2000 }), CHUNK_SIZE / 2)
  assert.equal(chooseChunkSize({ currentSize: CHUNK_SIZE, consecutiveFailures: 3 }), CHUNK_SIZE / 2)
  assert.equal(chooseChunkSize({ currentSize: MIN_CHUNK_SIZE, consecutiveFailures: 3 }), MIN_CHUNK_SIZE)
  assert.equal(chooseChunkSize({ currentSize: MIN_CHUNK_SIZE, lowBattery: true }), MIN_CHUNK_SIZE)
  assert.equal(chooseChunkSize({ currentSize: 64 * 1024, lowBattery: true }), MIN_CHUNK_SIZE)
  assert.equal(chooseChunkSize({ currentSize: 999_999 }), CHUNK_SIZE)
})

test('sliding-window transfer budget enforces hourly cap on monotonic clock', () => {
  assert.equal(DEFAULT_HOURLY_BUDGET_BYTES, 50 * 1024 * 1024)
  let now = 0
  const budget = createTransferBudget({ limitBytes: 100, windowMs: 1000, monotonicNow: () => now })
  assert.equal(budget.tryConsume(60), true)
  assert.equal(budget.remaining(), 40)
  assert.equal(budget.tryConsume(50), false)
  assert.equal(budget.tryConsume(40), true)
  assert.equal(budget.remaining(), 0)
  now = 1000
  assert.equal(budget.remaining(), 100)
  assert.equal(budget.tryConsume(100), true)
  budget.reset()
  assert.equal(budget.used(), 0)
})
