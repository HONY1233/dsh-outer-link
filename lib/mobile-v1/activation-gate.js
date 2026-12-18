/**
 * Activation-window write gate (supplement §3.4 / §8.4).
 *
 * During a generation switch, approvals are not blocked, chunked uploads keep
 * their idempotent continuation, and management/admin writes get a retryable
 * `ACTIVATING` 503 that must reuse the same `requestId`. Mode/scope conflicts
 * return 409. Successful writes are replayed once by `requestId`.
 * @module dsh-mobile-v1/activation-gate
 */

/** Allowed write classes. */
export const WRITE_KINDS = Object.freeze(['approval', 'chunk', 'management', 'admin'])

/** Conflict classification. */
export const CONFLICT_RESULT = Object.freeze({
  status: 409,
  code: '409',
  conflict: 'mode-or-scope',
  retryable: true,
})

/**
 * Create an activation gate for one host process.
 * @returns {{
 *   begin: () => symbol,
 *   commit: (token: symbol) => boolean,
 *   rollback: (token: symbol) => boolean,
 *   state: () => 'active'|'activating',
 *   checkWrite: (input: { kind: string, requestId?: string }) => { ok: true } | { ok: false, status: number, code: string, retryable: boolean, reuseRequestId?: boolean },
 *   executeWrite: <T>(input: { kind: string, requestId: string, run: () => T|Promise<T> }) => Promise<{ ok: true, value: T, replayed: boolean } | { ok: false, status: number, code: string, retryable: boolean, reuseRequestId?: boolean }>,
 *   hasResult: (requestId: string) => boolean,
 *   pendingCount: () => number,
 * }} gate API.
 */
export function createActivationGate() {
  let activating = false
  let token = null
  const completed = new Map()
  const inFlight = new Map()

  function begin() {
    activating = true
    token = Symbol('activation')
    return token
  }

  function commit(candidate) {
    if (!activating || candidate !== token) return false
    activating = false
    token = null
    return true
  }

  function rollback(candidate) {
    if (!activating || candidate !== token) return false
    activating = false
    token = null
    return true
  }

  function checkWrite(input) {
    const kind = input?.kind
    if (!WRITE_KINDS.includes(kind)) {
      return { ok: false, status: 400, code: 'bad-request', retryable: false }
    }
    if (activating && (kind === 'management' || kind === 'admin')) {
      return { ok: false, status: 503, code: 'ACTIVATING', retryable: true, reuseRequestId: true }
    }
    if (typeof input?.requestId !== 'string' || input.requestId === '') {
      return { ok: false, status: 400, code: 'bad-request', retryable: false }
    }
    return { ok: true }
  }

  async function executeWrite(input) {
    const allowed = checkWrite(input)
    if (!allowed.ok) return allowed
    const { requestId } = input
    if (completed.has(requestId)) {
      return { ok: true, value: completed.get(requestId), replayed: true }
    }
    if (inFlight.has(requestId)) return inFlight.get(requestId)
    const work = Promise.resolve()
      .then(() => input.run())
      .then((value) => {
        completed.set(requestId, value)
        return { ok: true, value, replayed: false }
      })
      .finally(() => {
        inFlight.delete(requestId)
      })
    inFlight.set(requestId, work)
    return work
  }

  return {
    begin,
    commit,
    rollback,
    state: () => (activating ? 'activating' : 'active'),
    checkWrite,
    executeWrite,
    hasResult: (requestId) => completed.has(requestId),
    pendingCount: () => inFlight.size,
  }
}

const SHARED_GATE_KEY = Symbol.for('dsh.mobile.sharedActivationGate')

/**
 * Process-shared activation gate used by the route layer and the shell's
 * blue-green generation switch. One token spans one swap window.
 * @returns {ReturnType<typeof createActivationGate>} shared gate.
 */
export function sharedActivationGate() {
  if (globalThis[SHARED_GATE_KEY] === undefined) {
    Object.defineProperty(globalThis, SHARED_GATE_KEY, {
      value: createActivationGate(),
      configurable: true,
      writable: true,
    })
  }
  return globalThis[SHARED_GATE_KEY]
}

/**
 * Map a mode/scope race to the fixed 409 response.
 * @returns {typeof CONFLICT_RESULT} conflict result.
 */
export function conflictResult() {
  return { ...CONFLICT_RESULT }
}

/**
 * Extract the idempotency key for a mutating request from headers or body.
 * @param {import('node:http').IncomingMessage} req - request.
 * @param {object} [body] - decrypted body.
 * @returns {string|undefined} requestId when present.
 */
export function requestIdFromRequest(req, body) {
  const header = req?.headers?.['x-request-id'] ?? req?.headers?.['idempotency-key']
  if (typeof header === 'string' && header !== '') return header
  if (typeof body?.requestId === 'string' && body.requestId !== '') return body.requestId
  return undefined
}

/**
 * Execute a handler-level write with idempotent replay when a requestId is
 * present. Failures must be thrown as an Error carrying a `failure` object so
 * they are not cached; successful results are replayed once.
 * @param {ReturnType<typeof createActivationGate>} gate - activation gate.
 * @param {{ kind: string, requestId?: string, run: () => unknown|Promise<unknown> }} input - write input.
 * @returns {Promise<{ ok: true, value: unknown, replayed: boolean } | { ok: false, status: number, code: string, message?: string, retryable?: boolean, reuseRequestId?: boolean }>} outcome.
 */
export async function replayableWrite(gate, input) {
  const requestId = typeof input.requestId === 'string' && input.requestId !== '' ? input.requestId : undefined
  if (requestId === undefined) {
    try {
      return { ok: true, value: await input.run(), replayed: false }
    } catch (error) {
      if (error?.failure) return error.failure
      throw error
    }
  }
  try {
    return await gate.executeWrite({ kind: input.kind, requestId, run: input.run })
  } catch (error) {
    if (error?.failure) return error.failure
    throw error
  }
}

/**
 * Approval traffic is not blocked by `activationState`.
 * @param {ReturnType<typeof createActivationGate>} gate - gate instance.
 * @param {string} requestId - approval request id.
 * @returns {{ ok: true } | { ok: false, status: number, code: string, retryable: boolean }} decision.
 */
export function checkApprovalWrite(gate, requestId) {
  return gate.checkWrite({ kind: 'approval', requestId })
}
