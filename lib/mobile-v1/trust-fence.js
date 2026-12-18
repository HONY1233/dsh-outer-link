/**
 * Trust fence and path-policy primitives for the mobile BFF (supplement §5.2).
 *
 * The fence deliberately ignores forwarding headers and treats `Origin` only
 * as a constraint against the already-validated authority, never as evidence
 * of trust. Wildcard binds are rejected; loopback keeps `/` while external
 * TLS lines bind cookies to their basePath.
 * @module dsh-mobile-v1/trust-fence
 */

/** Headers that must never be used to widen the trust fence. */
export const IGNORED_PROXY_HEADERS = Object.freeze([
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'true-client-ip',
  'cf-connecting-ip',
  'via',
])

/** Wildcard bind addresses that stay unsupported. */
export const WILDCARD_BINDS = Object.freeze(['0.0.0.0', '::', '[::]', '*'])

const DEFAULT_PORTS = Object.freeze({ http: 80, https: 443 })

function stripIpv6Brackets(host) {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

function normalizeScheme(scheme) {
  return scheme === 'https' ? 'https' : 'http'
}

function headerValue(headers, wanted) {
  if (headers === null || typeof headers !== 'object') return undefined
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== wanted) continue
    if (Array.isArray(value)) return value.length === 0 ? '' : String(value[0])
    return value === undefined || value === null ? '' : String(value)
  }
  return undefined
}

/**
 * Parse a Host header for one scheme, applying the WHATWG default-port rule
 * when the port is omitted. Explicit `host:port` still goes through the strict
 * parser so malformed forms stay rejected.
 * @param {unknown} value - Host header value.
 * @param {'http'|'https'} [scheme] - request scheme used for the default port.
 * @returns {{ host: string, port: number, hostPort: string, loopback: boolean } | null} parsed authority or null.
 */
export function parseRequestAuthority(value, scheme = 'http') {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (raw === '' || /[\s/?#@\\]/.test(raw)) return null
  const defaultPort = DEFAULT_PORTS[normalizeScheme(scheme)]
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']')
    if (end === -1) return null
    const rest = raw.slice(end + 1)
    return parseHostHeader(rest === '' ? `${raw}:${defaultPort}` : raw)
  }
  const colon = raw.lastIndexOf(':')
  if (colon === -1) return parseHostHeader(`${raw}:${defaultPort}`)
  if (raw.indexOf(':') !== colon) return null
  return parseHostHeader(raw)
}

/**
 * True for loopback literals and localhost.
 * @param {string} host - hostname or IP literal.
 * @returns {boolean} whether the host is loopback.
 */
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false
  const value = stripIpv6Brackets(host.trim().toLowerCase())
  return value === 'localhost' || value === '127.0.0.1' || value === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)
}

/**
 * Parse a Host header into a lower-case host and explicit port.
 * @param {unknown} value - Host header value.
 * @returns {{ host: string, port: number, hostPort: string, loopback: boolean } | null} parsed authority or null.
 */
export function parseHostHeader(value) {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (raw === '' || /[\s/?#@\\]/.test(raw)) return null
  let host
  let portText
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']')
    if (end === -1) return null
    host = raw.slice(1, end).toLowerCase()
    const rest = raw.slice(end + 1)
    if (!rest.startsWith(':')) return null
    portText = rest.slice(1)
  } else {
    const colon = raw.lastIndexOf(':')
    if (colon <= 0 || raw.indexOf(':') !== colon) return null
    host = raw.slice(0, colon).toLowerCase()
    portText = raw.slice(colon + 1)
  }
  if (!/^\d+$/.test(portText)) return null
  const port = Number(portText)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return null
  const hostPort = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
  return { host, port, hostPort, loopback: isLoopbackHost(host) }
}

/**
 * Reject wildcard bind addresses instead of silently treating them as loopback.
 * @param {unknown} host - configured bind host.
 * @returns {{ ok: true, host: string } | { ok: false, code: 'wildcard-bind-unsupported' }} bind check.
 */
export function checkBindHost(host) {
  const value = typeof host === 'string' ? host.trim() : ''
  if (value === '' || WILDCARD_BINDS.includes(value.toLowerCase())) {
    return { ok: false, code: 'wildcard-bind-unsupported' }
  }
  return { ok: true, host: value }
}

/**
 * Evaluate the trust fence for one request. Forwarding headers are ignored.
 * @param {{ hostHeader?: unknown, remoteAddress?: string, trustedHosts?: string[], allowLoopback?: boolean, bindHost?: string }} input - request facts.
 * @returns {{ ok: boolean, code?: 'FORBIDDEN_ORIGIN', reason?: string, authority?: object }} decision.
 */
export function checkTrustFence(input = {}) {
  const remoteAddress = typeof input.remoteAddress === 'string' ? stripIpv6Brackets(input.remoteAddress) : ''
  const remoteLoopback = remoteAddress !== '' && isLoopbackHost(remoteAddress)
  const authority = parseRequestAuthority(input.hostHeader, input.scheme)
  if (!authority) {
    return { ok: false, code: 'FORBIDDEN_ORIGIN', reason: 'invalid-host' }
  }
  if (WILDCARD_BINDS.includes(authority.host) || authority.host === '0.0.0.0') {
    return { ok: false, code: 'FORBIDDEN_ORIGIN', reason: 'wildcard-host' }
  }
  const trusted = Array.isArray(input.trustedHosts) ? input.trustedHosts : []
  if (trusted.includes(authority.hostPort)) {
    return { ok: true, authority }
  }
  if (input.bindHost !== undefined) {
    const bind = checkBindHost(input.bindHost)
    if (!bind.ok) return { ok: false, code: 'FORBIDDEN_ORIGIN', reason: 'wildcard-bind' }
    const bindHost = stripIpv6Brackets(bind.host.toLowerCase())
    if (authority.host === bindHost) {
      return { ok: true, authority }
    }
  }
  if (input.allowLoopback !== false && remoteLoopback && authority.loopback) {
    return { ok: true, authority }
  }
  return { ok: false, code: 'FORBIDDEN_ORIGIN', reason: 'host-not-trusted' }
}

/**
 * Validate an Origin header against the already-accepted authority/scheme.
 * Missing Origin is allowed for non-browser clients; any present mismatch fails.
 * @param {{ origin?: string, authority?: { hostPort: string }, scheme?: 'http'|'https' }} input - origin facts.
 * @returns {{ ok: boolean, code?: 'FORBIDDEN_ORIGIN' }} origin decision.
 */
export function checkOrigin(input = {}) {
  if (input.origin === undefined || input.origin === null || input.origin === '') return { ok: true }
  if (!input.authority || typeof input.origin !== 'string') return { ok: false, code: 'FORBIDDEN_ORIGIN' }
  const scheme = normalizeScheme(input.scheme)
  const expectedHost = typeof input.authority.host === 'string'
    ? stripIpv6Brackets(input.authority.host.toLowerCase())
    : ''
  const expectedPort = Number.isInteger(input.authority.port)
    ? input.authority.port
    : DEFAULT_PORTS[scheme]
  if (expectedHost === '' || expectedPort < 1 || expectedPort > 65535) {
    return { ok: false, code: 'FORBIDDEN_ORIGIN' }
  }
  let parsed
  try {
    parsed = new URL(input.origin)
  } catch {
    return { ok: false, code: 'FORBIDDEN_ORIGIN' }
  }
  if (parsed.protocol !== `${scheme}:`) return { ok: false, code: 'FORBIDDEN_ORIGIN' }
  const originHost = stripIpv6Brackets(parsed.hostname.toLowerCase())
  const originPort = parsed.port === '' ? DEFAULT_PORTS[scheme] : Number(parsed.port)
  return originHost === expectedHost && originPort === expectedPort
    ? { ok: true }
    : { ok: false, code: 'FORBIDDEN_ORIGIN' }
}

/**
 * Evaluate the complete §5.2 trust fence for one HTTP request.
 *
 * Forwarding headers never widen trust. A `sec-fetch-site: cross-site` request
 * and an `Origin` that does not match the accepted authority both fail with
 * 403 `FORBIDDEN_ORIGIN`; missing Host fails closed as well.
 * @param {import('node:http').IncomingMessage|object} req - incoming request.
 * @param {{ trustedHosts?: string[], allowLoopback?: boolean, bindHost?: string, remoteAddress?: string, scheme?: 'http'|'https' }} [policy] - fence policy.
 * @returns {{ ok: boolean, code?: 'FORBIDDEN_ORIGIN', reason?: string, status?: number, authority?: object }} decision.
 */
export function evaluateRequestTrust(req, policy = {}) {
  const headers = req?.headers && typeof req.headers === 'object' ? req.headers : {}
  const scheme = normalizeScheme(policy.scheme ?? (req?.socket?.encrypted === true ? 'https' : 'http'))
  const fence = checkTrustFence({
    hostHeader: headerValue(headers, 'host'),
    remoteAddress: policy.remoteAddress ?? req?.socket?.remoteAddress,
    trustedHosts: policy.trustedHosts,
    allowLoopback: policy.allowLoopback,
    bindHost: policy.bindHost,
    scheme,
  })
  if (!fence.ok) return { ...fence, status: 403 }
  const fetchSite = String(headerValue(headers, 'sec-fetch-site') ?? '').trim().toLowerCase()
  if (fetchSite === 'cross-site') {
    return { ok: false, code: 'FORBIDDEN_ORIGIN', reason: 'cross-site', status: 403, authority: fence.authority }
  }
  const originDecision = checkOrigin({
    origin: headerValue(headers, 'origin'),
    authority: fence.authority,
    scheme,
  })
  if (!originDecision.ok) {
    return { ...originDecision, reason: 'origin-mismatch', status: 403, authority: fence.authority }
  }
  return { ok: true, authority: fence.authority }
}

/**
 * Cookie Path policy: loopback `/`, external lines bound to their basePath.
 * @param {{ loopback: boolean, basePath?: string }} input - line facts.
 * @returns {string} cookie Path.
 */
export function cookiePathFor(input) {
  if (input.loopback === true) return '/'
  const basePath = typeof input.basePath === 'string' ? input.basePath : ''
  if (basePath === '' || basePath === '/') return '/'
  if (!basePath.startsWith('/') || basePath.includes('//') || basePath.includes('?') || basePath.includes('#')) {
    throw new Error('dsh-mobile-v1: basePath must be an absolute path')
  }
  return basePath.replace(/\/+$/, '') || '/'
}

/**
 * Project the configured trusted host list to exact host:port entries only.
 * Wildcard and schemeful entries are rejected rather than normalized loosely.
 * @param {unknown} list - configured trustedHosts.
 * @returns {string[]} normalized exact host:port entries.
 */
export function normalizeTrustedHosts(list) {
  if (!Array.isArray(list)) return []
  const output = []
  for (const item of list) {
    const parsed = parseHostHeader(item)
    if (!parsed || WILDCARD_BINDS.includes(parsed.host)) {
      throw new Error(`dsh-mobile-v1: trustedHosts entry must be host:port: ${String(item)}`)
    }
    if (!output.includes(parsed.hostPort)) output.push(parsed.hostPort)
  }
  return output
}
