/**
 * Single-tap redaction for diagnostic and output paths (supplement §9.3).
 *
 * This is a structural whitelist-style filter: keys or values listed in the
 * redaction set are replaced, and free-text `details` are dropped. It is not a
 * substitute for never assembling secrets in the first place.
 * @module dsh-mobile-v1/redaction
 */

/** Marker replacing any redacted value. */
export const REDACTED = '[redacted]'

/** Key fragments whose values are never emitted. */
export const REDACTED_KEY_PATTERN = /(secret|token|password|passwd|pwd|cookie|credential|authorization|authenticated[-_]?url|api[-_]?key|pairing[-_]?ticket|ticket|tunnel|auth[-_]?key|private[-_]?path|package[-_]?name|groupId)/i

/** Exact keys whose values are always redacted. */
export const REDACTED_KEYS = Object.freeze(new Set([
  'cookie',
  'set-cookie',
  'authorization',
  'launchToken',
  'launch-token',
  'authToken',
  'authKey',
  'deviceToken',
  'apiKey',
  'deepseekApiKey',
  'ticket',
  'pairingCode',
  'pairingTicket',
  'sealed',
  'privatePath',
  'packageName',
  'groupId',
  'identityJson',
  'devicesJson',
  'cliAssetsJson',
  'authenticatedUrl',
  'details',
]))

const SECRET_VALUE_PATTERN = /\b(?:Bearer\s+[A-Za-z0-9._~+/=-]+|dshpair:\/\/[^\s]+)\b/g
const QUERY_SECRET_PATTERN = /([?&](?:token|access_token|auth|key|ticket)=)[^&#\s]*/gi

/**
 * Recursively redact a diagnostic value. `details` objects are dropped because
 * their free text is not display-safe.
 * @param {unknown} value - candidate diagnostic value.
 * @param {number} [depth] - recursion guard.
 * @returns {unknown} redacted clone.
 */
export function redactValue(value, depth = 0) {
  if (depth > 8) return REDACTED
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    return value
      .replace(SECRET_VALUE_PATTERN, REDACTED)
      .replace(QUERY_SECRET_PATTERN, `$1${REDACTED}`)
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1))
  if (typeof value === 'object') {
    const output = {}
    for (const [key, child] of Object.entries(value)) {
      if (key === 'details') continue
      if (REDACTED_KEYS.has(key) || REDACTED_KEY_PATTERN.test(key)) {
        output[key] = REDACTED
      } else {
        output[key] = redactValue(value[key], depth + 1)
      }
    }
    return output
  }
  return REDACTED
}

/**
 * Build the limited structured diagnostic digest allowed in diagnostics packs.
 * Only read-only diagnostic bits, failure class, short ids and line summary.
 * @param {{ bootstrapState?: string, bootstrapFailure?: string, cliAssetsHash?: string, lines?: Array<{ channel?: string, name?: string }>, auditCount?: number }} input - raw diagnostics.
 * @returns {object} redacted digest without binaries, manifests, credentials or audit text.
 */
export function diagnosticDigest(input = {}) {
  const lines = Array.isArray(input.lines)
    ? input.lines.slice(0, 16).map((line) => ({
      channel: typeof line.channel === 'string' ? line.channel : 'lan',
      name: typeof line.name === 'string' ? line.name : '',
    }))
    : []
  return {
    ...(typeof input.bootstrapState === 'string' ? { bootstrapState: input.bootstrapState } : {}),
    ...(typeof input.bootstrapFailure === 'string' ? { bootstrapFailure: input.bootstrapFailure } : {}),
    ...(typeof input.cliAssetsHash === 'string' ? { cliAssetsHash: input.cliAssetsHash.slice(0, 32) } : {}),
    lines,
    ...(Number.isSafeInteger(input.auditCount) && input.auditCount >= 0 ? { auditCount: input.auditCount } : {}),
  }
}

/**
 * Strip query tokens from a URL-like string for logs/display.
 * @param {string} url - candidate URL.
 * @returns {string} string with token query values redacted.
 */
export function redactUrlTokens(url) {
  if (typeof url !== 'string') return ''
  return url.replace(/([?&](?:token|access_token|auth|key)=)[^&#]*/gi, `$1${REDACTED}`)
}
