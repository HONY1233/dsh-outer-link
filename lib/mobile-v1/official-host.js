/**
 * Official host `/api/` bridge and WebSocket downlinks (M1-02/M1-03).
 *
 * The official host owns `POST /api/` and the two upgrade-only downlinks
 * `/api/events.mux` and `/api/events.host`. This module wires the library
 * baseline in `official.js` to a real Node HTTP server / Cordis webServer:
 * injectable method registry, authority-bound launch cookie verification,
 * `GET /` single-hop exchange (opt-in), four-quadrant replies, and per-channel
 * sequence-numbered WebSocket downlinks. It deliberately does not invent the
 * upstream ~50-method universe: callers inject the method table, with only the
 * readiness method `host.describe` added when absent.
 * @module dsh-mobile-v1/official-host
 */
import { randomBytes } from 'node:crypto'
import { WebSocketServer } from 'ws'

import { parseMultipartRequest } from './multipart.js'

import {
  authorizeConnectDecision,
  authorizeIndexDecision,
  renewOfficialCookieDecision,
  verifyApiCookie,
  verifySixStepCookie,
} from './auth/official-cookie.js'
import {
  OFFICIAL_DOWNLINKS,
  OFFICIAL_RPC_PATH,
  RPC_TAGS,
  createOfficialDispatcher,
  createQuadrantBridge,
  errorResult,
  handleOfficialHttp,
  okResult,
} from './official.js'

const DOWNLINK_PATHS = Object.freeze([OFFICIAL_DOWNLINKS.mux, OFFICIAL_DOWNLINKS.host])

function jsonReply(res, status, body, extraHeaders = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(payload.length),
    'cache-control': 'no-store',
    ...extraHeaders,
  })
  res.end(payload)
}

function parseCookieHeader(header) {
  return typeof header === 'string' ? header : ''
}

function parseRequestUrl(req) {
  try {
    return new URL(req.url ?? '/', 'http://official.invalid')
  } catch {
    return null
  }
}

/**
 * Create an official host bridge.
 * @param {{
 *   methods?: Record<string, (payload: unknown, context: object) => unknown|Promise<unknown>>,
 *   cookie?: { secret: string|Buffer, authority: string, launchToken?: string, revoked?: Set<string>, maxAgeDays?: number, now?: () => number } | null,
 *   requireCookie?: boolean,
 *   serveIndexExchange?: boolean,
 *   serveConnect?: boolean,
 *   publishOperator?: (interactions: 'answer'|'none') => string,
 *   authorizeMethod?: (input: { method: string, peer: object }) => { ok: true } | { ok: false, status?: number, code: string, message?: string, details?: object },
 *   timeoutMs?: number,
 *   readBody?: (req: import('node:http').IncomingMessage) => Promise<unknown>,
 *   maxBodyBytes?: number,
 * }} [options] - bridge options.
 * @returns {{
 *   handleHttp: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<boolean>,
 *   handleIndexExchange: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => boolean,
 *   handleConnect: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => boolean,
 *   renewSession: (req: { headers?: Record<string, unknown> }) => object,
 *   operatorCount: () => number,
 *   handleUpgrade: (req: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => void,
 *   broadcast: (channel: 'mux'|'host', frame: object) => object,
 *   sendServerRequest: (channel: 'mux'|'host', message: { rpcId?: string, method: string, payload?: unknown }, peer?: unknown) => { accepted: boolean, rpcId?: string, request?: object, promise: Promise<object>, error?: object },
 *   receiveMessage: (channel: 'mux'|'host', message: unknown, peer?: unknown) => { accepted: boolean, rpcId?: string, error?: object },
 *   subscriberCount: (channel?: 'mux'|'host') => number,
 *   methodNames: () => string[],
 *   dispatch: (body: unknown, peer?: object) => Promise<object>,
 *   close: () => Promise<void>,
 * }} host bridge.
 */
export function createOfficialHost(options = {}) {
  const sourceMethods = options.methods && typeof options.methods === 'object' ? options.methods : {}
  const methods = {}
  for (const [name, handler] of Object.entries(sourceMethods)) {
    if (typeof handler === 'function') methods[name] = handler
  }
  if (!Object.prototype.hasOwnProperty.call(methods, 'host.describe')) {
    methods['host.describe'] = () => okResult({
      ready: true,
      service: 'dsh-mobile-official',
      methods: Object.keys(methods).sort(),
    })
  }
  const cookie = options.cookie ?? null
  const requireCookie = options.requireCookie === true
  const serveIndexExchange = options.serveIndexExchange === true
  const serveConnect = options.serveConnect === true
  if (requireCookie && (!cookie || typeof cookie.authority !== 'string' || cookie.authority === '')) {
    throw new Error('dsh-mobile-v1: official host requireCookie needs cookie authority')
  }
  const authorizeMethod = typeof options.authorizeMethod === 'function' ? options.authorizeMethod : () => ({ ok: true })
  const timeoutMs = options.timeoutMs
  const maxBodyBytes = Number.isSafeInteger(options.maxBodyBytes) && options.maxBodyBytes > 0 ? options.maxBodyBytes : 1024 * 1024
  const maxMultipartBytes = Number.isSafeInteger(options.maxMultipartBytes) && options.maxMultipartBytes > 0
    ? options.maxMultipartBytes
    : 16 * 1024 * 1024

  const wrappedMethods = {}
  for (const [name, handler] of Object.entries(methods)) {
    wrappedMethods[name] = async (payload, context) => {
      const decision = authorizeMethod({ method: name, peer: context?.peer ?? {} })
      if (decision && decision.ok === false) {
        return errorResult(decision.code ?? 'SCOPE_DENIED', decision.message ?? 'method denied', decision.details ?? {})
      }
      return handler(payload, context)
    }
  }
  const dispatcher = createOfficialDispatcher({
    methods: wrappedMethods,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  })

  const bridges = {
    mux: createQuadrantBridge({ timeoutMs: timeoutMs ?? 30_000 }),
    host: createQuadrantBridge({ timeoutMs: timeoutMs ?? 30_000 }),
  }
  const channels = { mux: new Map(), host: new Map() }
  const sequences = { mux: 0, host: 0 }
  const apiOperators = new Map()
  let nextConnectionId = 0
  const wss = new WebSocketServer({ noServer: true })
  let closed = false

  function publishOperator(interactions) {
    const operatorId = typeof options.publishOperator === 'function'
      ? options.publishOperator(interactions)
      : `api_${randomBytes(9).toString('base64url')}`
    if (typeof operatorId !== 'string' || operatorId === '') {
      throw new Error('dsh-mobile-v1: publishOperator must return a non-empty id')
    }
    apiOperators.set(operatorId, { operatorId, interactions })
    return operatorId
  }

  function verifyCookieHeader(req) {
    if (!cookie) return { ok: true, kind: 'anonymous' }
    const cookieHeader = parseCookieHeader(req.headers?.cookie)
    const browserVerdict = verifySixStepCookie({
      cookieHeader,
      secret: cookie.secret,
      authority: cookie.authority,
      ...(cookie.now === undefined ? {} : { now: cookie.now() }),
      ...(cookie.revoked === undefined ? {} : { revoked: cookie.revoked }),
    })
    if (browserVerdict.ok) return { ...browserVerdict, kind: 'browser' }
    const apiVerdict = verifyApiCookie({
      cookieHeader,
      secret: cookie.secret,
      authority: cookie.authority,
      ...(cookie.now === undefined ? {} : { now: cookie.now() }),
      ...(cookie.revoked === undefined ? {} : { revoked: cookie.revoked }),
    })
    if (apiVerdict.ok) {
      const operator = apiOperators.get(apiVerdict.operatorId)
      if (!operator) {
        return { ok: false, status: 401, code: 'UNAUTHORIZED', state: 'unknown' }
      }
      return {
        ok: true,
        kind: 'api',
        operatorId: apiVerdict.operatorId,
        interactions: operator.interactions,
        expiresAt: apiVerdict.expiresAt,
      }
    }
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      state: apiVerdict.state ?? browserVerdict.state ?? 'unknown',
    }
  }

  function buildPeer(req, cookieResult) {
    return {
      kind: 'official-http',
      authority: cookie?.authority,
      ...(cookieResult?.jti === undefined ? {} : { cookieJti: cookieResult.jti }),
      ...(cookieResult?.kind === 'api'
        ? { operatorId: cookieResult.operatorId, interactions: cookieResult.interactions }
        : {}),
      ...(req.headers?.host === undefined ? {} : { host: String(req.headers.host) }),
    }
  }

  const readRawBody = (req, limit) => new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
  const readBody = typeof options.readBody === 'function'
    ? options.readBody
    : async (req) => {
      const contentType = String(req.headers?.['content-type'] ?? '')
      if (/^multipart\/form-data\b/i.test(contentType)) {
        const raw = await readRawBody(req, maxMultipartBytes)
        return parseMultipartRequest(raw, contentType)
      }
      const raw = await readRawBody(req, maxBodyBytes)
      return JSON.parse(raw.toString('utf8'))
    }

  async function handleHttp(req, res) {
    if (closed) return false
    const url = parseRequestUrl(req)
    const pathname = url?.pathname ?? String(req.url ?? '/').split('?')[0]
    const isDownlink = pathname === OFFICIAL_DOWNLINKS.mux || pathname === OFFICIAL_DOWNLINKS.host
    const isRpc = pathname === OFFICIAL_RPC_PATH
    if (!isDownlink && !isRpc) return false
    if (isDownlink) {
      // GET/HEAD downlinks never fall back to SSE; 426 is the only HTTP answer.
      if (req.method === 'GET' || req.method === 'HEAD') {
        return handleOfficialHttp(req, res, { path: pathname })
      }
      return false
    }
    let cookieResult
    if (requireCookie) {
      cookieResult = verifyCookieHeader(req)
      if (!cookieResult.ok) {
        jsonReply(res, cookieResult.status ?? 401, {
          ok: false,
          error: { code: cookieResult.code ?? 'UNAUTHORIZED', message: 'official session cookie required', details: {} },
        })
        return true
      }
    }
    const peer = buildPeer(req, cookieResult)
    return handleOfficialHttp(req, res, {
      path: pathname,
      dispatcher: (body) => dispatcher(body, peer),
      peer,
      readBody: (request) => readBody(request),
    })
  }

  function handleIndexExchange(req, res) {
    if (!serveIndexExchange || !cookie) return false
    const url = parseRequestUrl(req)
    if (!url) return false
    const decision = authorizeIndexDecision({
      method: req.method,
      pathname: url.pathname,
      query: url.searchParams,
      hostHeader: req.headers?.host,
      authority: cookie.authority,
      launchToken: cookie.launchToken ?? '',
      cookieSecret: cookie.secret,
      ...(cookie.now === undefined ? {} : { now: cookie.now() }),
      ...(cookie.maxAgeDays === undefined ? {} : { maxAgeDays: cookie.maxAgeDays }),
      secure: cookie.authority.startsWith('https://'),
    })
    if (!decision.handled) return false
    const headers = { 'cache-control': 'no-store' }
    if (decision.setCookie) headers['set-cookie'] = decision.setCookie
    if (decision.location) headers.location = decision.location
    if (decision.error) {
      jsonReply(res, decision.status, { ok: false, error: decision.error }, headers)
      return true
    }
    res.writeHead(decision.status, headers)
    res.end()
    return true
  }

  function handleConnect(req, res) {
    if (!serveConnect || !cookie) return false
    const url = parseRequestUrl(req)
    if (!url) return false
    const decision = authorizeConnectDecision({
      method: req.method,
      pathname: url.pathname,
      query: url.searchParams,
      hostHeader: req.headers?.host,
      authority: cookie.authority,
      launchToken: cookie.launchToken ?? '',
      cookieSecret: cookie.secret,
      ...(cookie.now === undefined ? {} : { now: cookie.now() }),
      ...(cookie.maxAgeDays === undefined ? {} : { maxAgeDays: cookie.maxAgeDays }),
      secure: cookie.authority.startsWith('https://'),
      publish: publishOperator,
    })
    if (!decision.handled) return false
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
    if (decision.setCookie) headers['set-cookie'] = decision.setCookie
    if (decision.location) headers.location = decision.location
    if (decision.error) {
      jsonReply(res, decision.status, { ok: false, error: decision.error }, headers)
      return true
    }
    res.writeHead(decision.status, headers)
    res.end()
    return true
  }

  /**
   * Renew an existing session cookie through the same verification gate.
   * Renewal never publishes/removes an operator and never modifies pending
   * state; API cookies additionally require a still-published operator.
   * @param {{ headers?: Record<string, unknown> }} req - request carrying the cookie.
   * @returns {ReturnType<typeof renewOfficialCookieDecision>} renewal decision, including `setCookie`.
   */
  function renewSession(req) {
    if (!cookie) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', state: 'unknown' }
    }
    const decision = renewOfficialCookieDecision({
      cookieHeader: parseCookieHeader(req.headers?.cookie),
      secret: cookie.secret,
      authority: cookie.authority,
      ...(cookie.now === undefined ? {} : { now: cookie.now() }),
      ...(cookie.revoked === undefined ? {} : { revoked: cookie.revoked }),
      ...(cookie.maxAgeDays === undefined ? {} : { maxAgeDays: cookie.maxAgeDays }),
      secure: cookie.authority.startsWith('https://'),
    })
    if (!decision.ok) return decision
    if (decision.kind === 'api' && !apiOperators.has(decision.operatorId)) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', state: 'unknown' }
    }
    return decision
  }

  function channelFor(channel) {
    if (channel !== 'mux' && channel !== 'host') throw new Error('dsh-mobile-v1: unknown official downlink channel')
    return channel
  }

  function broadcast(channel, frame) {
    const name = channelFor(channel)
    sequences[name] += 1
    const stamped = { ...frame, seq: sequences[name] }
    const text = JSON.stringify(stamped)
    for (const connection of channels[name].values()) {
      if (connection.socket.readyState === connection.socket.OPEN) {
        try { connection.socket.send(text) } catch { /* one broken subscriber must not starve others */ }
      }
    }
    return stamped
  }

  function receiveMessage(channel, message, peer) {
    const name = channelFor(channel)
    if (message === null || typeof message !== 'object') {
      return { accepted: false, error: { code: 'bad-request', message: 'message must be an object', details: {} } }
    }
    if (message.type === RPC_TAGS.clientResponse) {
      return bridges[name].respond(message, peer)
    }
    return { accepted: false, error: { code: 'bad-request', message: 'only client-response is accepted on downlinks', details: {} } }
  }

  function sendServerRequest(channel, message, peer) {
    const name = channelFor(channel)
    const received = bridges[name].receive({ type: RPC_TAGS.serverRequest, ...message }, peer)
    if (!received.accepted) return { ...received, promise: Promise.resolve(received.error) }
    broadcast(name, { type: RPC_TAGS.serverRequest, rpcId: received.rpcId, method: message.method, payload: message.payload })
    return { accepted: true, rpcId: received.rpcId, request: received.request, promise: received.promise }
  }

  function rejectUpgrade(socket, status, code) {
    const body = JSON.stringify({ ok: false, error: { code, message: 'official downlink unauthorized', details: {} } })
    try {
      socket.write(`HTTP/1.1 ${status} Unauthorized\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
    } catch { /* socket already gone */ }
    try { socket.destroy() } catch { /* ignore */ }
  }

  function handleUpgrade(req, socket, head) {
    if (closed) { try { socket.destroy() } catch { /* ignore */ } return }
    const url = parseRequestUrl(req)
    const pathname = url?.pathname ?? ''
    if (!DOWNLINK_PATHS.includes(pathname)) { try { socket.destroy() } catch { /* ignore */ } return }
    if (requireCookie) {
      const verdict = verifyCookieHeader(req)
      if (!verdict.ok) {
        rejectUpgrade(socket, 401, verdict.code ?? 'UNAUTHORIZED')
        return
      }
    }
    const channel = pathname === OFFICIAL_DOWNLINKS.mux ? 'mux' : 'host'
    const peer = {
      kind: 'official-downlink',
      channel,
      connectionId: ++nextConnectionId,
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const connection = { socket: ws, peer }
      channels[channel].set(peer.connectionId, connection)
      ws.on('message', (data) => {
        let parsed
        try { parsed = JSON.parse(String(data)) } catch {
          try { ws.send(JSON.stringify(errorResult('bad-request', 'invalid JSON message', { channel }))) } catch { /* ignore */ }
          return
        }
        const result = receiveMessage(channel, parsed, peer)
        if (!result.accepted) {
          try {
            ws.send(JSON.stringify({ type: RPC_TAGS.serverResponse, rpcId: result.rpcId ?? '', result: errorResult(result.error?.code ?? 'bad-request', result.error?.message ?? 'rejected', result.error?.details ?? {}) }))
          } catch { /* ignore */ }
        }
      })
      ws.on('close', () => { channels[channel].delete(peer.connectionId) })
      ws.on('error', () => { channels[channel].delete(peer.connectionId) })
    })
  }

  async function close() {
    closed = true
    apiOperators.clear()
    for (const channel of ['mux', 'host']) {
      for (const connection of channels[channel].values()) {
        try { connection.socket.terminate() } catch { /* ignore */ }
      }
      channels[channel].clear()
    }
    await new Promise((resolve) => {
      wss.close(() => resolve())
      // noServer WSS can emit close immediately or stay around; resolve defensively
      setTimeout(resolve, 10).unref?.()
    })
  }

  return {
    handleHttp,
    handleIndexExchange,
    handleConnect,
    renewSession,
    operatorCount: () => apiOperators.size,
    handleUpgrade,
    broadcast,
    sendServerRequest,
    receiveMessage,
    subscriberCount: (channel) => (channel === undefined
      ? channels.mux.size + channels.host.size
      : channels[channelFor(channel)].size),
    methodNames: () => Object.keys(methods).sort(),
    dispatch: (body, peer) => dispatcher(body, peer),
    close,
  }
}

/**
 * Register the official HTTP entry and the two downlink upgrade routes on a
 * Cordis webServer. Routes are removed with the plugin effect; open WebSockets
 * are closed on dispose.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {Parameters<typeof createOfficialHost>[0]} [options] - bridge options.
 * @returns {ReturnType<typeof createOfficialHost>} bridge instance.
 */
export function registerOfficialHost(ctx, options = {}) {
  const host = createOfficialHost(options)
  const registerEffect = (factory) => {
    if (typeof ctx.effect === 'function') ctx.effect(factory)
    else factory()
  }
  registerEffect(() => ctx.webServer.register({
    kind: 'exact',
    path: OFFICIAL_RPC_PATH,
    auth: 'anonymous',
    handler: async (req, res) => {
      const handled = await host.handleHttp(req, res)
      if (!handled && res.headersSent !== true) jsonReply(res, 404, { ok: false, error: { code: 'not-found', message: 'official route', details: {} } })
    },
  }))
  for (const path of DOWNLINK_PATHS) {
    registerEffect(() => ctx.webServer.register({
      kind: 'exact',
      path,
      auth: 'anonymous',
      handler: async (req, res) => {
        const handled = await host.handleHttp(req, res)
        if (!handled && res.headersSent !== true) jsonReply(res, 426, { ok: false, error: { code: 'upgrade-required', message: 'use WebSocket', details: {} } })
      },
    }))
  }
  if (options.serveIndexExchange === true) {
    registerEffect(() => ctx.webServer.register({
      kind: 'exact',
      path: '/',
      auth: 'anonymous',
      handler: (req, res) => {
        if (!host.handleIndexExchange(req, res) && res.headersSent !== true) jsonReply(res, 404, { ok: false, error: { code: 'not-found', message: 'not found', details: {} } })
      },
    }))
  }
  if (options.serveConnect === true) {
    registerEffect(() => ctx.webServer.register({
      kind: 'exact',
      path: '/connect',
      auth: 'anonymous',
      handler: (req, res) => {
        if (!host.handleConnect(req, res) && res.headersSent !== true) jsonReply(res, 404, { ok: false, error: { code: 'not-found', message: 'not found', details: {} } })
      },
    }))
  }
  if (typeof ctx.webServer?.registerUpgrade === 'function') {
    registerEffect(() => ctx.webServer.registerUpgrade({
      path: OFFICIAL_DOWNLINKS.mux,
      auth: 'anonymous',
      handler: (req, socket, head) => host.handleUpgrade(req, socket, head),
    }))
    registerEffect(() => ctx.webServer.registerUpgrade({
      path: OFFICIAL_DOWNLINKS.host,
      auth: 'anonymous',
      handler: (req, socket, head) => host.handleUpgrade(req, socket, head),
    }))
  }
  registerEffect(() => () => { void host.close() })
  return host
}
