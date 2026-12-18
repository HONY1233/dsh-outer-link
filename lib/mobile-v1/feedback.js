/**
 * Message and session feedback endpoints (supplement §7.3, M5-03).
 *
 * Message feedback reads and mutates the Host `messageFeedback` Remote
 * (`list`/`put`/`delete`) with compare-and-set versions and never enters model
 * history. Session feedback appends one log-only `feedback/record` event via
 * the Host `sessionFeedback.record` Remote. Both are optional Host services:
 * a profile without the gateway or service answers 503 `feedback-unavailable`
 * instead of inventing local state.
 * @module dsh-mobile-v1/feedback
 */
import request from './vendor/e2ee-request.cjs'

import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

const MAX_FEEDBACK_BODY = 64 * 1024
const MAX_FEEDBACK_ID = 200
const MAX_FEEDBACK_NOTE = 16 * 1024
const MAX_FEEDBACK_VERSION = 200
const READ_TIMEOUT_MS = 15_000
const RATINGS = new Set(['positive', 'negative'])
const FEEDBACK_CATEGORIES = new Set([
  'task-result',
  'instruction-following',
  'product-interaction',
  'service-stability',
  'resource-cost',
  'security-privacy-permission',
  'other',
])
const GATEWAY_MISSING_CODES = new Set([
  'invocation-unavailable',
  'service-unavailable',
  'method-unavailable',
  'definition-unavailable',
  'ambiguous-endpoint',
])
const { readRawBody } = request

function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

function requiredId(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text === '' || text.length > MAX_FEEDBACK_ID) return ''
  return text
}

function optionalText(value, max) {
  if (typeof value !== 'string') return undefined
  if (value.length > max) return null
  return value
}

function gatewayOf(ctx) {
  const gateway = serviceOf(ctx, 'typertGateway')
  return gateway !== null && typeof gateway.invoke === 'function' ? gateway : null
}

function peerOf(ctx) {
  try {
    return serviceOf(ctx, 'connection')?.browserPeer ?? null
  } catch {
    return null
  }
}

async function invokeGateway(ctx, namespace, method, requestPayload) {
  const gateway = gatewayOf(ctx)
  if (gateway === null) {
    const error = new Error('宿主没有提供反馈服务')
    error.code = 'feedback-unavailable'
    throw error
  }
  const peer = peerOf(ctx)
  return gateway.invoke({
    namespace,
    method,
    args: { request: requestPayload },
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    ...(peer === null ? {} : { peer }),
  })
}

/** Normalize one Host message-feedback item, dropping malformed rows. */
export function normalizeMessageFeedbackItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const messageId = requiredId(item.messageId)
  if (!messageId) return null
  if (!RATINGS.has(item.rating)) return null
  const version = typeof item.version === 'string' ? item.version.trim() : ''
  if (version === '' || version.length > MAX_FEEDBACK_VERSION) return null
  const createdAt = Number.isSafeInteger(item.createdAt) && item.createdAt >= 0 ? item.createdAt : 0
  const updatedAt = Number.isSafeInteger(item.updatedAt) && item.updatedAt >= 0 ? item.updatedAt : createdAt
  const note = typeof item.note === 'string' && item.note.length <= MAX_FEEDBACK_NOTE ? item.note : undefined
  return {
    messageId,
    rating: item.rating,
    ...(note === undefined ? {} : { note }),
    version,
    createdAt,
    updatedAt,
  }
}

/** Normalize a message-feedback list value (`{ items }`) into display items. */
export function normalizeMessageFeedbackList(value) {
  const rows = Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : []
  const seen = new Set()
  const items = []
  for (const row of rows) {
    const item = normalizeMessageFeedbackItem(row)
    if (item === null || seen.has(item.messageId)) continue
    seen.add(item.messageId)
    items.push(item)
    if (items.length >= 500) break
  }
  return items
}

/** Whether a gateway error means the Host does not compose this service. */
export function isUnavailableError(error) {
  if (!error || typeof error !== 'object') return false
  if (error.code === 'feedback-unavailable' || error.code === 'host-unavailable') return true
  const code = typeof error.code === 'string' ? error.code.replace(/^gateway\//, '') : ''
  return GATEWAY_MISSING_CODES.has(code)
}

function messageForBusinessError(code) {
  switch (code) {
    case 'session-not-found': return '会话不存在'
    case 'target-not-found': return '这条消息不支持反馈'
    case 'version-conflict': return '反馈刚被更新，请刷新后重试'
    case 'note-blank': return '备注不能只有空白'
    case 'note-too-large': return '备注太长'
    default: return '反馈操作失败'
  }
}

function businessStatus(code) {
  if (code === 'session-not-found') return { status: 404, code: 'feedback-session-not-found' }
  if (code === 'target-not-found') return { status: 404, code: 'feedback-target-not-found' }
  if (code === 'version-conflict') return { status: 409, code: 'feedback-version-conflict' }
  if (code === 'note-blank') return { status: 400, code: 'feedback-note-blank' }
  if (code === 'note-too-large') return { status: 400, code: 'feedback-note-too-large' }
  return { status: 502, code: 'feedback-failed' }
}

function sendBusinessFailure(res, error) {
  const code = error && typeof error.code === 'string' ? error.code : ''
  const mapped = businessStatus(code)
  sendError(res, mapped.status, mapped.code, typeof error?.message === 'string' && error.message
    ? error.message.slice(0, 200)
    : messageForBusinessError(code))
}

function sendGatewayFailure(res, error) {
  if (isUnavailableError(error)) {
    sendError(res, 503, 'feedback-unavailable', '宿主没有提供反馈服务')
    return
  }
  const text = error && typeof error.message === 'string' && error.message
    ? error.message.slice(0, 200)
    : '宿主反馈调用失败'
  sendError(res, 502, 'feedback-failed', text)
}

/** Parse and validate a message-feedback put body. */
export function parseMessageFeedbackPut(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: '请求体必须是 JSON 对象' }
  }
  const sessionId = requiredId(body.sessionId)
  if (!sessionId) return { ok: false, message: `sessionId 必须是 1–${MAX_FEEDBACK_ID} 字符` }
  const messageId = requiredId(body.messageId)
  if (!messageId) return { ok: false, message: `messageId 必须是 1–${MAX_FEEDBACK_ID} 字符` }
  if (!RATINGS.has(body.rating)) return { ok: false, message: 'rating 必须是 positive 或 negative' }
  if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') {
    return { ok: false, message: 'note 必须是字符串' }
  }
  const note = optionalText(body.note ?? undefined, MAX_FEEDBACK_NOTE)
  if (note === null) return { ok: false, message: `note 上限 ${MAX_FEEDBACK_NOTE} 字符` }
  if (body.ifVersion !== null && body.ifVersion !== undefined) {
    if (typeof body.ifVersion !== 'string' || body.ifVersion.trim() === '' || body.ifVersion.length > MAX_FEEDBACK_VERSION) {
      return { ok: false, message: 'ifVersion 必须是现有版本字符串或 null' }
    }
  }
  const ifVersion = typeof body.ifVersion === 'string' ? body.ifVersion.trim() : null
  return {
    ok: true,
    request: {
      sessionId,
      messageId,
      rating: body.rating,
      ...(note === undefined ? {} : { note }),
      ifVersion,
    },
  }
}

/** Parse and validate a message-feedback delete body. */
export function parseMessageFeedbackDelete(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: '请求体必须是 JSON 对象' }
  }
  const sessionId = requiredId(body.sessionId)
  if (!sessionId) return { ok: false, message: `sessionId 必须是 1–${MAX_FEEDBACK_ID} 字符` }
  const messageId = requiredId(body.messageId)
  if (!messageId) return { ok: false, message: `messageId 必须是 1–${MAX_FEEDBACK_ID} 字符` }
  if (typeof body.ifVersion !== 'string' || body.ifVersion.trim() === '' || body.ifVersion.length > MAX_FEEDBACK_VERSION) {
    return { ok: false, message: 'ifVersion 必须是现有版本字符串' }
  }
  return {
    ok: true,
    request: { sessionId, messageId, ifVersion: body.ifVersion.trim() },
  }
}

/** Parse and validate one session-level feedback body. */
export function parseSessionFeedback(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: '请求体必须是 JSON 对象' }
  }
  const sessionId = requiredId(body.sessionId)
  if (!sessionId) return { ok: false, message: `sessionId 必须是 1–${MAX_FEEDBACK_ID} 字符` }
  if (body.text !== undefined && body.text !== null && typeof body.text !== 'string') {
    return { ok: false, message: 'text 必须是字符串' }
  }
  const text = optionalText(body.text ?? undefined, MAX_FEEDBACK_NOTE)
  if (text === null) return { ok: false, message: `text 上限 ${MAX_FEEDBACK_NOTE} 字符` }
  if (body.category !== undefined && !FEEDBACK_CATEGORIES.has(body.category)) {
    return { ok: false, message: 'category 不在支持的反馈分类内' }
  }
  return {
    ok: true,
    request: {
      sessionId,
      ...(text === undefined ? {} : { text }),
      ...(body.category === undefined ? {} : { category: body.category }),
    },
  }
}

/**
 * Register the feedback routes on the guarded v1 context.
 * @param {import('@deepseek-ai/cordis').Context} ctx - guarded context.
 * @param {{ basePath: string }} config - normalized config.
 * @returns {void}
 */
export function registerFeedbackRoutes(ctx, config) {
  const base = config.basePath

  const withAuth = async (req, res, write = false) => {
    let raw
    if (write) {
      if (req.method !== 'POST') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
        return null
      }
      try {
        raw = await readRawBody(req, MAX_FEEDBACK_BODY)
      } catch {
        sendError(res, 413, 'invalid-argument', '请求体过大')
        return null
      }
    } else if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
      return null
    }
    const auth = authenticate(req, raw)
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return null
    }
    const scope = write ? 'admin' : 'viewer'
    if (!scopeAllows(auth.device, scope)) {
      sendError(res, 403, 'scope-denied', write ? '需要管理员设备才能提交反馈' : '这台设备不能读取消息反馈')
      return null
    }
    return auth
  }

  const register = (path, handler, write = false) => {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: `${base}${path}`,
      auth: 'anonymous',
      handler: async (req, res) => {
        const auth = await withAuth(req, res, write)
        if (auth === null) return
        await handler(req, res, auth)
      },
    }))
  }

  register('/feedback/messages', async (req, res, auth) => {
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const sessionId = requiredId(url.searchParams.get('sessionId'))
    if (!sessionId) {
      sendError(res, 400, 'invalid-argument', `sessionId 必须是 1–${MAX_FEEDBACK_ID} 字符`)
      return
    }
    let result
    try {
      result = await invokeGateway(ctx, 'messageFeedback', 'list', { sessionId })
    } catch (error) {
      sendGatewayFailure(res, error)
      return
    }
    if (result && typeof result === 'object' && result.ok === false) {
      sendBusinessFailure(res, result.error)
      return
    }
    const value = result && typeof result === 'object' && result.ok === true ? result.value : result
    reply(req, res, auth, {
      ok: true,
      sessionId,
      items: normalizeMessageFeedbackList(value),
    }, sendJson)
  })

  register('/feedback/messages/put', async (req, res, auth) => {
    const parsed = parseMessageFeedbackPut(auth.body)
    if (!parsed.ok) {
      sendError(res, 400, 'invalid-argument', parsed.message)
      return
    }
    let result
    try {
      result = await invokeGateway(ctx, 'messageFeedback', 'put', parsed.request)
    } catch (error) {
      sendGatewayFailure(res, error)
      return
    }
    if (result && typeof result === 'object' && result.ok === false) {
      sendBusinessFailure(res, result.error)
      return
    }
    const value = result && typeof result === 'object' && result.ok === true ? result.value : result
    const item = normalizeMessageFeedbackItem(value)
    if (item === null) {
      sendError(res, 502, 'feedback-failed', '宿主返回的反馈形状不对')
      return
    }
    reply(req, res, auth, { ok: true, item }, sendJson)
  }, true)

  register('/feedback/messages/delete', async (req, res, auth) => {
    const parsed = parseMessageFeedbackDelete(auth.body)
    if (!parsed.ok) {
      sendError(res, 400, 'invalid-argument', parsed.message)
      return
    }
    let result
    try {
      result = await invokeGateway(ctx, 'messageFeedback', 'delete', parsed.request)
    } catch (error) {
      sendGatewayFailure(res, error)
      return
    }
    if (result && typeof result === 'object' && result.ok === false) {
      sendBusinessFailure(res, result.error)
      return
    }
    reply(req, res, auth, {
      ok: true,
      sessionId: parsed.request.sessionId,
      messageId: parsed.request.messageId,
      absent: true,
    }, sendJson)
  }, true)

  register('/feedback/session', async (req, res, auth) => {
    const parsed = parseSessionFeedback(auth.body)
    if (!parsed.ok) {
      sendError(res, 400, 'invalid-argument', parsed.message)
      return
    }
    let result
    try {
      result = await invokeGateway(ctx, 'sessionFeedback', 'record', parsed.request)
    } catch (error) {
      sendGatewayFailure(res, error)
      return
    }
    if (result && typeof result === 'object' && result.ok === false) {
      sendBusinessFailure(res, result.error)
      return
    }
    reply(req, res, auth, {
      ok: true,
      sessionId: parsed.request.sessionId,
      recorded: true,
    }, sendJson)
  }, true)
}
