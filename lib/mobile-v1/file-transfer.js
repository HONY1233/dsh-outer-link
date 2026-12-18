/**
 * Chunked file-transfer contract (supplement §2, M3-02).
 *
 * Pure state machine: 256 KiB default chunks, 32 KiB adaptive floor on the
 * client, whole-file SHA-256 verification, idempotent duplicate chunks,
 * cancel/cleanup, and a sliding-window hourly transfer budget.
 * @module dsh-mobile-v1/file-transfer
 */
import { createHash } from 'node:crypto'

/** Default and maximum chunk size. */
export const CHUNK_SIZE = 256 * 1024
/** Adaptive lower bound. */
export const MIN_CHUNK_SIZE = 32 * 1024
/** Default hourly transfer budget (50 MiB/h). */
export const DEFAULT_HOURLY_BUDGET_BYTES = 50 * 1024 * 1024
/** Default budget window. */
export const BUDGET_WINDOW_MS = 60 * 60 * 1000

function asBuffer(value) {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value)
  throw new TypeError('dsh-mobile-v1: chunk bytes must be Buffer or Uint8Array')
}

function isHexSha256(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)
}

/**
 * Create an upload state machine for one file.
 * @param {{ totalBytes: number, sha256: string, chunkSize?: number, requestId?: string }} input - upload plan.
 * @returns {{
 *   requestId: string,
 *   chunkSize: number,
 *   totalChunks: number,
 *   putChunk: (input: { index: number, bytes: Uint8Array|Buffer }) => { ok: boolean, code?: string, duplicate?: boolean, received?: number },
 *   receivedIndexes: () => number[],
 *   missingIndexes: () => number[],
 *   receivedBytes: () => number,
 *   complete: () => { ok: true, bytes: Buffer, sha256: string } | { ok: false, code: string },
 *   cancel: () => void,
 *   state: () => { state: string, totalBytes: number, receivedBytes: number, totalChunks: number, receivedChunks: number },
 * }} upload state.
 */
export function createChunkedUpload(input) {
  if (!input || typeof input !== 'object') throw new TypeError('dsh-mobile-v1: upload input required')
  const totalBytes = input.totalBytes
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 0) throw new Error('dsh-mobile-v1: totalBytes must be a non-negative integer')
  if (!isHexSha256(input.sha256)) throw new Error('dsh-mobile-v1: whole-file sha256 is required')
  const chunkSize = input.chunkSize ?? CHUNK_SIZE
  if (!Number.isSafeInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > CHUNK_SIZE) {
    throw new Error(`dsh-mobile-v1: chunkSize must be ${MIN_CHUNK_SIZE}..${CHUNK_SIZE}`)
  }
  const totalChunks = totalBytes === 0 ? 0 : Math.ceil(totalBytes / chunkSize)
  const requestId = typeof input.requestId === 'string' && input.requestId !== '' ? input.requestId : 'upload'
  /** @type {Map<number, Buffer>} */
  const chunks = new Map()
  let status = 'open'

  function expectedLength(index) {
    if (index < 0 || index >= totalChunks) return -1
    if (index === totalChunks - 1) return totalBytes - index * chunkSize
    return chunkSize
  }

  function putChunk(chunk) {
    if (status === 'cancelled') return { ok: false, code: 'cancelled' }
    if (status === 'complete') return { ok: false, code: 'already-complete' }
    if (!chunk || typeof chunk !== 'object') return { ok: false, code: 'bad-request' }
    const index = chunk.index
    if (!Number.isSafeInteger(index) || index < 0 || index >= totalChunks) return { ok: false, code: 'invalid-index' }
    const bytes = asBuffer(chunk.bytes)
    if (bytes.length !== expectedLength(index)) return { ok: false, code: 'invalid-length' }
    const existing = chunks.get(index)
    if (existing) {
      if (existing.equals(bytes)) return { ok: true, duplicate: true, received: chunks.size }
      return { ok: false, code: 'chunk-conflict' }
    }
    chunks.set(index, Buffer.from(bytes))
    return { ok: true, duplicate: false, received: chunks.size }
  }

  function receivedIndexes() {
    return [...chunks.keys()].sort((a, b) => a - b)
  }

  function missingIndexes() {
    const missing = []
    for (let i = 0; i < totalChunks; i += 1) {
      if (!chunks.has(i)) missing.push(i)
    }
    return missing
  }

  function receivedBytes() {
    let total = 0
    for (const bytes of chunks.values()) total += bytes.length
    return total
  }

  function complete() {
    if (status === 'cancelled') return { ok: false, code: 'cancelled' }
    if (status === 'complete') return { ok: false, code: 'already-complete' }
    if (chunks.size !== totalChunks) return { ok: false, code: 'missing-chunks' }
    const parts = []
    for (let i = 0; i < totalChunks; i += 1) parts.push(chunks.get(i))
    const joined = Buffer.concat(parts, totalBytes)
    const digest = createHash('sha256').update(joined).digest('hex')
    if (digest !== input.sha256.toLowerCase()) return { ok: false, code: 'CHECKSUM_MISMATCH' }
    status = 'complete'
    return { ok: true, bytes: joined, sha256: digest }
  }

  function cancel() {
    status = 'cancelled'
    chunks.clear()
  }

  return {
    requestId,
    chunkSize,
    totalChunks,
    putChunk,
    receivedIndexes,
    missingIndexes,
    receivedBytes,
    complete,
    cancel,
    state: () => ({
      state: status,
      totalBytes,
      receivedBytes: receivedBytes(),
      totalChunks,
      receivedChunks: chunks.size,
    }),
  }
}

/**
 * Pick the next client chunk size from network/battery signals.
 * Low battery only slows transfers; it never stops the engine.
 * @param {{ currentSize?: number, rttMs?: number, consecutiveFailures?: number, lowBattery?: boolean }} [signal] - feedback.
 * @returns {number} next chunk size in [32 KiB, 256 KiB].
 */
export function chooseChunkSize(signal = {}) {
  const current = signal.currentSize ?? CHUNK_SIZE
  let size = Math.min(CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, current))
  const failures = signal.consecutiveFailures ?? 0
  const rtt = signal.rttMs ?? 0
  if (failures > 0) size = Math.max(MIN_CHUNK_SIZE, Math.floor(size / 2))
  if (rtt > 1500) size = Math.max(MIN_CHUNK_SIZE, Math.floor(size / 2))
  if (rtt > 0 && rtt < 200 && failures === 0) size = Math.min(CHUNK_SIZE, Math.floor(size * 1.5))
  if (signal.lowBattery === true) size = Math.max(MIN_CHUNK_SIZE, Math.floor(size / 2))
  return Math.min(CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, size))
}

/**
 * Sliding-window hourly byte budget using a monotonic clock.
 * @param {{ limitBytes?: number, windowMs?: number, monotonicNow?: () => number }} [options] - budget options.
 * @returns {{ tryConsume: (bytes: number) => boolean, remaining: () => number, used: () => number, reset: () => void }} budget.
 */
export function createTransferBudget(options = {}) {
  const limitBytes = options.limitBytes ?? DEFAULT_HOURLY_BUDGET_BYTES
  const windowMs = options.windowMs ?? BUDGET_WINDOW_MS
  const now = options.monotonicNow ?? (() => Number(process.hrtime.bigint() / 1_000_000n))
  if (!Number.isSafeInteger(limitBytes) || limitBytes <= 0) throw new Error('dsh-mobile-v1: budget limit must be positive')
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error('dsh-mobile-v1: budget window must be positive')
  /** @type {Array<{ at: number, bytes: number }>} */
  let entries = []

  function prune() {
    const cutoff = now() - windowMs
    entries = entries.filter((entry) => entry.at > cutoff)
  }

  function used() {
    prune()
    return entries.reduce((sum, entry) => sum + entry.bytes, 0)
  }

  function remaining() {
    return Math.max(0, limitBytes - used())
  }

  function tryConsume(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('dsh-mobile-v1: budget bytes must be non-negative integer')
    prune()
    if (used() + bytes > limitBytes) return false
    entries.push({ at: now(), bytes })
    return true
  }

  function reset() {
    entries = []
  }

  return { tryConsume, remaining, used, reset }
}
