/**
 * Live interaction cards: approvals and user questions.
 *
 * Both are Cordis waterfalls, not durable state: the Host holds one promise
 * while the turn is blocked. The gateway joins the waterfall only when a phone
 * is actually streaming the session, and it still lets the downstream answerers
 * (the desktop bridge) receive the same request. Whichever surface answers
 * first wins; the other card is closed by the `resolved` or `expired` frame.
 *
 * Pending state lives in the single approval broker (`approval-state.js`):
 * unique by `rpcId`, TTL-expiring, and archived-session expiry. Requested /
 * resolved / expired frames are live-only: their `seq` is the stream's current
 * watermark, like `assistant/chunk`, and a reconnecting client rebuilds the
 * pending set from the baseline's `pendingInteractions`.
 * @module dsh-mobile-gateway/interactions
 */
import { randomUUID } from 'node:crypto'

import { APPROVAL_FRAME_TYPES, createApprovalBroker } from './approval-state.js'
import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'
import request from './vendor/e2ee-request.cjs'

const { readRawBody } = request

/** Sealed answer body bound; an answer batch is far below this. */
const MAX_ANSWER_BODY = 64 * 1024
/** Approval outcomes a phone may submit. */
const APPROVAL_OUTCOMES = Object.freeze(['allowed-once', 'rejected'])

/** sessionId → open-stream count. */
const watchers = new Map()
/** sessionId → Set<(frame) => void>. */
const listeners = new Map()

/**
 * Broadcast one frame to a session's streams.
 * @param {string} sessionId - target session.
 * @param {{ type: string, time: number, data: object }} frame - logical frame without `seq`.
 * @returns {void}
 */
function broadcastSession(sessionId, frame) {
  const set = listeners.get(sessionId)
  if (set === undefined) return
  for (const listener of set) {
    try {
      listener(frame)
    } catch {
      // One broken stream must not starve the others.
    }
  }
}

/**
 * Translate a broker frame into the wire contract shape and fan it out.
 * @param {object} frame - broker frame with `type`, `rpcId`, `sessionId`, `kind`.
 * @returns {void}
 */
function publishBrokerFrame(frame) {
  if (frame.type === APPROVAL_FRAME_TYPES.requested) {
    broadcastSession(frame.sessionId, {
      type: APPROVAL_FRAME_TYPES.requested,
      time: Date.now(),
      data: {
        kind: 'approval',
        rpcId: frame.rpcId,
        sessionId: frame.sessionId,
        approvalId: frame.rpcId,
        ...(frame.payload ?? {}),
      },
    })
    return
  }
  if (frame.type === APPROVAL_FRAME_TYPES.questionRequested) {
    broadcastSession(frame.sessionId, {
      type: APPROVAL_FRAME_TYPES.questionRequested,
      time: Date.now(),
      data: {
        kind: 'question',
        rpcId: frame.rpcId,
        sessionId: frame.sessionId,
        questions: Array.isArray(frame.payload?.questions) ? frame.payload.questions : [],
      },
    })
    return
  }
  if (frame.type === APPROVAL_FRAME_TYPES.resolved) {
    broadcastSession(frame.sessionId, {
      type: APPROVAL_FRAME_TYPES.resolved,
      time: Date.now(),
      data: { approvalId: frame.rpcId, outcome: frame.outcome ?? 'expired' },
    })
    return
  }
  if (frame.type === APPROVAL_FRAME_TYPES.expired) {
    broadcastSession(frame.sessionId, {
      type: APPROVAL_FRAME_TYPES.expired,
      time: Date.now(),
      data: { approvalId: frame.rpcId, rpcId: frame.rpcId, sessionId: frame.sessionId },
    })
    return
  }
  if (frame.type === APPROVAL_FRAME_TYPES.questionResolved) {
    broadcastSession(frame.sessionId, {
      type: APPROVAL_FRAME_TYPES.questionResolved,
      time: Date.now(),
      data: { rpcId: frame.rpcId },
    })
  }
}

/** Host-side unique pending table for approvals and questions. */
const interactions = createApprovalBroker({ broadcast: publishBrokerFrame })

/**
 * Subscribe one stream to a session's interaction frames.
 * @param {string} sessionId - watched session.
 * @param {(frame: { type: string, time: number, data: object }) => void} listener - frame sink.
 * @returns {() => void} unsubscribe.
 */
export function subscribe(sessionId, listener) {
  watchers.set(sessionId, (watchers.get(sessionId) ?? 0) + 1)
  const set = listeners.get(sessionId) ?? new Set()
  set.add(listener)
  listeners.set(sessionId, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(sessionId)
    const count = (watchers.get(sessionId) ?? 1) - 1
    if (count <= 0) watchers.delete(sessionId)
    else watchers.set(sessionId, count)
  }
}

/**
 * Project the live interactions of one session for a baseline frame.
 * @param {string} sessionId - target session.
 * @returns {object[]} contract `pendingInteractions` rows.
 */
export function pendingInteractions(sessionId) {
  return interactions.pending(sessionId).map(publicRow)
}

/**
 * Cross-session pending approval total for a stream baseline.
 * Questions are a separate channel and never count here.
 * @returns {number} pending approval cards across every session.
 */
export function pendingApprovalCount() {
  return interactions.snapshot().pendingApprovals
}

/**
 * Expire every pending interaction of one session (archive) or due by TTL.
 * @param {string} [sessionId] - session being archived; omitted expires only past-due entries.
 * @returns {object[]} expiry/resolution frames emitted by the broker.
 */
export function expireInteractions(sessionId) {
  return interactions.expire(sessionId)
}

/**
 * The contract shape of one pending interaction.
 * @param {object} entry - live entry.
 * @returns {object} contract row.
 */
function publicRow(entry) {
  if (entry.kind === 'approval') {
    return {
      kind: 'approval',
      rpcId: entry.rpcId,
      sessionId: entry.sessionId,
      approvalId: entry.rpcId,
      ...(entry.payload ?? {}),
    }
  }
  return {
    kind: 'question',
    rpcId: entry.rpcId,
    sessionId: entry.sessionId,
    questions: entry.payload?.questions ?? [],
  }
}

/**
 * Race the phone's answer against the downstream waterfall and the request's
 * cancellation signal.
 * @param {object} entry - live broker entry with `promise`.
 * @param {Promise<unknown>} downstream - delegated answerer chain.
 * @param {AbortSignal|undefined} signal - request lifetime.
 * @param {'approval'|'question'} kind - determines abort semantics.
 * @returns {Promise<unknown>} first settlement.
 */
function race(entry, downstream, signal, kind) {
  return new Promise((resolve, reject) => {
    let done = false
    const onAbort = () => {
      if (kind === 'approval') finish(resolve, 'cancelled')
      else finish(reject, signal?.reason ?? new Error('interaction aborted'))
    }
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    const finish = (fn, value) => {
      if (done) return
      done = true
      cleanup()
      fn(value)
    }
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    entry.promise.then(
      (value) => finish(resolve, value),
      (error) => finish(reject, error),
    )
    downstream.then(
      (value) => finish(resolve, value),
      (error) => finish(reject, error),
    )
  })
}

/**
 * Serve one approval request.
 * @param {{ agent?: { session?: { id?: string } }, toolName?: string, reason?: string, callId?: string, signal?: AbortSignal }} request - Host event.
 * @param {() => Promise<unknown>} next - downstream answerers.
 * @returns {Promise<unknown>} Host approval outcome.
 */
async function answerApproval(requestEvent, next) {
  const sessionId = requestEvent?.agent?.session?.id
  if (typeof sessionId !== 'string' || (watchers.get(sessionId) ?? 0) === 0) return next()
  const result = interactions.request({
    rpcId: `apr_${randomUUID()}`,
    sessionId,
    kind: 'approval',
    payload: {
      ...(typeof requestEvent.toolName === 'string' ? { toolName: requestEvent.toolName } : {}),
      ...(typeof requestEvent.reason === 'string' ? { reason: requestEvent.reason } : {}),
      ...(typeof requestEvent.callId === 'string' ? { callId: requestEvent.callId } : {}),
    },
  })
  if (!result.ok) return next()
  const entry = result.entry
  const downstream = Promise.resolve().then(() => next())
  try {
    const outcome = await race(entry, downstream, requestEvent.signal, 'approval')
    const normalized = typeof outcome === 'string' ? outcome : 'cancelled'
    interactions.settle(entry.rpcId, { outcome: normalized, value: outcome })
    return outcome
  } catch (error) {
    interactions.settle(entry.rpcId, { outcome: 'cancelled', value: 'cancelled' })
    throw error
  }
}

/**
 * Serve one user-question request.
 * @param {{ agent?: { session?: { id?: string } }, questions?: object[], wait?: { callId?: string }, signal?: AbortSignal }} request - Host event.
 * @param {() => Promise<unknown>} next - downstream answerers.
 * @returns {Promise<unknown>} Host answer batch.
 */
async function answerQuestion(requestEvent, next) {
  const sessionId = requestEvent?.agent?.session?.id
  if (typeof sessionId !== 'string' || (watchers.get(sessionId) ?? 0) === 0) return next()
  if (!Array.isArray(requestEvent.questions) || requestEvent.questions.length === 0) return next()
  const callId = requestEvent.wait?.callId
  const rpcId = typeof callId === 'string' && callId !== '' ? callId : `q_${randomUUID()}`
  const result = interactions.request({
    rpcId,
    sessionId,
    kind: 'question',
    payload: { questions: requestEvent.questions.map(projectQuestion) },
  })
  // Duplicate rpcId never overwrites the live pending table; hand the second
  // waterfall request to the downstream answerers instead.
  if (!result.ok) return next()
  const entry = result.entry
  const downstream = Promise.resolve().then(() => next())
  try {
    const value = await race(entry, downstream, requestEvent.signal, 'question')
    interactions.settle(entry.rpcId, { value })
    return value
  } catch (error) {
    interactions.settle(entry.rpcId, { value: undefined })
    throw error
  }
}

/**
 * Project one Host question into the contract shape.
 * @param {object} question - Host `AskUserQuestionItem`.
 * @returns {object} contract `QuestionPrompt`.
 */
function projectQuestion(question) {
  return {
    id: String(question.id),
    question: String(question.question),
    ...(typeof question.header === 'string' ? { header: question.header } : {}),
    ...(typeof question.detail === 'string' ? { detail: question.detail } : {}),
    ...(Array.isArray(question.options) ? {
      options: question.options.map((option) => ({
        label: String(option.label),
        ...(typeof option.description === 'string' ? { description: option.description } : {}),
      })),
    } : {}),
    ...(question.multiSelect === true ? { multiSelect: true } : {}),
    ...(question.intent?.kind === undefined ? {} : { intentKind: String(question.intent.kind) }),
    ...(typeof question.intent?.approve === 'string' ? { approveLabel: question.intent.approve } : {}),
  }
}

/**
 * Install the waterfall answerers.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @returns {void}
 */
export function installInteractionAnswerers(ctx) {
  // Prepend so the mobile card is never starved by the desktop bridge; calling
  // `next()` immediately still hands the same request to the downstream.
  ctx.on('approval/request', (requestEvent, next) => answerApproval(requestEvent, next), { prepend: true })
  ctx.on('user-questions/request', (requestEvent, next) => answerQuestion(requestEvent, next), { prepend: true })
}

/**
 * Parse an approval answer body.
 * @param {unknown} body - decrypted body.
 * @returns {{ ok: true, sessionId: string, outcome: 'allowed-once'|'rejected' } | { ok: false, message: string }} parsed answer.
 */
function parseApproval(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: '请求体必须是 JSON 对象' }
  }
  if (typeof body.sessionId !== 'string' || body.sessionId === '') {
    return { ok: false, message: 'sessionId 必须是非空字符串' }
  }
  if (!APPROVAL_OUTCOMES.includes(body.outcome)) {
    return { ok: false, message: 'outcome 必须是 allowed-once / rejected' }
  }
  return { ok: true, sessionId: body.sessionId, outcome: body.outcome }
}

/**
 * Parse a question answer body and validate it against the asked questions.
 * @param {unknown} body - decrypted body.
 * @param {object} entry - pending question entry.
 * @returns {{ ok: true, sessionId: string, answer: { answers: object[] } } | { ok: false, message: string }} parsed answer.
 */
function parseQuestion(body, entry) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: '请求体必须是 JSON 对象' }
  }
  if (typeof body.sessionId !== 'string' || body.sessionId === '') {
    return { ok: false, message: 'sessionId 必须是非空字符串' }
  }
  const items = body.answer?.answers
  if (!Array.isArray(items)) return { ok: false, message: 'answer.answers 必须是数组' }
  const expected = new Set((entry.payload?.questions ?? []).map((question) => question.id))
  const seen = new Set()
  const answers = []
  for (const item of items) {
    if (item === null || typeof item !== 'object' || typeof item.id !== 'string') {
      return { ok: false, message: '每个回答必须带 id' }
    }
    if (!expected.has(item.id) || seen.has(item.id)) {
      return { ok: false, message: `回答的 id 必须是问题里各自出现一次的 id：${item.id}` }
    }
    if (!Array.isArray(item.selected) || item.selected.some((label) => typeof label !== 'string')) {
      return { ok: false, message: 'selected 必须是字符串数组' }
    }
    if (item.custom !== undefined && typeof item.custom !== 'string') {
      return { ok: false, message: 'custom 必须是字符串' }
    }
    seen.add(item.id)
    answers.push({
      id: item.id,
      selected: [...item.selected],
      ...(item.custom === undefined ? {} : { custom: item.custom }),
    })
  }
  if (seen.size !== expected.size) {
    return { ok: false, message: '每个问题都必须恰好回答一次' }
  }
  return { ok: true, sessionId: body.sessionId, answer: { answers } }
}

/**
 * Register the approval and question answer routes.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./index.js').normalizeConfig>} config - normalized config.
 * @param {{ answererState?: 'stub'|'available' }} [options] - runtime answerer gate; defaults to stub (read-only).
 * @returns {void}
 */
export function registerInteractionRoutes(ctx, config, options = {}) {
  const base = config.basePath
  const answererState = options.answererState === 'available' ? 'available' : 'stub'

  for (const mount of [{ prefix: 'approvals', kind: 'approval' }, { prefix: 'questions', kind: 'question' }]) {
    const route = async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://gateway.invalid')
      const suffix = url.pathname.slice(`${base}/${mount.prefix}`.length)

      let raw
      if (req.method === 'POST') {
        try {
          raw = await readRawBody(req, MAX_ANSWER_BODY)
        } catch {
          sendError(res, 413, 'invalid-argument', '请求体过大')
          return
        }
      }
      const auth = authenticate(req, raw)
      if (!auth.ok) {
        sendError(res, auth.status, auth.code, auth.message)
        return
      }
      if (req.method !== 'POST') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
        return
      }
      if (!scopeAllows(auth.device, 'operator')) {
        sendError(res, 403, 'scope-denied', '这台设备只能查看，不能作答')
        return
      }

      const match = /^\/([A-Za-z0-9_.:-]{1,128})$/.exec(suffix)
      if (!match) {
        sendError(res, 404, 'not-found', '交互不存在')
        return
      }
      if (answererState !== 'available') {
        sendError(res, 409, 'not-pending', '当前宿主只读，交互应答未受理', { retryable: false })
        return
      }
      const rpcId = match[1]
      const entry = interactions.get(rpcId)
      if (entry === undefined || entry.kind !== mount.kind || entry.state !== 'pending') {
        sendError(res, 409, 'not-pending', '这张卡已经不在等待作答', { retryable: false })
        return
      }

      const parsed = mount.kind === 'approval' ? parseApproval(auth.body) : parseQuestion(auth.body, entry)
      if (!parsed.ok) {
        sendError(res, 400, 'invalid-argument', parsed.message)
        return
      }
      if (parsed.sessionId !== entry.sessionId) {
        sendError(res, 409, 'not-pending', '这张卡不属于该会话', { retryable: false })
        return
      }

      const deviceId = typeof auth.device?.deviceId === 'string' ? auth.device.deviceId : 'device'
      const answered = mount.kind === 'approval'
        ? interactions.answer({
          rpcId,
          deviceId,
          role: 'answer',
          answererState,
          outcome: parsed.outcome,
          value: parsed.outcome,
        })
        : interactions.answer({
          rpcId,
          deviceId,
          role: 'answer',
          answererState,
          answer: parsed.answer,
          value: parsed.answer,
        })
      if (!answered.ok) {
        const message = answered.code === 'answerer-unavailable'
          ? '当前宿主只读，交互应答未受理'
          : '这张卡已经不在等待作答'
        sendError(res, 409, 'not-pending', message, { retryable: false })
        return
      }
      reply(req, res, auth, { ok: true }, sendJson)
    }

    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix',
      path: `${base}/${mount.prefix}`,
      auth: 'anonymous',
      handler: async (req, res) => {
        try {
          await route(req, res)
        } catch (error) {
          if (res.headersSent !== true) {
            sendError(res, 503, 'host-error', error instanceof Error ? error.message : '交互请求失败', { retryable: true })
          } else {
            res.end()
          }
        }
      },
    }))
  }
}
