/**
 * Client-facing error classification (supplement §9.2).
 *
 * Error codes map to exactly one copy/category/button/landing tuple. Host-side
 * diagnostics (`bootstrapFailure`, release-gate mismatches) do not map here.
 * Free-text `details` is never copied into client copy.
 * @module dsh-mobile-v1/error-model
 */

/** Stable error-code table from §9.2. */
export const ERROR_TABLE = Object.freeze({
  FORBIDDEN_ORIGIN: Object.freeze({
    code: 'FORBIDDEN_ORIGIN',
    category: 'official-fence',
    text: '来源不可信',
    button: 'check-source',
    landing: 'stability-panel',
    httpStatus: 403,
  }),
  UNAUTHORIZED: Object.freeze({
    code: 'UNAUTHORIZED',
    category: 'unauthenticated',
    text: '需重新握手',
    button: 'rehandshake',
    landing: 'thin-status-bar',
    httpStatus: 401,
  }),
  SCOPE_DENIED: Object.freeze({
    code: 'SCOPE_DENIED',
    category: 'locked-reason',
    text: '权限不足',
    button: 'explain',
    landing: 'entry-subtitle',
    httpStatus: 403,
  }),
  ACTIVATING: Object.freeze({
    code: 'ACTIVATING',
    category: 'generation-window',
    text: '等待',
    button: 'retry-same-request-id',
    landing: 'thin-status-bar',
    httpStatus: 503,
  }),
  STALE_CURSOR: Object.freeze({
    code: 'STALE_CURSOR',
    category: 'sse-frame',
    text: '正在同步历史',
    button: 'wait',
    landing: 'top-thin-bar',
    httpStatus: 200,
  }),
  SANDBOX_UNAVAILABLE: Object.freeze({
    code: 'SANDBOX_UNAVAILABLE',
    category: 'platform-unavailable',
    text: '平台不可用',
    button: 'actionable-exit',
    landing: 'local-edition-diagnostics',
    httpStatus: 503,
  }),
})

/**
 * Classify an error code or conflict status.
 * @param {string|number} input - stable code (case-sensitive) or 409.
 * @returns {object} client-facing classification; never contains details text.
 */
export function classifyError(input) {
  if (input === 409 || input === '409') {
    return Object.freeze({
      code: '409',
      category: 'conflict',
      text: '状态已变化，请重试',
      button: 'retry',
      landing: 'thin-status-bar-or-entry',
      httpStatus: 409,
      conflict: 'mode-or-scope',
    })
  }
  const key = typeof input === 'string' ? input : ''
  const entry = ERROR_TABLE[key]
  if (!entry) {
    throw new Error(`dsh-mobile-v1: unknown client error code ${String(input)}`)
  }
  return entry
}

/**
 * Project an official/BFF error object to client copy, dropping `details`.
 * @param {{ code: string, details?: object }} error - wire error.
 * @returns {{ code: string, category: string, text: string, button: string, landing: string, httpStatus: number }} projection.
 */
export function projectClientError(error) {
  if (error === null || typeof error !== 'object' || typeof error.code !== 'string') {
    throw new TypeError('dsh-mobile-v1: error must have a string code')
  }
  const entry = classifyError(error.code)
  return {
    code: entry.code,
    category: entry.category,
    text: entry.text,
    button: entry.button,
    landing: entry.landing,
    httpStatus: entry.httpStatus,
  }
}

/**
 * Host-side failures that must never be mapped to client codes.
 * @param {string} code - host diagnostic code.
 * @returns {boolean} true when the code is a host-side only classification.
 */
export function isHostSideOnlyCode(code) {
  return [
    'ASSET_MISSING',
    'CHECKSUM_MISMATCH',
    'PLATFORM_MISMATCH',
    'SUPERVISOR_FAILED',
    'PORT_CONFLICT',
    'MANIFEST_MISMATCH',
  ].includes(code)
}
