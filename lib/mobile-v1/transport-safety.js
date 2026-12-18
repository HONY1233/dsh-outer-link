/**
 * Transport safety policy (M2-04, supplement §4.3/§4.5).
 *
 * External channels accept HTTPS only; cleartext `http://` is limited to
 * explicitly-marked loopback/LAN lines. Carrier-grade NAT (`100.64.0.0/10`)
 * is never treated as loopback or a trusted source. Certificate pins are
 * normalized and evaluated fail-closed: a missing/mismatched pin or expired
 * certificate goes `offline` with `repairRequired:true`, and trust downgrade
 * switches (`-k`, rejectUnauthorized:false, ...) are rejected outright.
 * @module dsh-mobile-v1/transport-safety
 */
import { isLoopbackHost } from './trust-fence.js'

/** Channels recognized by line/transport policy. */
export const TRANSPORT_CHANNELS = Object.freeze([
  'loopback',
  'lan',
  'cloudflared',
  'tailnet',
  'zeronews',
  'iepose-map',
  'iepose-mesh',
])

const LOCAL_CHANNELS = new Set(['loopback', 'lan'])
const PIN_PREFIX = 'sha256/'

/** A downgrade switch is any option that weakens TLS verification. */
const DOWNGRADE_OPTIONS = Object.freeze([
  'insecure', 'insecureSkipVerify', 'rejectUnauthorized', 'trustAll',
  'allowInsecure', 'allowHttp', 'tlsVerify', 'verifyTls', 'skipVerify', 'k',
])

const BASE64_PIN = /^[A-Za-z0-9+/]{43}=$/
const HEX_PIN = /^[0-9a-fA-F]{64}$/

function parseIpv4(host) {
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return null
  const parts = host.split('.').map(Number)
  return parts.every((part) => part >= 0 && part <= 255) ? parts : null
}

/**
 * True for `100.64.0.0/10`, the tailnet/CGNAT range. Never trust it as
 * loopback or as a source that may bypass authentication/trustedHosts.
 * @param {string} host - hostname or IPv4 literal.
 * @returns {boolean} whether host is in CGNAT space.
 */
export function isCarrierGradeNat(host) {
  if (typeof host !== 'string') return false
  const parts = parseIpv4(host.trim())
  return parts !== null && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127
}

/**
 * Trusted-source check. Only literal loopback counts; `100.x`, LAN, empty and
 * forwarded/unknown values do not.
 * @param {unknown} remoteAddress - peer address.
 * @returns {boolean} whether the source may be treated as local loopback.
 */
export function isTrustedSource(remoteAddress) {
  if (typeof remoteAddress !== 'string') return false
  let value = remoteAddress.trim().toLowerCase()
  if (value.startsWith('::ffff:')) value = value.slice(7)
  if (isCarrierGradeNat(value)) return false
  return isLoopbackHost(value)
}

/**
 * Validate a transport origin under channel rules.
 * @param {string} rawUrl - candidate origin URL.
 * @param {{ channel?: string }} [options] - channel classification.
 * @returns {{ ok: true, url: string, channel: string, https: boolean, loopback: boolean } | { ok: false, code: string }} decision.
 */
export function validateTransportUrl(rawUrl, options = {}) {
  const channel = options.channel ?? 'lan'
  if (!TRANSPORT_CHANNELS.includes(channel)) return { ok: false, code: 'UNKNOWN_CHANNEL' }
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') return { ok: false, code: 'INVALID_URL' }
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return { ok: false, code: 'INVALID_URL' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, code: 'UNSUPPORTED_SCHEME' }
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, code: 'URL_CREDENTIALS_FORBIDDEN' }
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (isCarrierGradeNat(host)) {
    // Allowed as a tailnet origin only when HTTPS and the tailnet channel is explicit.
    if (channel !== 'tailnet') return { ok: false, code: 'CGNAT_NOT_LOCAL' }
  }
  const loopback = isLoopbackHost(host)
  const https = parsed.protocol === 'https:'
  if (!LOCAL_CHANNELS.has(channel) && !https) return { ok: false, code: 'HTTPS_REQUIRED' }
  if (channel === 'loopback' && !loopback) return { ok: false, code: 'LOOPBACK_REQUIRED' }
  return { ok: true, url: parsed.toString().replace(/\/$/, ''), channel, https, loopback }
}

/**
 * Parse and normalize a certificate SPKI pin (`sha256/<base64>` or 64 hex).
 * @param {unknown} value - pin text.
 * @returns {{ ok: true, pin: string, bytes: Buffer } | { ok: false, code: 'PIN_INVALID' }} normalized pin.
 */
export function parseCertificatePin(value) {
  if (typeof value !== 'string') return { ok: false, code: 'PIN_INVALID' }
  const raw = value.trim()
  let base64
  if (raw.startsWith(PIN_PREFIX)) {
    base64 = raw.slice(PIN_PREFIX.length)
  } else if (HEX_PIN.test(raw)) {
    base64 = Buffer.from(raw, 'hex').toString('base64')
  } else {
    return { ok: false, code: 'PIN_INVALID' }
  }
  if (!BASE64_PIN.test(base64)) return { ok: false, code: 'PIN_INVALID' }
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length !== 32 || bytes.toString('base64') !== base64) return { ok: false, code: 'PIN_INVALID' }
  return { ok: true, pin: `${PIN_PREFIX}${base64}`, bytes }
}

function timestamp(value) {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * Evaluate host certificate trust against an expected pin and validity window.
 * Any missing/invalid/mismatched/expired state returns `offline` and asks for
 * re-pairing; it never proposes a trust downgrade.
 * @param {{ expectedPin?: string, presentedPin?: string, notBefore?: string|number|Date, notAfter?: string|number|Date, now?: number }} input - certificate facts.
 * @returns {{ ok: boolean, status: 'online'|'offline', code?: string, repairRequired: boolean, trustDowngrade: false, pin?: string }} decision.
 */
export function evaluateCertificateTrust(input = {}) {
  const offline = (code) => ({ ok: false, status: 'offline', code, repairRequired: true, trustDowngrade: false })
  if (input.expectedPin === undefined || input.expectedPin === null || input.expectedPin === '') {
    return offline('PIN_REQUIRED')
  }
  const expected = parseCertificatePin(input.expectedPin)
  if (!expected.ok) return offline('PIN_INVALID')
  if (input.presentedPin === undefined || input.presentedPin === null || input.presentedPin === '') {
    return offline('PIN_MISSING')
  }
  const presented = parseCertificatePin(input.presentedPin)
  if (!presented.ok) return offline('PIN_INVALID')
  if (!expected.bytes.equals(presented.bytes)) return offline('PIN_MISMATCH')
  const notBefore = timestamp(input.notBefore)
  const notAfter = timestamp(input.notAfter)
  if (notBefore === null || notAfter === null || notAfter < notBefore) return offline('CERT_INVALID')
  const now = timestamp(input.now ?? Date.now())
  if (now === null) return offline('CERT_INVALID')
  if (now < notBefore) return offline('CERT_NOT_YET_VALID')
  if (now > notAfter) return offline('CERT_EXPIRED')
  return { ok: true, status: 'online', repairRequired: false, trustDowngrade: false, pin: expected.pin }
}

/**
 * Reject TLS verification downgrade switches; there is no supported way to
 * make this function accept them. Booleans must be omitted/true for
 * verification-related options; false always violates except `k` which is
 * treated as a forbidden alias.
 * @param {object} [options] - transport options.
 * @returns {{ ok: boolean, offending: string[] }} decision.
 */
export function assertNoTrustDowngrade(options = {}) {
  if (options === null || typeof options !== 'object') return { ok: false, offending: ['options'] }
  const offending = []
  for (const key of DOWNGRADE_OPTIONS) {
    if (!Object.hasOwn(options, key)) continue
    const value = options[key]
    if (key === 'k') {
      if (value !== undefined && value !== false) offending.push(key)
    } else if (['tlsVerify', 'verifyTls'].includes(key)) {
      if (value === false) offending.push(key)
    } else if (key === 'rejectUnauthorized') {
      if (value === false) offending.push(key)
    } else if (value === true) {
      offending.push(key)
    }
  }
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') offending.push('NODE_TLS_REJECT_UNAUTHORIZED=0')
  return { ok: offending.length === 0, offending }
}

/**
 * Scan CLI arguments for explicit TLS bypass flags (`-k`, `--insecure`).
 * @param {string[]} args - command arguments.
 * @returns {{ ok: boolean, offending: string[] }} decision.
 */
export function scanTrustDowngradeArgs(args = []) {
  const offending = []
  for (const arg of Array.isArray(args) ? args : []) {
    if (arg === '-k' || arg === '--insecure' || arg === '--no-check-certificate') offending.push(arg)
    if (typeof arg === 'string' && /^--insecure(=true)?$/.test(arg)) offending.push(arg)
  }
  return { ok: offending.length === 0, offending }
}
