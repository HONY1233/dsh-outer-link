/**
 * Binary tunnel framing for the `dsh` DataChannel, ported from the former Go
 * gateway (`rtc_tunnel.go`). One SCTP message is one frame:
 *
 *   [type:1][streamId:4 BE][payloadLen:4 BE][payload]
 *
 * Types 0x01..0x03 are request head/body/end, 0x04..0x06 response
 * head/body/end, 0x07 cancel, 0x08/0x09 keepalive ping/pong. Bodies split into
 * <= 12 KiB frames; the receiver reassembles by stream id.
 *
 * The tunnel forwards to the local DeepSeek Harness origin without touching
 * the v2 envelope: signatures, E2EE headers and bodies pass through untouched.
 */
import http from 'node:http'

export const FRAME = Object.freeze({
  request: 0x01,
  requestBody: 0x02,
  requestEnd: 0x03,
  responseHead: 0x04,
  responseBody: 0x05,
  responseEnd: 0x06,
  cancel: 0x07,
  ping: 0x08,
  pong: 0x09,
})

export const MAX_FRAME_PAYLOAD = 12 << 10

const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

export function frame(type, id, payload) {
  const body = payload ?? Buffer.alloc(0)
  const out = Buffer.allocUnsafe(9 + body.length)
  out[0] = type
  out.writeUInt32BE(id >>> 0, 1)
  out.writeUInt32BE(body.length, 5)
  body.copy(out, 9)
  return out
}

export function parseFrame(data) {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data)
  if (buffer.length < 9) return null
  const type = buffer[0]
  const id = buffer.readUInt32BE(1)
  const length = buffer.readUInt32BE(5)
  if (9 + length !== buffer.length) return null
  return { type, id, payload: buffer.subarray(9) }
}

/**
 * @param {object} options
 * @param {string} options.upstream - e.g. `http://127.0.0.1:3090`
 * @param {(frame: Buffer) => void} options.send - DataChannel binary send.
 * @param {Pick<Console, 'info'|'warn'>} [options.logger]
 */
export function createTunnel({ upstream, send, logger = console }) {
  const origin = new URL(upstream)
  /** @type {Map<number, Pending>} */
  const pending = new Map()
  let closed = false

  function sendFrame(type, id, payload) {
    if (closed) return false
    try {
      send(frame(type, id, payload))
      return true
    } catch (error) {
      logger.warn?.('rtc tunnel send failed', { error: messageOf(error) })
      return false
    }
  }

  function sendJson(type, id, value) {
    return sendFrame(type, id, Buffer.from(JSON.stringify(value)))
  }

  function sendError(id, status, message) {
    logger.warn?.('rtc tunnel error response', { id, status, message })
    sendJson(FRAME.responseHead, id, {
      status,
      headers: { 'Content-Type': ['application/json; charset=utf-8'] },
    })
    sendFrame(
      FRAME.responseBody,
      id,
      Buffer.from(
        JSON.stringify({ ok: false, error: { code: 'gateway-rtc', message } }),
      ),
    )
    sendJson(FRAME.responseEnd, id, {})
  }

  function startRequest(id, payload) {
    let request
    try {
      request = JSON.parse(payload.toString('utf8'))
    } catch {
      sendError(id, 400, 'bad request frame')
      return
    }
    if (!request || typeof request.method !== 'string' || typeof request.path !== 'string') {
      sendError(id, 400, 'bad request frame')
      return
    }
    if (!request.path.startsWith('/')) {
      sendError(id, 400, 'bad request frame')
      return
    }

    const previous = pending.get(id)
    if (previous) previous.abort()

    const entry = {
      id,
      method: request.method.toUpperCase(),
      path: request.path,
      headers: normalizeHeaders(request.headers),
      hasBody: request.hasBody === true,
      chunks: [],
      started: false,
      request: null,
      abort: () => {},
    }
    pending.set(id, entry)
    if (!entry.hasBody) execute(entry)
  }

  function appendBody(id, payload) {
    const entry = pending.get(id)
    if (!entry) return
    entry.chunks.push(Buffer.from(payload))
  }

  function beginExecution(id) {
    const entry = pending.get(id)
    if (!entry || entry.started) return
    execute(entry)
  }

  function cancel(id) {
    const entry = pending.get(id)
    pending.delete(id)
    entry?.abort()
  }

  function execute(entry) {
    if (entry.started) return
    entry.started = true

    const body = entry.hasBody ? Buffer.concat(entry.chunks) : null
    const headers = {}
    for (const [name, values] of Object.entries(entry.headers)) {
      const lower = name.toLowerCase()
      if (HOP_HEADERS.has(lower) || lower === 'host' || lower === 'content-length') continue
      headers[name] = values.length === 1 ? values[0] : values
    }
    if (body) headers['Content-Length'] = String(body.length)
    headers['X-Dsh-Gateway'] = 'node-werift'

    const abortController = new AbortController()
    entry.abort = () => abortController.abort()

    const request = http.request(
      {
        protocol: origin.protocol,
        hostname: origin.hostname,
        port: origin.port || undefined,
        method: entry.method,
        path: entry.path,
        headers: { ...headers, Host: origin.host },
        signal: abortController.signal,
      },
      (response) => {
        if (pending.get(entry.id) !== entry) {
          response.resume()
          return
        }
        logger.info?.('rtc tunnel request', {
          method: entry.method,
          path: entry.path,
          status: response.statusCode ?? 0,
        })
        const replyHeaders = {}
        for (const [name, value] of Object.entries(response.headers)) {
          if (HOP_HEADERS.has(name.toLowerCase())) continue
          if (value !== undefined) replyHeaders[name] = Array.isArray(value) ? value : [value]
        }
        if (!sendJson(FRAME.responseHead, entry.id, { status: response.statusCode ?? 502, headers: replyHeaders })) {
          response.destroy()
          return
        }
        response.on('data', (chunk) => {
          for (let offset = 0; offset < chunk.length; offset += MAX_FRAME_PAYLOAD) {
            if (!sendFrame(FRAME.responseBody, entry.id, chunk.subarray(offset, offset + MAX_FRAME_PAYLOAD))) {
              response.destroy()
              return
            }
          }
        })
        response.on('end', () => {
          sendJson(FRAME.responseEnd, entry.id, {})
          pending.delete(entry.id)
        })
        response.on('error', (error) => {
          // A cancelled request (phone closed an SSE early) aborts the
          // upstream socket; that is the expected path, not a failure.
          if (abortController.signal.aborted || error.name === 'AbortError' || error.code === 'ABORT_ERR') {
            pending.delete(entry.id)
            return
          }
          logger.warn?.('rtc tunnel upstream read', { path: entry.path, error: messageOf(error) })
          sendJson(FRAME.responseEnd, entry.id, {})
          pending.delete(entry.id)
        })
      },
    )
    entry.request = request
    request.on('error', (error) => {
      if (error.name === 'AbortError' || request.destroyed) return
      sendError(entry.id, 502, 'DeepSeek Harness host is unreachable')
      pending.delete(entry.id)
    })
    if (body) request.end(body)
    else request.end()
  }

  return {
    handleBinary(data) {
      const parsed = parseFrame(data)
      if (!parsed) {
        logger.warn?.('rtc tunnel bad frame', { bytes: Buffer.byteLength(data) })
        return
      }
      const { type, id, payload } = parsed
      switch (type) {
        case FRAME.request:
          startRequest(id, payload)
          break
        case FRAME.requestBody:
          appendBody(id, payload)
          break
        case FRAME.requestEnd:
          beginExecution(id)
          break
        case FRAME.cancel:
          cancel(id)
          break
        case FRAME.ping:
          sendFrame(FRAME.pong, id, Buffer.alloc(0))
          break
        default:
          logger.warn?.('rtc tunnel unknown frame', { type })
      }
    },
    close() {
      closed = true
      for (const entry of pending.values()) entry.abort()
      pending.clear()
    },
    get size() {
      return pending.size
    },
  }
}

/** Header maps from the phone are name -> string[]. */
function normalizeHeaders(raw) {
  const headers = {}
  if (!raw || typeof raw !== 'object') return headers
  for (const [name, values] of Object.entries(raw)) {
    if (Array.isArray(values)) {
      const clean = values.filter((value) => typeof value === 'string')
      if (clean.length > 0) headers[name] = clean
    } else if (typeof values === 'string') {
      headers[name] = [values]
    }
  }
  return headers
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
