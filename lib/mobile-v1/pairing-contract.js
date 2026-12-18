/**
 * Pairing-ticket lifecycle contract (supplement §4.8–§4.10, M2-03).
 *
 * This is the transport-independent ticket state machine: a `dshpair://`
 * proto:1 URI is zero-credential, tickets expire after 120 seconds on a
 * monotonic clock, are keyed by `(instanceId, ticket)`, are consumed by one
 * winner, and regeneration/revocation invalidates the previous ticket.
 * @module dsh-mobile-v1/pairing-contract
 */
import { randomBytes } from 'node:crypto'

/** Pairing protocol number carried inside the URI payload. */
export const PAIR_PROTO = 1

/** Monotonic pairing window in milliseconds. */
export const PAIR_TICKET_TTL_MS = 120_000

/** Fields permitted in the QR payload; anything else is rejected. */
export const PAIR_PAYLOAD_FIELDS = Object.freeze(['v', 'proto', 'instanceId', 'ticket', 'urls', 'name'])

/** Stable pairing failure codes (host/CLI layer). */
export const PAIR_FAILURE_CODES = Object.freeze({
  expired: 'pairing-expired',
  retired: 'pairing-retired',
  untrusted: 'source_network_untrusted',
  revoked: 'pairing-revoked',
  duplicate: 'pairing-in-progress',
})

const SENSITIVE_KEY = /(secret|token|cookie|credential|password|auth|key|cert|private)/i

function defaultMonotonicMs() {
  return Number(process.hrtime.bigint() / 1_000_000n)
}

function isSensitiveUrl(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    return true
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true
  if (url.username !== '' || url.password !== '') return true
  for (const key of url.searchParams.keys()) {
    if (SENSITIVE_KEY.test(key)) return true
  }
  return false
}

/**
 * Filter line entries down to QR-safe addresses.
 * Objects with `rotates === true` are excluded; credential-bearing URLs reject.
 * @param {Array<string|{url: string, rotates?: boolean}>} [lines] - candidate lines.
 * @returns {string[]} safe addresses (deduplicated, order preserved).
 */
export function qrSafeUrls(lines = []) {
  if (!Array.isArray(lines)) throw new TypeError('dsh-mobile-v1: lines must be an array')
  const output = []
  for (const entry of lines) {
    const item = typeof entry === 'string' ? { url: entry } : entry
    if (item === null || typeof item !== 'object' || typeof item.url !== 'string') continue
    if (item.rotates === true) continue
    if (isSensitiveUrl(item.url)) continue
    if (!output.includes(item.url)) output.push(item.url)
  }
  return output
}

/**
 * Assert a QR payload contains only the zero-credential field set.
 * @param {unknown} payload - parsed URI payload.
 * @returns {object} validated payload.
 */
export function assertZeroCredentialPayload(payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('dsh-mobile-v1: pairing payload must be an object')
  }
  for (const key of Object.keys(payload)) {
    if (!PAIR_PAYLOAD_FIELDS.includes(key)) {
      throw new Error(`dsh-mobile-v1: pairing payload contains forbidden field ${key}`)
    }
  }
  if (payload.v !== 1 || payload.proto !== PAIR_PROTO) {
    throw new Error('dsh-mobile-v1: pairing payload must be proto 1')
  }
  if (typeof payload.instanceId !== 'string' || payload.instanceId === '') {
    throw new Error('dsh-mobile-v1: pairing payload needs instanceId')
  }
  if (typeof payload.ticket !== 'string' || payload.ticket === '') {
    throw new Error('dsh-mobile-v1: pairing payload needs ticket')
  }
  if (payload.urls !== undefined) {
    if (!Array.isArray(payload.urls) || payload.urls.some((url) => typeof url !== 'string' || isSensitiveUrl(url))) {
      throw new Error('dsh-mobile-v1: pairing payload urls must be safe http(s) addresses')
    }
  }
  if (payload.name !== undefined && typeof payload.name !== 'string') {
    throw new Error('dsh-mobile-v1: pairing payload name must be a string')
  }
  return payload
}

/**
 * Encode a payload into the existing `dshpair://v1?data=` carrier (proto:1).
 * @param {{ instanceId: string, ticket: string, urls?: string[], name?: string }} input - pairing facts.
 * @returns {string} pairing URI with no credentials.
 */
export function buildPairingUri(input) {
  const payload = assertZeroCredentialPayload({
    v: 1,
    proto: PAIR_PROTO,
    instanceId: input.instanceId,
    ticket: input.ticket,
    ...(input.urls === undefined ? {} : { urls: qrSafeUrls(input.urls) }),
    ...(input.name === undefined ? {} : { name: input.name }),
  })
  return `dshpair://v1?data=${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`
}

/**
 * Decode and validate a pairing URI.
 * @param {string} uri - `dshpair://` URI.
 * @returns {{ v: 1, proto: 1, instanceId: string, ticket: string, urls?: string[], name?: string }} payload.
 */
export function parsePairingUri(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('dshpair://v1?data=')) {
    throw new Error('dsh-mobile-v1: unsupported pairing URI')
  }
  let parsed
  try {
    parsed = JSON.parse(Buffer.from(uri.slice('dshpair://v1?data='.length), 'base64url').toString('utf8'))
  } catch {
    throw new Error('dsh-mobile-v1: malformed pairing URI payload')
  }
  return assertZeroCredentialPayload(parsed)
}

/**
 * Create a monotonic pairing ticket service.
 * @param {{ monotonicNow?: () => number, ticketFactory?: () => string, ttlMs?: number, audit?: (event: object) => void }} [options] - service options.
 * @returns {{
 *   issue: (input: { instanceId: string, lines?: Array<string|{url: string, rotates?: boolean}>, name?: string }) => { ticket: string, uri: string, issuedAt: number, expiresAt: number },
 *   peek: () => { instanceId: string, ticket: string, issuedAt: number, expiresAt: number } | null,
 *   consume: (input: { instanceId: string, ticket: string, sourceTrusted?: boolean }) => { ok: true, instanceId: string } | { ok: false, code: string },
 *   regenerate: (input: { instanceId: string, lines?: Array<string|{url: string, rotates?: boolean}>, name?: string }) => { ticket: string, uri: string, issuedAt: number, expiresAt: number },
 *   revoke: () => void,
 *   status: () => { state: 'absent'|'active'|'expired'|'revoked', remainingMs: number },
 * }} service.
 */
export function createPairingService(options = {}) {
  const now = options.monotonicNow ?? defaultMonotonicMs
  const ttlMs = options.ttlMs ?? PAIR_TICKET_TTL_MS
  const ticketFactory = options.ticketFactory ?? (() => randomBytes(32).toString('base64url'))
  const audit = typeof options.audit === 'function' ? options.audit : () => {}
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error('dsh-mobile-v1: pairing ttlMs must be positive')
  /** @type {{ ticket: string, instanceId: string, issuedAt: number, expiresAt: number } | null} */
  let current = null
  let revoked = false

  function issue(input) {
    const issuedAt = now()
    const ticket = ticketFactory()
    const expiresAt = issuedAt + ttlMs
    const urls = qrSafeUrls(input.lines ?? input.urls ?? [])
    const uri = buildPairingUri({
      instanceId: input.instanceId,
      ticket,
      ...(urls.length === 0 ? {} : { urls }),
      ...(input.name === undefined ? {} : { name: input.name }),
    })
    current = { ticket, instanceId: input.instanceId, issuedAt, expiresAt }
    revoked = false
    audit({ type: 'pair-issued', instanceId: input.instanceId })
    return { ticket, uri, issuedAt, expiresAt }
  }

  function peek() {
    if (!current) return null
    if (revoked) return null
    if (now() >= current.expiresAt) {
      current = null
      return null
    }
    return { ...current }
  }

  function consume(input) {
    if (input?.sourceTrusted === false) {
      return { ok: false, code: PAIR_FAILURE_CODES.untrusted }
    }
    if (revoked) return { ok: false, code: PAIR_FAILURE_CODES.revoked }
    if (!current) return { ok: false, code: PAIR_FAILURE_CODES.expired }
    if (now() >= current.expiresAt) {
      current = null
      return { ok: false, code: PAIR_FAILURE_CODES.expired }
    }
    if (input.instanceId !== current.instanceId || input.ticket !== current.ticket) {
      return { ok: false, code: PAIR_FAILURE_CODES.expired }
    }
    const winner = { instanceId: current.instanceId }
    current = null
    audit({ type: 'pair-consumed', instanceId: winner.instanceId })
    return { ok: true, ...winner }
  }

  function regenerate(input) {
    return issue(input)
  }

  function revoke() {
    revoked = true
    current = null
    audit({ type: 'pair-revoked' })
  }

  function status() {
    if (revoked) return { state: 'revoked', remainingMs: 0 }
    if (!current) return { state: 'absent', remainingMs: 0 }
    const remainingMs = current.expiresAt - now()
    if (remainingMs <= 0) {
      current = null
      return { state: 'expired', remainingMs: 0 }
    }
    return { state: 'active', remainingMs }
  }

  return { issue, peek, consume, regenerate, revoke, status }
}

/**
 * Classify a pairing failure for UI copy without leaking ticket existence.
 * @param {string} code - failure code from this module or the server.
 * @returns {{ code: string, retryable: boolean, regenerateRequired: boolean }} classification.
 */
export function classifyPairingFailure(code) {
  if (code === PAIR_FAILURE_CODES.untrusted) {
    return { code, retryable: false, regenerateRequired: false }
  }
  if (code === PAIR_FAILURE_CODES.revoked) {
    return { code, retryable: false, regenerateRequired: true }
  }
  if (code === PAIR_FAILURE_CODES.retired || code === 'pairing-retired') {
    return { code, retryable: false, regenerateRequired: true }
  }
  return { code: PAIR_FAILURE_CODES.expired, retryable: false, regenerateRequired: true }
}
