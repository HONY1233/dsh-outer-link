/**
 * Wire the RTC host into the DSH web carrier.
 *
 * The signaling route lives at `/rtc/ws` on the same server the phone already
 * uses for unified v1, so no extra port or Go sidecar is needed. Upgrades must present
 * a live device credential; the tunnelled requests carry the full v1 signature
 * and envelope as before.
 *
 * The RTC host itself is a door (`createRtcDoor`) so the shell can keep peer
 * connections alive across plugin generations; only the `/rtc/ws` route is
 * registered per generation.
 */
import { DeviceStore } from '../store.js'
import { createRtcHost } from './server.js'

function providerValue(bag, key) {
  const fn = bag && typeof bag.provider === 'function' ? bag.provider(key) : null
  if (typeof fn !== 'function') return undefined
  try {
    return fn()
  } catch {
    return undefined
  }
}

/**
 * Validate the credential on a signaling upgrade.
 *
 * The DataChannel itself is a transport: the unified v1 device credential plus the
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

/**
 * Create the RTC host door. The host owns the WebRTC peers and is closed by
 * `stop()`; it does not register any routes itself.
 * @param {ReturnType<import('../config.js').normalizeConfig>} config - normalized config.
 * @param {object} [bag] - provider bag (`logger`, `upstreamPort`).
 * @returns {{ stop: () => void, status: () => object, handleUpgrade: Function, size: number }} door.
 */
export function createRtcDoor(config, bag = {}) {
  const logger = providerValue(bag, 'logger') ?? console
  const upstream = config.rtc.upstream
    ? config.rtc.upstream
    : () => {
        const port = providerValue(bag, 'upstreamPort')
        if (!Number.isInteger(port) || port <= 0) return ''
        const raw = providerValue(bag, 'hostAddress')
        const host = typeof raw !== 'string' || raw === '' || raw === '0.0.0.0'
          ? '127.0.0.1'
          : raw === '::'
            ? '::1'
            : raw
        return `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}`
      }
  const host = createRtcHost({
    iceServers: config.rtc.iceServers,
    relayOnly: config.rtc.relayOnly,
    upstream,
    logger: adaptLogger(logger),
  })
  return {
    start() {},
    stop() {
      host.close()
    },
    status: () => ({
      enabled: true,
      peers: host.size,
      relayOnly: config.rtc.relayOnly,
      iceServers: config.rtc.iceServers.length,
    }),
    handleUpgrade: (req, socket, head) => host.handleUpgrade(req, socket, head),
    get size() {
      return host.size
    },
  }
}

/**
 * Register the `/rtc/ws` upgrade route for the current generation.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {object} door - RTC door from `createRtcDoor`.
 * @returns {boolean} whether the route was registered.
 */
export function registerRtcUpgradeRoute(ctx, door) {
  if (typeof ctx.webServer?.registerUpgrade !== 'function') {
    adaptLogger(ctx.logger).warn?.('rtc disabled: webServer.registerUpgrade is unavailable')
    return false
  }
  const logger = adaptLogger(ctx.logger)
  ctx.effect(() => {
    const dispose = ctx.webServer.registerUpgrade({
      // Root path, matching the Android client and the former Go gateway.
      // The unified v1 base path is not part of the signaling URL.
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
        door.handleUpgrade(req, socket, head)
      },
    })
    return () => dispose()
  })
  return true
}

/**
 * Legacy direct mount used by standalone/test callers.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('../config.js').normalizeConfig>} config - normalized config.
 * @returns {{ stop: () => void, status: () => object, handleUpgrade: Function, size: number } | undefined} door.
 */
export function installRtc(ctx, config) {
  const logger = adaptLogger(ctx.logger)
  if (typeof ctx.webServer.registerUpgrade !== 'function') {
    logger.warn?.('rtc disabled: webServer.registerUpgrade is unavailable')
    return undefined
  }
  const upstream = config.rtc.upstream
    ? config.rtc.upstream
    : () => {
        const port = ctx.webServer?.port
        if (!port) return ''
        const raw = ctx.webServer?.host
        const host = typeof raw !== 'string' || raw === '' || raw === '0.0.0.0'
          ? '127.0.0.1'
          : raw === '::'
            ? '::1'
            : raw
        return `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}`
      }
  const host = createRtcHost({
    iceServers: config.rtc.iceServers,
    relayOnly: config.rtc.relayOnly,
    upstream,
    logger,
  })

  ctx.effect(() => {
    const dispose = ctx.webServer.registerUpgrade({
      path: '/rtc/ws',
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
  return {
    stop: () => host.close(),
    status: () => ({ enabled: true, peers: host.size, relayOnly: config.rtc.relayOnly, iceServers: config.rtc.iceServers.length }),
    handleUpgrade: (req, socket, head) => host.handleUpgrade(req, socket, head),
    get size() {
      return host.size
    },
  }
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
