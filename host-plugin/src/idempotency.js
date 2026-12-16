/**
 * In-memory Idempotency-Key cache for side-effecting v2 writes.
 *
 * Keys are scoped by device, method, path and body hash; only successful
 * results are cached for five minutes. The response is logical JSON so it can
 * be re-sealed for each retry's fresh request keys.
 * @module dsh-mobile-gateway/idempotency
 */
import { createHash } from 'node:crypto'

const WINDOW_MS = 5 * 60_000
const MAX_ENTRIES = 1024
const cache = new Map()

function headerOf(req, name) {
  const value = req.headers?.[name]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * @param {import('node:http').IncomingMessage} req - incoming request.
 * @returns {string|null} bounded idempotency key.
 */
export function idempotencyKeyOf(req) {
  const key = headerOf(req, 'idempotency-key')
  if (key === '') return null
  return key.slice(0, 128)
}

function bodyHash(body) {
  return createHash('sha256').update(JSON.stringify(body ?? null)).digest('hex')
}

/**
 * Run one write once per key; repeat calls return the cached logical body.
 * @template T
 * @param {{ req: import('node:http').IncomingMessage, deviceId: string, method: string, path: string, body: unknown }} context - request identity.
 * @param {() => Promise<T>} action - side-effecting operation.
 * @returns {Promise<T>} first successful result.
 */
export async function idempotent({ req, deviceId, method, path, body }, action) {
  const key = idempotencyKeyOf(req)
  if (key === null) return action()
  const now = Date.now()
  for (const [entryKey, entry] of cache) {
    if (now - entry.at >= WINDOW_MS) cache.delete(entryKey)
  }
  const bucket = `${deviceId}|${method}|${path}|${key}`
  const hash = bodyHash(body)
  const existing = cache.get(bucket)
  if (existing !== undefined && now - existing.at < WINDOW_MS) {
    if (existing.hash !== hash) {
      const error = new Error('Idempotency-Key 被复用于不同的请求内容')
      error.status = 409
      error.code = 'invalid-argument'
      error.retryable = false
      throw error
    }
    return existing.value
  }
  const value = await action()
  cache.set(bucket, { at: now, hash, value })
  if (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return value
}

/** Test helper: drop every cached key. */
export function clearIdempotencyCache() {
  cache.clear()
}
