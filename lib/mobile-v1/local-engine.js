/**
 * Local Host engine bootstrap for the embedded Node runtime (M4-01/M4-02).
 *
 * The engine is started only with the explicit local environment triple, binds
 * loopback only, and prints one launch-token line on stdout for the Android
 * shell to consume with a single `GET /` exchange. The token is never written
 * to the process command line, diagnostics, or any error output.
 * @module dsh-mobile-v1/local-engine
 */
import http from 'node:http'
import { writeSync } from 'node:fs'

import { createLocalHostSession } from './local-host.js'
import { LOCAL_FAILURE_CODES } from './local-edition.js'
import { evaluateRequestTrust } from './trust-fence.js'

/** Engine ready-line prefix; consumed by the Android shell only. */
export const ENGINE_READY_PREFIX = 'DSH_ENGINE_READY '
/** Engine error-line prefix; contains a failure code only, never a token. */
export const ENGINE_ERROR_PREFIX = 'DSH_ENGINE_ERROR '
/** Maximum accepted ready-line length. */
export const MAX_ENGINE_READY_LINE_BYTES = 4096

/**
 * Parse the explicit engine port environment value.
 * @param {string|number|undefined} value - candidate port.
 * @returns {number|null} valid TCP port or null.
 */
export function parseEnginePort(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 1 && value <= 65535 ? value : null
  }
  if (typeof value !== 'string' || !/^\d{1,5}$/.test(value)) return null
  const port = Number(value)
  return Number.isSafeInteger(port) && port >= 1 && port <= 65535 ? port : null
}

function jsonReply(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(payload.length),
    'cache-control': 'no-store',
  })
  res.end(payload)
}

/**
 * Start the local Host engine on an explicit loopback port.
 * @param {{
 *   env?: Record<string, string|undefined>,
 *   port?: number|string,
 *   launchToken?: string,
 *   instanceId?: string,
 *   runtimeClosureHash?: string,
 *   releaseId?: string,
 *   cliAssetsHash?: string,
 *   outboundLines?: object[],
 *   host?: string,
 * }} [input] - engine inputs.
 * @returns {Promise<{ ok: true, engine: object } | { ok: false, code: string, missing?: string[] }>} startup result.
 */
export async function startLocalEngine(input = {}) {
  const env = input.env ?? process.env
  const port = parseEnginePort(input.port ?? env.DSH_ENGINE_PORT)
  if (port === null) return { ok: false, code: LOCAL_FAILURE_CODES.portConflict }
  const instanceId = typeof (input.instanceId ?? env.DSH_INSTANCE_ID) === 'string'
    ? String(input.instanceId ?? env.DSH_INSTANCE_ID).trim()
    : ''
  if (instanceId === '') return { ok: false, code: LOCAL_FAILURE_CODES.configInvalid, missing: [] }
  const runtimeClosureHash = input.runtimeClosureHash ?? env.DSH_RUNTIME_CLOSURE_HASH
  const authority = `http://127.0.0.1:${port}`
  const created = createLocalHostSession({
    env,
    instanceId,
    authority,
    port,
    runtimeClosureHash,
    ...(input.launchToken === undefined ? {} : { launchToken: input.launchToken }),
    ...(input.releaseId === undefined && env.DSH_RELEASE_ID === undefined ? {} : { releaseId: input.releaseId ?? env.DSH_RELEASE_ID }),
    ...(input.cliAssetsHash === undefined ? {} : { cliAssetsHash: input.cliAssetsHash }),
    ...(input.outboundLines === undefined ? {} : { outboundLines: input.outboundLines }),
  })
  if (!created.ok) return created
  const session = created.session
  const host = input.host ?? '127.0.0.1'
  if (host !== '127.0.0.1') return { ok: false, code: LOCAL_FAILURE_CODES.configInvalid, missing: [] }
  const launchToken = session.launchToken
  let tokenConsumed = false
  const localTrustPolicy = {
    trustedHosts: [`127.0.0.1:${port}`, `localhost:${port}`],
    allowLoopback: true,
    bindHost: '127.0.0.1',
    scheme: 'http',
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === '/api/mobile/v1/health' || url.pathname === '/api/mobile/v1/capabilities') {
        if (req.method !== 'GET') {
          jsonReply(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET required', details: {} } })
          return
        }
        const trust = evaluateRequestTrust(req, localTrustPolicy)
        if (!trust.ok) {
          jsonReply(res, 403, { ok: false, error: { code: 'FORBIDDEN_ORIGIN', message: '来源不可信', details: {} } })
          return
        }
        if (url.pathname === '/api/mobile/v1/health') {
          jsonReply(res, 200, { ok: true, service: 'dsh-mobile-local', version: '0.5.6', time: Date.now() })
          return
        }
        jsonReply(res, 200, session.capabilities())
        return
      }
      if (url.pathname === '/') {
        if (req.method !== 'GET') {
          jsonReply(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET required', details: {} } })
          return
        }
        if (tokenConsumed) {
          jsonReply(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'launch token already consumed', details: {} } })
          return
        }
        const handled = session.host.handleIndexExchange(req, res)
        if (!handled) {
          jsonReply(res, 404, { ok: false, error: { code: 'not-found', message: 'not found', details: {} } })
          return
        }
        if (res.statusCode === 303) {
          tokenConsumed = true
          // The shell has consumed its single exchange; the token can no longer be replayed.
          session.cookie.launchToken = ''
        }
        return
      }
      if (url.pathname === '/connect') {
        if (req.method !== 'GET') {
          jsonReply(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET required', details: {} } })
          return
        }
        if (tokenConsumed) {
          jsonReply(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'launch token already consumed', details: {} } })
          return
        }
        const handled = session.host.handleConnect(req, res)
        if (!handled) {
          jsonReply(res, 404, { ok: false, error: { code: 'not-found', message: 'not found', details: {} } })
          return
        }
        if (res.statusCode === 302) {
          tokenConsumed = true
          session.cookie.launchToken = ''
        }
        return
      }
      if (url.pathname === '/api/' || url.pathname === '/api/events.mux' || url.pathname === '/api/events.host') {
        const handled = await session.host.handleHttp(req, res)
        if (!handled && res.headersSent !== true) {
          jsonReply(res, 404, { ok: false, error: { code: 'not-found', message: 'not found', details: {} } })
        }
        return
      }
      jsonReply(res, 404, { ok: false, error: { code: 'not-found', message: 'not found', details: {} } })
    } catch {
      if (!res.headersSent) {
        jsonReply(res, 500, { ok: false, error: { code: 'internal-error', message: 'engine request failed', details: {} } })
      }
    }
  })
  server.on('upgrade', (req, socket, head) => session.host.handleUpgrade(req, socket, head))

  try {
    await new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = () => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(port, host)
    })
  } catch (error) {
    await session.close().catch(() => {})
    const code = error && (error.code === 'EADDRINUSE' || error.code === 'EACCES' || error.code === 'EADDRNOTAVAIL')
      ? LOCAL_FAILURE_CODES.portConflict
      : LOCAL_FAILURE_CODES.configInvalid
    return { ok: false, code }
  }

  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    session.cookie.launchToken = ''
    await new Promise((resolve) => server.close(() => resolve()))
    await session.close()
  }
  return {
    ok: true,
    engine: {
      session,
      server,
      port,
      authority,
      launchToken,
      /** Write the single stdout ready line; callers other than main use the token directly. */
      readyLine: () => `${ENGINE_READY_PREFIX}${JSON.stringify({
        type: 'dsh-engine-ready',
        protocol: 1,
        port,
        pid: process.pid,
        node: process.version,
        launchToken,
      })}\n`,
      /** Write the ready line to stdout without going through console/logging. */
      announce: () => {
        writeSync(1, `${ENGINE_READY_PREFIX}${JSON.stringify({
          type: 'dsh-engine-ready',
          protocol: 1,
          port,
          pid: process.pid,
          node: process.version,
          launchToken,
        })}\n`)
      },
      close,
    },
  }
}

/**
 * Format an engine failure line without any secret or path.
 * @param {string} code - failure code.
 * @returns {string} line ending in newline.
 */
export function formatEngineError(code) {
  const safe = typeof code === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(code) ? code : 'local-engine-invalid'
  return `${ENGINE_ERROR_PREFIX}${JSON.stringify({ type: 'dsh-engine-error', code: safe })}\n`
}
