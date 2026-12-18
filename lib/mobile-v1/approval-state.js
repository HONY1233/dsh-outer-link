/**
 * Approval and question state (supplement §3.4/§4.2, M3-05).
 *
 * Approvals are keyed by stable `rpcId`, broadcast to devices with the answer
 * role, converge to one `resolved` frame, and produce `approval/expired` when
 * expired or when their session is archived. Questions are a separate frame
 * type and channel and never count in `pendingApprovals`. While
 * `answererState=stub`, answers are refused rather than faked.
 * @module dsh-mobile-v1/approval-state
 */

/** Frame types emitted by the broker. */
export const APPROVAL_FRAME_TYPES = Object.freeze({
  requested: 'approval/requested',
  resolved: 'approval/resolved',
  expired: 'approval/expired',
  questionRequested: 'question/requested',
  questionResolved: 'question/resolved',
})

function isAnswerRole(role) {
  return role === 'answer' || role === 'admin'
}

/** Map a Host approval outcome onto the contract union. */
function contractOutcome(outcome) {
  if (outcome === 'allowed-once' || outcome === 'rejected') return outcome
  return 'expired'
}

/**
 * Create an in-memory approval/question broker.
 * @param {{ now?: () => number, defaultTtlMs?: number, broadcast?: (frame: object, device: object|null) => void }} [options] - broker options.
 * @returns {{
 *   request: (input: { rpcId: string, sessionId: string, kind?: 'approval'|'question', payload?: unknown, ttlMs?: number, archived?: boolean }) => { ok: boolean, frame?: object, entry?: object, expired?: object, code?: string },
 *   answer: (input: { rpcId: string, deviceId: string, role?: string, answer?: unknown, value?: unknown, outcome?: string, answererState?: string }) => { ok: boolean, frames: object[], code?: string },
 *   settle: (rpcId: string, options?: { outcome?: string, value?: unknown, deviceId?: string }) => { ok: boolean, frame?: object|null, code?: string },
 *   expire: (sessionId?: string) => object[],
 *   get: (rpcId: string) => object|undefined,
 *   pending: (sessionId?: string) => object[],
 *   snapshot: () => { pendingApprovals: number, pendingQuestions: number, items: object[], lastSeq: number },
 *   lastSeq: () => number,
 * }} broker.
 */
export function createApprovalBroker(options = {}) {
  const now = options.now ?? Date.now
  const defaultTtlMs = options.defaultTtlMs ?? 10 * 60 * 1000
  const broadcast = typeof options.broadcast === 'function' ? options.broadcast : () => {}
  /** @type {Map<string, object>} */
  const entries = new Map()
  let seq = 0

  function emit(frame) {
    seq += 1
    const stamped = { ...frame, seq }
    broadcast(stamped, null)
    return stamped
  }

  function clearTimer(entry) {
    if (entry.timer !== null) {
      clearTimeout(entry.timer)
      entry.timer = null
    }
  }

  function scheduleExpiry(entry) {
    const delay = Math.max(0, entry.expiresAt - now())
    if (!Number.isFinite(delay) || delay > 2_147_483_647) return
    entry.timer = setTimeout(() => {
      entry.timer = null
      if (entry.state !== 'pending') return
      expireEntry(entry)
    }, delay)
    entry.timer.unref?.()
  }

  function resolvedFrame(entry, outcome) {
    if (entry.kind === 'question') {
      return {
        type: APPROVAL_FRAME_TYPES.questionResolved,
        rpcId: entry.rpcId,
        sessionId: entry.sessionId,
        kind: entry.kind,
      }
    }
    return {
      type: APPROVAL_FRAME_TYPES.resolved,
      rpcId: entry.rpcId,
      sessionId: entry.sessionId,
      kind: entry.kind,
      outcome: contractOutcome(outcome),
    }
  }

  function expireEntry(entry) {
    if (entry.state !== 'pending') return null
    entry.state = 'expired'
    clearTimer(entry)
    const frame = emit({
      type: entry.kind === 'question' ? APPROVAL_FRAME_TYPES.questionResolved : APPROVAL_FRAME_TYPES.expired,
      rpcId: entry.rpcId,
      sessionId: entry.sessionId,
      kind: entry.kind,
    })
    if (entry.kind === 'approval') entry.resolve('cancelled')
    else entry.reject(new Error('interaction expired'))
    return frame
  }

  function settleEntry(entry, { outcome, value, deviceId } = {}) {
    if (entry.state !== 'pending') return null
    entry.state = 'resolved'
    clearTimer(entry)
    if (typeof deviceId === 'string' && deviceId !== '') entry.answeredBy = deviceId
    if (value === undefined) {
      entry.resolve(entry.kind === 'approval' ? 'cancelled' : undefined)
    } else {
      entry.resolve(value)
    }
    return emit(resolvedFrame(entry, outcome ?? (typeof value === 'string' ? value : 'cancelled')))
  }

  function request(input) {
    if (!input || typeof input.rpcId !== 'string' || input.rpcId === '' || typeof input.sessionId !== 'string') {
      return { ok: false, code: 'bad-request' }
    }
    if (entries.has(input.rpcId)) return { ok: false, code: 'duplicate-rpc-id' }
    const kind = input.kind === 'question' ? 'question' : 'approval'
    const createdAt = now()
    const ttlMs = Number.isFinite(input.ttlMs) && input.ttlMs > 0 ? input.ttlMs : defaultTtlMs
    const { promise, resolve, reject } = Promise.withResolvers()
    // The host waterfall owns the rejection; swallow here so an expired
    // question without a waiter cannot crash the process as unhandled.
    promise.catch(() => {})
    const entry = {
      rpcId: input.rpcId,
      sessionId: input.sessionId,
      kind,
      payload: input.payload,
      createdAt,
      expiresAt: createdAt + ttlMs,
      state: 'pending',
      promise,
      resolve,
      reject,
      timer: null,
    }
    entries.set(entry.rpcId, entry)
    const frame = emit({
      type: kind === 'question' ? APPROVAL_FRAME_TYPES.questionRequested : APPROVAL_FRAME_TYPES.requested,
      rpcId: entry.rpcId,
      sessionId: entry.sessionId,
      kind,
      payload: entry.payload,
      ...(kind === 'approval' && input.archived === true ? { archived: true } : {}),
    })
    scheduleExpiry(entry)
    if (input.archived === true) {
      const expired = expireEntry(entry)
      return { ok: true, frame, entry, ...(expired === null ? {} : { expired }) }
    }
    return { ok: true, frame, entry }
  }

  function answer(input) {
    if (!input || typeof input.rpcId !== 'string' || typeof input.deviceId !== 'string' || input.deviceId === '') {
      return { ok: false, frames: [], code: 'bad-request' }
    }
    const entry = entries.get(input.rpcId)
    if (!entry || entry.state !== 'pending') return { ok: false, frames: [], code: 'not-pending' }
    if (now() >= entry.expiresAt) {
      const frame = expireEntry(entry)
      return { ok: false, frames: frame === null ? [] : [frame], code: 'expired' }
    }
    if (!isAnswerRole(input.role)) return { ok: false, frames: [], code: 'SCOPE_DENIED' }
    if (input.answererState !== 'available') return { ok: false, frames: [], code: 'answerer-unavailable' }
    const value = input.value !== undefined ? input.value : input.answer
    const frame = settleEntry(entry, {
      outcome: input.outcome ?? (typeof input.answer === 'string' ? input.answer : undefined),
      value,
      deviceId: input.deviceId,
    })
    if (frame === null) return { ok: false, frames: [], code: 'not-pending' }
    return { ok: true, frames: [frame] }
  }

  function settle(rpcId, settleOptions = {}) {
    if (typeof rpcId !== 'string' || rpcId === '') return { ok: false, frame: null, code: 'bad-request' }
    const entry = entries.get(rpcId)
    if (!entry || entry.state !== 'pending') return { ok: false, frame: null, code: 'not-pending' }
    const frame = settleEntry(entry, settleOptions)
    return { ok: true, frame }
  }

  function expire(sessionId) {
    const frames = []
    const current = now()
    for (const [, entry] of entries) {
      if (entry.state !== 'pending') continue
      if (sessionId !== undefined && entry.sessionId !== sessionId) continue
      if (current >= entry.expiresAt || sessionId !== undefined) {
        const frame = expireEntry(entry)
        if (frame !== null) frames.push(frame)
      }
    }
    return frames
  }

  function pendingItems(sessionId) {
    return [...entries.values()].filter((entry) => entry.state === 'pending' && (sessionId === undefined || entry.sessionId === sessionId))
  }

  return {
    request,
    answer,
    settle,
    expire,
    get: (rpcId) => entries.get(rpcId),
    pending: pendingItems,
    snapshot() {
      const items = pendingItems()
      return {
        pendingApprovals: items.filter((item) => item.kind === 'approval').length,
        pendingQuestions: items.filter((item) => item.kind === 'question').length,
        items: items.map((item) => ({ rpcId: item.rpcId, sessionId: item.sessionId, kind: item.kind, expiresAt: item.expiresAt })),
        lastSeq: seq,
      }
    },
    lastSeq: () => seq,
  }
}

/**
 * Session-level queue separated from the approval pending table.
 * A generation switch preserves queues by sessionId; storage rotation never
 * promotes queued items into pending approvals.
 * @returns {{
 *   enqueue: (sessionId: string, item: object) => { ok: boolean, item?: object, code?: string },
 *   list: (sessionId: string) => object[],
 *   dequeue: (sessionId: string) => object | null,
 *   rolloverGeneration: (generation: number) => { generation: number, preserved: number },
 *   generation: () => number,
 *   clearSession: (sessionId: string) => number,
 * }} queue.
 */
export function createSessionQueue() {
  let generation = 0
  /** @type {Map<string, object[]>} */
  const queues = new Map()
  let itemSeq = 0
  return {
    enqueue(sessionId, item) {
      if (typeof sessionId !== 'string' || sessionId === '') return { ok: false, code: 'bad-request' }
      if (item === null || typeof item !== 'object' || Array.isArray(item)) return { ok: false, code: 'bad-request' }
      const queued = { ...item, itemId: item.itemId ?? `q${++itemSeq}`, sessionId, generation }
      const list = queues.get(sessionId) ?? []
      list.push(queued)
      queues.set(sessionId, list)
      return { ok: true, item: { ...queued } }
    },
    list(sessionId) {
      return (queues.get(sessionId) ?? []).map((item) => ({ ...item }))
    },
    dequeue(sessionId) {
      const list = queues.get(sessionId)
      if (!list || list.length === 0) return null
      const item = list.shift()
      if (list.length === 0) queues.delete(sessionId)
      return { ...item }
    },
    rolloverGeneration(next) {
      if (!Number.isSafeInteger(next) || next <= 0) throw new Error('dsh-mobile-v1: generation must be positive')
      generation = next
      let preserved = 0
      for (const list of queues.values()) preserved += list.length
      return { generation, preserved }
    },
    generation: () => generation,
    clearSession(sessionId) {
      const count = (queues.get(sessionId) ?? []).length
      queues.delete(sessionId)
      return count
    },
  }
}
