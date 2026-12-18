/**
 * Official `authorizeIndex` cookie exchange and `peerState` helpers.
 *
 * Implements the supplement §3.2 rules: a per-process launch token is
 * exchanged only on `GET /` for an authority-bound signed cookie, followed by
 * a 303 to a clean `./`; cookies are host-only, HttpOnly, SameSite=Strict and
 * bound to the authority (and basePath when outside loopback).
 * @module dsh-mobile-v1/official-cookie
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/** Deterministic cookie name prefix. */
export const COOKIE_NAME_PREFIX = 'dsh_session_'

/** Launch-token exchange route for API peers. */
export const CONNECT_PATH = '/connect'

/** Allowed interaction participation declarations for `/connect`. */
export const CONNECT_INTERACTIONS = Object.freeze(['answer', 'none'])

/** Default cookie lifetime in days. */
export const DEFAULT_COOKIE_MAX_AGE_DAYS = 30

/** Closed `peerState` values. */
export const PEER_STATES = Object.freeze(['valid', 'expiring', 'revoked', 'unknown'])

/** Generate a per-process random launch token. */
export function createLaunchToken() {
  return randomBytes(32).toString('base64url')
}

/**
 * Deterministic cookie name for one authority.
 * @param {string} authority - scheme://host:port (normalized).
 * @returns {string} cookie name.
 */
export function cookieNameForAuthority(authority) {
  const digest = createHash('sha256').update(String(authority)).digest('base64url').slice(0, 12)
  return `${COOKIE_NAME_PREFIX}${digest}`
}

/**
 * Normalize an authority to scheme://host:port.
 * @param {{ scheme?: string, host: string, port?: number }} input - authority parts.
 * @returns {string} normalized authority.
 */
export function normalizeAuthority(input) {
  const scheme = input.scheme === 'https' || input.port === 443 ? 'https' : 'http'
  const host = String(input.host).toLowerCase()
  return `${scheme}://${host}${input.port !== undefined ? `:${input.port}` : ''}`
}

function sign(secret, payload) {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

/**
 * Issue an authority-bound signed cookie value.
 * @param {{ secret: string|Buffer, authority: string, now?: number, maxAgeDays?: number, id?: string }} options - issuance options.
 * @returns {{ name: string, value: string, expiresAt: number, issuedAt: number, attributes: string[] }} cookie data.
 */
export function issueOfficialCookie(options) {
  if (!options || (typeof options.secret !== 'string' && !Buffer.isBuffer(options.secret))) {
    throw new TypeError('dsh-mobile-v1: cookie secret is required')
  }
  if (typeof options.authority !== 'string' || options.authority === '') {
    throw new TypeError('dsh-mobile-v1: cookie authority is required')
  }
  const now = options.now ?? Date.now()
  const maxAgeDays = options.maxAgeDays ?? DEFAULT_COOKIE_MAX_AGE_DAYS
  if (!Number.isSafeInteger(maxAgeDays) || maxAgeDays <= 0) {
    throw new Error('dsh-mobile-v1: cookie maxAgeDays must be a positive integer')
  }
  const issuedAt = Math.floor(now / 1000)
  const expiresAt = issuedAt + maxAgeDays * 86_400
  const operatorId = options.operatorId
  const isApi = operatorId !== undefined
  if (isApi && (typeof operatorId !== 'string' || operatorId === '')) {
    throw new TypeError('dsh-mobile-v1: operatorId must be a non-empty string')
  }
  const claims = isApi
    ? {
      v: 2,
      a: createHash('sha256').update(options.authority).digest('base64url').slice(0, 16),
      iat: issuedAt,
      exp: expiresAt,
      id: operatorId,
    }
    : {
      v: 1,
      a: createHash('sha256').update(options.authority).digest('base64url').slice(0, 16),
      iat: issuedAt,
      exp: expiresAt,
      jti: options.id ?? randomBytes(9).toString('base64url'),
    }
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const value = `${body}.${sign(options.secret, body)}`
  const maxAge = maxAgeDays * 86_400
  return {
    name: cookieNameForAuthority(options.authority),
    value,
    issuedAt,
    expiresAt,
    kind: isApi ? 'api' : 'browser',
    ...(isApi ? { operatorId } : { jti: claims.jti }),
    attributes: [
      `Path=/`,
      `Max-Age=${maxAge}`,
      `HttpOnly`,
      `SameSite=Strict`,
    ],
  }
}

/**
 * Verify one cookie header value for an authority.
 * @param {{ secret: string|Buffer, authority: string, cookieHeader?: string, name?: string, now?: number, revoked?: Set<string> }} options - verification inputs.
 * @returns {{ ok: boolean, state?: string, expiresAt?: number, jti?: string }} verification outcome.
 */
export function verifyOfficialCookie(options) {
  const nowSec = Math.floor((options.now ?? Date.now()) / 1000)
  const name = options.name ?? cookieNameForAuthority(options.authority)
  const header = typeof options.cookieHeader === 'string' ? options.cookieHeader : ''
  const pair = header.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))
  if (!pair) return { ok: false, state: 'unknown' }
  const value = pair.slice(name.length + 1)
  const dot = value.lastIndexOf('.')
  if (dot <= 0) return { ok: false, state: 'unknown' }
  const body = value.slice(0, dot)
  const provided = value.slice(dot + 1)
  const expected = sign(options.secret, body)
  const left = Buffer.from(provided)
  const right = Buffer.from(expected)
  if (left.length !== right.length || !timingSafeEqual(left, right)) return { ok: false, state: 'unknown' }
  let claims
  try {
    claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return { ok: false, state: 'unknown' }
  }
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) return { ok: false, state: 'unknown' }
  let kind
  let identifier
  if (claims.v === 1) {
    if (typeof claims.jti !== 'string' || claims.jti === '') return { ok: false, state: 'unknown' }
    kind = 'browser'
    identifier = claims.jti
  } else if (claims.v === 2) {
    if (typeof claims.id !== 'string' || claims.id === '') return { ok: false, state: 'unknown' }
    kind = 'api'
    identifier = claims.id
  } else {
    return { ok: false, state: 'unknown' }
  }
  if (!Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp <= claims.iat || claims.iat > nowSec) {
    return { ok: false, state: 'unknown' }
  }
  const authorityHash = createHash('sha256').update(options.authority).digest('base64url').slice(0, 16)
  if (claims.a !== authorityHash) return { ok: false, state: 'unknown' }
  if (options.revoked instanceof Set && options.revoked.has(identifier)) return { ok: false, state: 'revoked' }
  if (claims.exp <= nowSec) return { ok: false, state: 'unknown' }
  return {
    ok: true,
    state: 'valid',
    expiresAt: claims.exp * 1000,
    kind,
    ...(kind === 'api' ? { operatorId: identifier } : { jti: identifier }),
  }
}

/**
 * Compute `peerState` from credential timestamps, independent of cookie lifetime.
 * @param {{ expiresAt?: number, revoked?: boolean, known?: boolean, now?: number, expiringWindowMs?: number }} input - peer state inputs.
 * @returns {'valid'|'expiring'|'revoked'|'unknown'} state.
 */
export function peerState(input = {}) {
  if (input.known === false) return 'unknown'
  if (input.revoked === true) return 'revoked'
  if (typeof input.expiresAt !== 'number' || !Number.isFinite(input.expiresAt)) return 'unknown'
  const now = input.now ?? Date.now()
  if (input.expiresAt <= now) return 'revoked'
  const windowMs = input.expiringWindowMs ?? 24 * 60 * 60 * 1000
  if (input.expiresAt - now <= windowMs) return 'expiring'
  return 'valid'
}

/**
 * Decide the `GET /` launch-token exchange.
 * @param {{ method?: string, pathname?: string, query?: URLSearchParams|Record<string,string>, hostHeader?: string, authority: string, launchToken: string, cookieSecret: string|Buffer, now?: number, maxAgeDays?: number, secure?: boolean, basePath?: string }} input - request facts.
 * @returns {{ handled: true, status: number, location?: string, setCookie?: string, error?: object } | { handled: false }} exchange decision.
 */
export function authorizeIndexDecision(input) {
  const pathname = input.pathname ?? '/'
  if (pathname !== '/' || input.method !== 'GET') return { handled: false }
  const query = input.query instanceof URLSearchParams
    ? input.query
    : new URLSearchParams(input.query ?? {})
  const tokens = query.getAll('token')
  const hostMatches = input.hostHeader === undefined || input.hostHeader === input.authority.replace(/^[a-z]+:\/\//, '')
  if (tokens.length !== 1 || !hostMatches) {
    return {
      handled: true,
      status: 401,
      error: { code: 'UNAUTHORIZED', message: 'invalid launch token', details: {} },
    }
  }
  const provided = Buffer.from(tokens[0])
  const expected = Buffer.from(input.launchToken)
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return {
      handled: true,
      status: 401,
      error: { code: 'UNAUTHORIZED', message: 'invalid launch token', details: {} },
    }
  }
  const cookie = issueOfficialCookie({
    secret: input.cookieSecret,
    authority: input.authority,
    now: input.now,
    maxAgeDays: input.maxAgeDays,
  })
  const attrs = [...cookie.attributes]
  if (input.secure === true) attrs.push('Secure')
  if (input.basePath && input.basePath !== '/' && input.basePath !== '') {
    const pathIndex = attrs.indexOf('Path=/')
    if (pathIndex !== -1) attrs[pathIndex] = `Path=${input.basePath}`
  }
  return {
    handled: true,
    status: 303,
    location: './',
    setCookie: `${cookie.name}=${cookie.value}; ${attrs.join('; ')}`,
  }
}

function cookieAttributesFor(cookie, input = {}) {
  const attrs = [...cookie.attributes]
  if (input.secure === true) attrs.push('Secure')
  if (input.basePath && input.basePath !== '/' && input.basePath !== '') {
    const pathIndex = attrs.indexOf('Path=/')
    if (pathIndex !== -1) attrs[pathIndex] = `Path=${input.basePath}`
  }
  return attrs
}

/**
 * Decide the `GET /connect` launch-token exchange that publishes an API
 * operator (supplement §3.2/§4.8): interactions default to `none`, are
 * declared at most once as `answer` or `none`, and an operator is only
 * published after the launch token and authority pass validation.
 * @param {{ method?: string, pathname?: string, query?: URLSearchParams|Record<string,string>, hostHeader?: string, authority: string, launchToken: string, cookieSecret: string|Buffer, now?: number, maxAgeDays?: number, secure?: boolean, basePath?: string, operatorId?: string, publish?: (interactions: 'answer'|'none') => string }} input - request facts.
 * @returns {{ handled: true, status: number, location?: string, setCookie?: string, interactions?: string, operatorId?: string, error?: object } | { handled: false }} connect decision.
 */
export function authorizeConnectDecision(input) {
  const pathname = input.pathname ?? CONNECT_PATH
  if (pathname !== CONNECT_PATH) return { handled: false }
  const query = input.query instanceof URLSearchParams
    ? input.query
    : new URLSearchParams(input.query ?? {})
  const declarations = query.getAll('interactions')
  const interactions = declarations[0] ?? 'none'
  if (declarations.length > 1 || !CONNECT_INTERACTIONS.includes(interactions)) {
    return {
      handled: true,
      status: 400,
      error: { code: 'bad-request', message: 'interactions must be declared once as answer or none', details: {} },
    }
  }
  const tokens = query.getAll('token')
  const hostMatches = input.hostHeader === undefined || input.hostHeader === input.authority.replace(/^[a-z]+:\/\//, '')
  if (input.method !== 'GET' || tokens.length !== 1 || !hostMatches) {
    return {
      handled: true,
      status: 401,
      error: { code: 'UNAUTHORIZED', message: 'invalid launch token', details: {} },
    }
  }
  const provided = Buffer.from(tokens[0])
  const expected = Buffer.from(input.launchToken)
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return {
      handled: true,
      status: 401,
      error: { code: 'UNAUTHORIZED', message: 'invalid launch token', details: {} },
    }
  }
  let operatorId = input.operatorId
  if (operatorId === undefined && typeof input.publish === 'function') operatorId = input.publish(interactions)
  if (typeof operatorId !== 'string' || operatorId === '') {
    throw new Error('dsh-mobile-v1: connect requires an operator id or publish callback')
  }
  const cookie = issueOfficialCookie({
    secret: input.cookieSecret,
    authority: input.authority,
    now: input.now,
    maxAgeDays: input.maxAgeDays,
    operatorId,
  })
  const attrs = cookieAttributesFor(cookie, input)
  return {
    handled: true,
    status: 302,
    location: './api/remote.mux',
    setCookie: `${cookie.name}=${cookie.value}; ${attrs.join('; ')}`,
    interactions,
    operatorId,
  }
}

/**
 * Renew an unexpired browser or API cookie after the same verification gate.
 * The identifier (`jti` or `operatorId`) and authority scope are preserved, the
 * expiry window is refreshed, and the caller's pending state / instanceId are
 * never touched by this pure decision helper. Expired, revoked, tampered or
 * cross-kind cookies fail closed as `401 UNAUTHORIZED`.
 * @param {{ cookieHeader?: string, secret: string|Buffer, authority: string, name?: string, now?: number, revoked?: Set<string>, maxAgeDays?: number, secure?: boolean, basePath?: string }} input - renewal inputs.
 * @returns {{ ok: true, kind: 'browser'|'api', setCookie: string, expiresAt: number, issuedAt: number, jti?: string, operatorId?: string } | { ok: false, status: 401, code: 'UNAUTHORIZED', state: string }} renewal decision.
 */
export function renewOfficialCookieDecision(input = {}) {
  const browser = verifySixStepCookie(input)
  let kind
  let identifier
  if (browser.ok) {
    kind = 'browser'
    identifier = browser.jti
  } else {
    const api = verifyApiCookie(input)
    if (!api.ok) {
      return {
        ok: false,
        status: 401,
        code: 'UNAUTHORIZED',
        state: api.state ?? browser.state ?? 'unknown',
      }
    }
    kind = 'api'
    identifier = api.operatorId
  }
  const cookie = issueOfficialCookie({
    secret: input.secret,
    authority: input.authority,
    now: input.now,
    ...(input.maxAgeDays === undefined ? {} : { maxAgeDays: input.maxAgeDays }),
    ...(kind === 'api' ? { operatorId: identifier } : { id: identifier }),
  })
  const attrs = cookieAttributesFor(cookie, input)
  return {
    ok: true,
    kind,
    setCookie: `${cookie.name}=${cookie.value}; ${attrs.join('; ')}`,
    expiresAt: cookie.expiresAt,
    issuedAt: cookie.issuedAt,
    ...(kind === 'api' ? { operatorId: identifier } : { jti: identifier }),
  }
}

/**
 * Validate the six-step verification gate for a request cookie before dispatch.
 * Steps: parse, signature, authority, expiry, revocation, cookie-name match.
 * @param {{ cookieHeader?: string, secret: string|Buffer, authority: string, name?: string, now?: number, revoked?: Set<string> }} input - verification inputs.
 * @returns {{ ok: true, jti: string, expiresAt: number } | { ok: false, status: 401, code: 'UNAUTHORIZED', state: string }} gate result.
 */
export function verifySixStepCookie(input) {
  let parsedName = null
  if (typeof input.cookieHeader === 'string') {
    const pairs = input.cookieHeader.split(';').map((part) => part.trim()).filter((part) => part.includes('='))
    const found = pairs.map((part) => part.slice(0, part.indexOf('=')).trim()).filter((part) => part === (input.name ?? cookieNameForAuthority(input.authority)))
    if (found.length === 1) parsedName = found[0]
  }
  const expectedName = input.name ?? cookieNameForAuthority(input.authority)
  if (parsedName !== expectedName) return { ok: false, status: 401, code: 'UNAUTHORIZED', state: 'unknown' }
  const verdict = verifyOfficialCookie(input)
  if (!verdict.ok) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', state: verdict.state ?? 'unknown' }
  }
  if (verdict.kind !== 'browser') {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', state: 'unknown' }
  }
  return { ok: true, jti: verdict.jti, expiresAt: verdict.expiresAt }
}

/**
 * Verify an API operator cookie issued by `/connect`; browser cookies are
 * rejected so page sessions and API peers never confuse each other.
 * @param {{ cookieHeader?: string, secret: string|Buffer, authority: string, name?: string, now?: number, revoked?: Set<string> }} input - verification inputs.
 * @returns {{ ok: true, operatorId: string, expiresAt: number } | { ok: false, status: 401, code: 'UNAUTHORIZED', state: string }} gate result.
 */
export function verifyApiCookie(input) {
  const expectedName = input.name ?? cookieNameForAuthority(input.authority)
  let found = 0
  if (typeof input.cookieHeader === 'string') {
    for (const part of input.cookieHeader.split(';')) {
      const at = part.indexOf('=')
      if (at !== -1 && part.slice(0, at).trim() === expectedName) found += 1
    }
  }
  if (found !== 1) return { ok: false, status: 401, code: 'UNAUTHORIZED', state: 'unknown' }
  const verdict = verifyOfficialCookie(input)
  if (!verdict.ok) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', state: verdict.state ?? 'unknown' }
  }
  if (verdict.kind !== 'api') {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', state: 'unknown' }
  }
  return { ok: true, operatorId: verdict.operatorId, expiresAt: verdict.expiresAt }
}
