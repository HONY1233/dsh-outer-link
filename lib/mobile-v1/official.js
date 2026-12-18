/**
 * Official `/api/` RPC baseline and BFF bridge helpers.
 *
 * The official host owns the unified `POST /api/` entry and the two WS
 * downlinks. This module implements the carrier-independent pieces the BFF
 * needs: envelope parsing, `RpcResultT` validation, timeout policy, the
 * four-quadrant `server-request`/`client-response` bridge, and the HTTP
 * downlink GET->426 rule.
 * @module dsh-mobile-v1/official
 */
import { randomUUID } from 'node:crypto'

import { OFFICIAL_RPC_METHOD_SET } from './official-rpc-map.js'

export {
  OFFICIAL_RPC_MAP_SOURCE,
  OFFICIAL_RPC_METHODS,
  OFFICIAL_RPC_METHOD_GROUPS,
} from './official-rpc-map.js'

/** The four official envelope tags. */
export const RPC_TAGS = Object.freeze({
  clientRequest: 'client-request',
  serverResponse: 'server-response',
  serverRequest: 'server-request',
  clientResponse: 'client-response',
})

/** Unified official RPC entry path. */
export const OFFICIAL_RPC_PATH = '/api/'

/** Official WS downlink paths. */
export const OFFICIAL_DOWNLINKS = Object.freeze({
  mux: '/api/events.mux',
  host: '/api/events.host',
})

/** Official methods explicitly exempted from the 30s unary timeout. */
export const NO_TIMEOUT_METHODS = Object.freeze(new Set([
  'host.pickDirectory',
  'command.execute',
]))

/** Default unary timeout in milliseconds. */
export const DEFAULT_UNARY_TIMEOUT_MS = 30_000

/** Stable error object shape: code, message, details (details is required). */
export class OfficialRpcError extends Error {
  /**
   * @param {string} code - stable failure code.
   * @param {string} message - human-readable message.
   * @param {Record<string, unknown>} [details] - required structured details.
   */
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'OfficialRpcError'
    this.code = code
    this.details = assertDetails(details)
  }

  /** @returns {{ code: string, message: string, details: Record<string, unknown> }} wire error. */
  toError() {
    return { code: this.code, message: this.message, details: { ...this.details } }
  }
}

/**
 * Require the official error `details` field to be a plain object.
 * @param {unknown} details - candidate details.
 * @returns {Record<string, unknown>} validated details.
 */
export function assertDetails(details) {
  if (details === null || typeof details !== 'object' || Array.isArray(details)) {
    throw new TypeError('dsh-mobile-v1: official error details must be an object')
  }
  return details
}

/**
 * Build a successful `RpcResultT`.
 * @param {unknown} value - success value.
 * @returns {{ ok: true, value: unknown }} result.
 */
export function okResult(value) {
  return { ok: true, value }
}

/**
 * Build a failed `RpcResultT`; details is always present.
 * @param {string} code - stable error code.
 * @param {string} message - human-readable message.
 * @param {Record<string, unknown>} [details] - structured details.
 * @returns {{ ok: false, error: { code: string, message: string, details: Record<string, unknown> } }} result.
 */
export function errorResult(code, message, details = {}) {
  assertDetails(details)
  return { ok: false, error: { code, message, details: { ...details } } }
}

/**
 * Validate one `RpcResultT`; missing/extra shape, especially missing details, fails.
 * @param {unknown} value - candidate result.
 * @returns {{ ok: true, value: unknown } | { ok: false, error: { code: string, message: string, details: Record<string, unknown> } }} validated result.
 */
export function validateRpcResult(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('dsh-mobile-v1: RpcResultT must be an object')
  }
  if (value.ok === true) {
    if (!('value' in value)) throw new TypeError('dsh-mobile-v1: successful RpcResultT needs value')
    return { ok: true, value: value.value }
  }
  if (value.ok === false) {
    const error = value.error
    if (error === null || typeof error !== 'object' || Array.isArray(error)) {
      throw new TypeError('dsh-mobile-v1: failed RpcResultT needs error object')
    }
    if (typeof error.code !== 'string' || error.code === '') {
      throw new TypeError('dsh-mobile-v1: error.code must be a non-empty string')
    }
    if (typeof error.message !== 'string') {
      throw new TypeError('dsh-mobile-v1: error.message must be a string')
    }
    assertDetails(error.details)
    return { ok: false, error: { code: error.code, message: error.message, details: { ...error.details } } }
  }
  throw new TypeError('dsh-mobile-v1: RpcResultT.ok must be boolean')
}

/**
 * Parse a `client-request` envelope; malformed envelopes fail with `bad-request`.
 * @param {unknown} value - decoded JSON body.
 * @returns {{ type: 'client-request', rpcId: string, method: string, payload: unknown }} parsed envelope.
 */
export function parseClientRequest(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new OfficialRpcError('bad-request', 'request envelope must be an object')
  }
  if (value.type !== RPC_TAGS.clientRequest) {
    throw new OfficialRpcError('bad-request', 'request envelope type must be client-request')
  }
  if (typeof value.rpcId !== 'string' || value.rpcId === '') {
    throw new OfficialRpcError('bad-request', 'rpcId must be a non-empty string')
  }
  if (typeof value.method !== 'string' || value.method === '') {
    throw new OfficialRpcError('bad-request', 'method must be a non-empty string')
  }
  if (!OFFICIAL_RPC_METHOD_SET.has(value.method)) {
    throw new OfficialRpcError('bad-request', 'unknown method', { method: value.method })
  }
  return {
    type: RPC_TAGS.clientRequest,
    rpcId: value.rpcId,
    method: value.method,
    payload: value.payload,
  }
}

/**
 * Create a dispatcher over official methods with the 30s timeout policy.
 * @param {{ methods: Record<string, (payload: unknown, context: { rpcId: string, method: string, signal: AbortSignal, peer?: unknown }) => unknown|Promise<unknown>>, timeoutMs?: number, clock?: () => number }} options - dispatcher config.
 * @returns {(body: unknown, peer?: unknown) => Promise<{ type: 'server-response', rpcId: string, result: object }>} envelope dispatcher.
 */
export function createOfficialDispatcher(options = {}) {
  const methods = options.methods && typeof options.methods === 'object' ? options.methods : {}
  const timeoutMs = options.timeoutMs === undefined ? DEFAULT_UNARY_TIMEOUT_MS : options.timeoutMs
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('dsh-mobile-v1: official timeoutMs must be a positive number')
  }
  return async function dispatch(body, peer) {
    let envelope
    try {
      envelope = parseClientRequest(body)
    } catch (error) {
      const rpcId = body && typeof body === 'object' && typeof body.rpcId === 'string' ? body.rpcId : ''
      return {
        type: RPC_TAGS.serverResponse,
        rpcId,
        result: error instanceof OfficialRpcError
          ? errorResult(error.code, error.message, error.details)
          : errorResult('bad-request', 'malformed request envelope'),
      }
    }
    const { rpcId, method, payload } = envelope
    const handler = methods[method]
    if (typeof handler !== 'function') {
      // Known official method without a wired handler is still rejected as
      // bad-request; no not-implemented fallback code exists.
      return {
        type: RPC_TAGS.serverResponse,
        rpcId,
        result: errorResult('bad-request', 'method not wired', { method }),
      }
    }
    const controller = new AbortController()
    const timeoutMsForMethod = NO_TIMEOUT_METHODS.has(method) ? null : timeoutMs
    const context = { rpcId, method, signal: controller.signal, peer }
    let timer = null
    let timedOut = false
    if (timeoutMsForMethod !== null) {
      timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, timeoutMsForMethod)
      timer.unref?.()
    }
    try {
      const raw = await Promise.race([
        Promise.resolve().then(() => handler(payload, context)),
        ...(timeoutMsForMethod === null ? [] : [new Promise((_, reject) => {
          controller.signal.addEventListener('abort', () => {
            reject(new OfficialRpcError('timeout', 'unary RPC timed out', { timeoutMs: timeoutMsForMethod }))
          }, { once: true })
        })]),
      ])
      const result = validateRpcResult(raw)
      return { type: RPC_TAGS.serverResponse, rpcId, result }
    } catch (error) {
      if (timedOut) {
        return {
          type: RPC_TAGS.serverResponse,
          rpcId,
          result: errorResult('timeout', 'unary RPC timed out', { timeoutMs: timeoutMsForMethod }),
        }
      }
      if (error instanceof OfficialRpcError) {
        return { type: RPC_TAGS.serverResponse, rpcId, result: errorResult(error.code, error.message, error.details) }
      }
      return {
        type: RPC_TAGS.serverResponse,
        rpcId,
        result: errorResult('internal', 'official method failed', { method }),
      }
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }
}

/**
 * Four-quadrant bridge for BFF-projected `server-request` messages.
 * `client-response` is only a reply carrier; it never registers a method.
 * @param {{ timeoutMs?: number, idFactory?: () => string }} [options] - bridge options.
 * @returns {{ receive: (message: unknown, peer: unknown) => { accepted: boolean, rpcId?: string, request?: object, error?: object }, respond: (message: unknown, peer: unknown) => { accepted: boolean, rpcId?: string, error?: object }, pendingCount: () => number }} bridge.
 */
export function createQuadrantBridge(options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_UNARY_TIMEOUT_MS
  const idFactory = options.idFactory ?? (() => `bff-${randomUUID()}`)
  /** @type {Map<string, { peer: unknown, resolve: (value: unknown) => void, timer: NodeJS.Timeout }>} */
  const pending = new Map()

  function receive(message, peer) {
    if (message === null || typeof message !== 'object' || message.type !== RPC_TAGS.serverRequest) {
      return { accepted: false, error: { code: 'bad-request', message: 'not a server-request', details: {} } }
    }
    if (typeof message.method !== 'string' || message.method === '') {
      return { accepted: false, error: { code: 'bad-request', message: 'server-request needs method', details: {} } }
    }
    const rpcId = typeof message.rpcId === 'string' && message.rpcId !== '' ? message.rpcId : idFactory()
    if (pending.has(rpcId)) {
      return { accepted: false, rpcId, error: { code: 'duplicate-rpc-id', message: 'rpcId is already pending', details: { rpcId } } }
    }
    let resolve
    const promise = new Promise((res) => { resolve = res })
    const timer = setTimeout(() => {
      const entry = pending.get(rpcId)
      if (!entry) return
      pending.delete(rpcId)
      entry.resolve({ ok: false, error: { code: 'timeout', message: 'server-request timed out', details: { timeoutMs } } })
    }, timeoutMs)
    timer.unref?.()
    pending.set(rpcId, { peer, resolve, timer, promise })
    return {
      accepted: true,
      rpcId,
      request: {
        type: 'request-frame',
        rpcId,
        method: message.method,
        payload: message.payload,
        peer,
      },
      promise,
    }
  }

  function respond(message, peer) {
    if (message === null || typeof message !== 'object' || message.type !== RPC_TAGS.clientResponse) {
      return { accepted: false, error: { code: 'bad-request', message: 'not a client-response', details: {} } }
    }
    const rpcId = typeof message.rpcId === 'string' ? message.rpcId : ''
    const entry = pending.get(rpcId)
    if (!entry) {
      return { accepted: false, rpcId, error: { code: 'not-pending', message: 'request is not pending', details: {} } }
    }
    if (entry.peer !== undefined && peer !== undefined && entry.peer !== peer) {
      return { accepted: false, rpcId, error: { code: 'forbidden-origin', message: 'reply peer does not match', details: {} } }
    }
    clearTimeout(entry.timer)
    pending.delete(rpcId)
    entry.resolve({ ok: true, value: message.payload })
    return { accepted: true, rpcId }
  }

  return { receive, respond, pendingCount: () => pending.size }
}

/**
 * Handle an official HTTP request: only POST `/api/` is an entry; GET on a
 * downlink path returns 426; no SSE fallback is offered.
 * @param {import('node:http').IncomingMessage} req - request.
 * @param {import('node:http').ServerResponse} res - response.
 * @param {{ path?: string, dispatcher?: (body: unknown, peer?: unknown) => Promise<object>, peer?: unknown, readBody?: (req: import('node:http').IncomingMessage) => Promise<unknown> }} [options] - handler options.
 * @returns {Promise<boolean>} true when the request was handled.
 */
export async function handleOfficialHttp(req, res, options = {}) {
  const rawUrl = String(req.url || '/')
  const path = options.path ?? rawUrl.split('?')[0]
  if (path === OFFICIAL_DOWNLINKS.mux || path === OFFICIAL_DOWNLINKS.host) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.writeHead(426, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ ok: false, error: { code: 'upgrade-required', message: 'use WebSocket', details: {} } }))
      return true
    }
    return false
  }
  if (path !== OFFICIAL_RPC_PATH) return false
  if (req.method !== 'POST') {
    res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', allow: 'POST', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ ok: false, error: { code: 'bad-request', message: 'POST required', details: {} } }))
    return true
  }
  if (typeof options.dispatcher !== 'function') {
    res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ ok: false, error: { code: 'gateway-unavailable', message: 'official dispatcher unavailable', details: {} } }))
    return true
  }
  let body
  try {
    body = typeof options.readBody === 'function'
      ? await options.readBody(req)
      : await readJsonBody(req)
  } catch {
    body = null
  }
  const envelope = await options.dispatcher(body, options.peer)
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(envelope))
  return true
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 1024 * 1024) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (error) { reject(error) }
    })
    req.on('error', reject)
  })
}
