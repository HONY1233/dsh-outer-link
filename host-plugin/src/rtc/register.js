/**
 * Wire the RTC host into the DeepSeek Harness web carrier.
 *
 * The signaling route lives at `/rtc/ws` on the same server the phone already
 * uses for v2, so no extra port or Go sidecar is needed. Upgrades must present
 * a live device credential; the tunnelled requests carry the full v1 signature
 * and envelope as before.
 */
import { DeviceStore } from '../store.js'
import { createRtcHost } from './server.js'

/**
 * Validate the credential on a signaling upgrade.
 *
 * The DataChannel itself is a transport: the v2 device credential plus the
 * per-request signature/E2EE envelope remain the security boundary. Checking
 * the credential here keeps unpaired or revoked devices from even negotiating
 * a peer connection.
 *
 * @param {import('node:http').IncomingMessage} req - upgrade request.
 * @param {DeviceStore} [store] - device registry.
 * @returns {{ ok: true, device: object } | { ok: false, status: number, reason: string }}
 */
export function authorizeUpgrade(req, store = new DeviceStore()) {
  const header = req.headers?.['x-dsh-device-credential']
  const authorization = req.headers?.authorization
  const token = typeof header === 'string'
    ? header.trim()
    : typeof authorization === 'string' && /^Bearer\s+/i.test(authorization)
      ? authorization.replace(/^Bearer\s+/i, '').trim()
      : ''
  if (token === '') return { ok: false, status: 401, reason: 'missing-credential' }

  let device
  try {
    device = store.findByCredential(token)
  } catch {
    return { ok: false, status: 503, reason: 'device-store-unavailable' }
  }
  if (!device) return { ok: false, status: 401, reason: 'unknown-device' }
  if (typeof device.credentialExpiresAt === 'number' && Date.now() > device.credentialExpiresAt) {
    return { ok: false, status: 401, reason: 'credential-expired' }
  }
  store.touch(device.deviceId)
  return { ok: true, device }
}

export function installRtc(ctx, config) {
  const logger = adaptLogger(ctx.logger)
  if (typeof ctx.webServer.registerUpgrade !== 'function') {
    logger.warn?.('rtc disabled: webServer.registerUpgrade is unavailable')
    return
  }
  const upstream = config.rtc.upstream
    ? config.rtc.upstream
    : () => (ctx.webServer.port ? `http://127.0.0.1:${ctx.webServer.port}` : '')

  const host = createRtcHost({
    iceServers: config.rtc.iceServers,
    relayOnly: config.rtc.relayOnly,
    upstream,
    logger,
  })

  ctx.effect(() => {
    const dispose = ctx.webServer.registerUpgrade({
      // Root path, matching the Android client and the former Go gateway.
      // The v2 base path is not part of the signaling URL.
      path: '/rtc/ws',
      // Our own check runs before the peer connection exists; the carrier's
      // Peer-based auth does not know about device credentials.
      auth: 'anonymous',
      handler: (req, socket, head) => {
        const auth = authorizeUpgrade(req)
        if (!auth.ok) {
          logger.warn?.('rtc upgrade rejected', { status: auth.status, reason: auth.reason })
          runCatching(() =>
            socket.end(
              `HTTP/1.1 ${auth.status} ${auth.status === 401 ? 'Unauthorized' : 'Service Unavailable'}\r\n` +
                'Connection: close\r\nContent-Length: 0\r\n\r\n',
            ),
          )
          return
        }
        host.handleUpgrade(req, socket, head)
      },
    })
    return () => {
      dispose()
      host.close()
    }
  })
}

/** Keep the host logger's call shape without assuming a specific implementation. */
function adaptLogger(logger) {
  if (!logger) return console
  return {
    info: (...args) => logger.info?.(...args),
    warn: (...args) => logger.warn?.(...args),
    error: (...args) => logger.error?.(...args),
  }
}

function runCatching(fn) {
  try {
    fn()
  } catch {
    // A socket that already died needs no further response.
  }
}
