/**
 * JSON response helpers for the mobile gateway.
 * @module dsh-mobile-gateway/http
 */

/**
 * Send a JSON response.
 * @param {import('node:http').ServerResponse} res - response to own.
 * @param {number} status - HTTP status code.
 * @param {unknown} body - JSON-serializable body.
 * @param {Record<string, string>} [headers] - extra response headers.
 * @returns {void}
 */
export function sendJson(res, status, body, headers = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(payload.byteLength),
    'Cache-Control': 'no-store',
    ...headers,
  })
  res.end(payload)
}

/**
 * Send the uniform error body from the contract.
 * @param {import('node:http').ServerResponse} res - response to own.
 * @param {number} status - HTTP status code.
 * @param {string} code - stable contract error code.
 * @param {string} message - human-readable message.
 * @param {{ retryable?: boolean, details?: object, headers?: Record<string, string> }} [options] - error options.
 * @returns {void}
 */
export function sendError(res, status, code, message, options = {}) {
  sendJson(res, status, {
    ok: false,
    error: {
      code,
      message,
      retryable: options.retryable === true,
      ...(options.details === undefined ? {} : { details: options.details }),
    },
  }, options.headers)
}
