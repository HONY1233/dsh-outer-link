/**
 * Stable mobile entry point.
 *
 * LAN, tailnet and Cloudflare all point here instead of the DSH web origin.
 * The ingress forwards only the mobile API and WebRTC signaling, rewrites
 * `Host` to the loopback origin (DSH trusts loopback by default), and keeps
 * every other DSH route off the network. This removes the need to configure
 * `--trusted-host` per external hostname and keeps the full web UI private.
 *
 * The door returned by `createIngressDoor` owns the listener and can be held
 * across plugin generations by the shell's optional-line registry. The legacy
 * `installIngress` wrapper keeps the standalone/test entry point unchanged.
 */
import http from 'node:http'
import net from 'node:net'

const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** Only the mobile API and signaling are reachable from outside. */
export function allowed(rawUrl, basePath) {
  const path = String(rawUrl ?? '/').split('?')[0]
  return path === '/rtc/ws' || path === basePath || path.startsWith(`${basePath}/`)
}

/**
 * Read one provider from an optional-line bag (tolerating absent providers).
 * @param {object} bag - door bag from the registry or the direct-mount shim.
 * @param {string} key - provider name.
 * @returns {*} provider value, or undefined.
 */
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
 * Create the ingress door. The listener starts immediately and is owned by the
 * returned door; call `stop()` to release it.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - normalized config.
 * @param {object} bag - provider bag (`upstreamPort`, `logger`).
 * @returns {{ start: () => Promise<void>, stop: () => Promise<void>, status: () => object }} door.
 */
export function createIngressDoor(config, bag = {}) {
  const settings = config.ingress
  const getLogger = () => providerValue(bag, 'logger') ?? console
  const getUpstreamPort = () => {
    const port = providerValue(bag, 'upstreamPort')
    return Number.isInteger(port) && port > 0 ? port : 0
  }
  const getUpstreamHost = () => {
    const host = providerValue(bag, 'hostAddress')
    if (typeof host !== 'string' || host === '' || host === '0.0.0.0') return '127.0.0.1'
    if (host === '::') return '::1'
    return host
  }
  const sockets = new Set()
  let stopped = false
  let started = false
  let bindPending = false
  let listeningPort = 0
  let lastError = ''

  const server = http.createServer((req, res) => {
    if (!allowed(req.url, config.basePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found\n')
      return
    }
    forwardHttp(getUpstreamHost(), getUpstreamPort(), getLogger(), req, res)
  })
  server.on('upgrade', (req, socket, head) => {
    if (!allowed(req.url, config.basePath)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    forwardUpgrade(getUpstreamHost(), getUpstreamPort(), getLogger(), req, socket, head)
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  server.on('error', (error) => {
    bindPending = false
    lastError = error instanceof Error ? error.message : String(error)
    getLogger().warn?.('mobile ingress failed', { error: lastError })
  })

  function start() {
    if (stopped || started || server.listening) return Promise.resolve()
    started = true
    bindPending = true
    return new Promise((resolve) => {
      const onListening = () => {
        bindPending = false
        const address = server.address()
        listeningPort = address && typeof address === 'object' ? address.port : settings.port
        getLogger().info?.('mobile ingress listening', { host: settings.host, port: listeningPort })
        resolve()
      }
      server.once('listening', onListening)
      try {
        server.listen(settings.port, settings.host)
      } catch (error) {
        bindPending = false
        lastError = error instanceof Error ? error.message : String(error)
        getLogger().warn?.('mobile ingress failed', { error: lastError })
        resolve()
      }
    })
  }

  function stop() {
    stopped = true
    for (const socket of sockets) socket.destroy()
    sockets.clear()
    return new Promise((resolve) => {
      if (server.listening) {
        try {
          server.close(() => resolve())
        } catch {
          resolve()
        }
        return
      }
      if (!bindPending) return resolve()
      // stop() can run before the asynchronous listen event fires (hot unload
      // right after mount). Wait for the bind result, then close the handle so
      // a late listening socket cannot keep the process alive.
      const finish = () => {
        bindPending = false
        if (!server.listening) return resolve()
        try {
          server.close(() => resolve())
        } catch {
          resolve()
        }
      }
      server.once('listening', finish)
      server.once('error', () => resolve())
    })
  }

  if (settings.enabled) void start()

  return {
    start,
    stop,
    status: () => ({
      enabled: settings.enabled,
      host: settings.host,
      port: listeningPort || settings.port,
      listening: server.listening,
      ...(lastError === '' ? {} : { error: lastError }),
    }),
  }
}

/**
 * Legacy direct mount: start the ingress and stop it with the plugin fiber.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ basePath: string, ingress: { enabled: boolean, host: string, port: number } }} config
 * @returns {{ stop: () => Promise<void>, status: () => object } | undefined} door.
 */
export function installIngress(ctx, config) {
  if (!config.ingress.enabled) return undefined
  const logger = ctx.logger ?? console
  const door = createIngressDoor(config, {
    provider: (key) => {
      if (key === 'upstreamPort') return () => ctx.webServer?.port
      if (key === 'hostAddress') return () => ctx.webServer?.host
      if (key === 'logger') return () => logger
      return null
    },
  })
  ctx.effect(() => () => door.stop())
  return door
}

function forwardHttp(host, port, logger, req, res) {
  if (!port) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('host not ready\n')
    return
  }
  const headers = forwardHeaders(req, port)
  const upstream = http.request(
    {
      host,
      port,
      method: req.method,
      path: req.url,
      headers,
    },
    (response) => {
      res.writeHead(response.statusCode ?? 502, response.headers)
      res.flushHeaders?.()
      response.pipe(res)
      response.on('error', () => res.destroy())
    },
  )
  upstream.on('error', (error) => {
    logger.warn?.('mobile ingress upstream failed', { path: req.url, error: error.message })
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
    }
    res.end('bad gateway\n')
  })
  // The phone may close an SSE early; do not keep the upstream request alive.
  res.on('close', () => upstream.destroy())
  req.pipe(upstream)
}

function forwardUpgrade(host, port, logger, req, socket, head) {
  if (!port) {
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    return
  }
  const target = net.connect(port, host)
  target.on('error', (error) => {
    logger.warn?.('mobile ingress upgrade failed', { path: req.url, error: error.message })
    socket.destroy()
  })
  target.on('connect', () => {
    const headers = forwardHeaders(req, port, true)
    const lines = [`${req.method} ${req.url} HTTP/1.1`]
    for (const [name, value] of Object.entries(headers)) {
      if (value === undefined) continue
      for (const item of Array.isArray(value) ? value : [value]) {
        lines.push(`${name}: ${item}`)
      }
    }
    target.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head?.length) target.write(head)
    socket.pipe(target).pipe(socket)
  })
  socket.on('error', () => target.destroy())
}

function forwardHeaders(req, port, upgrade = false) {
  const headers = {}
  for (const [name, value] of Object.entries(req.headers)) {
    const lower = name.toLowerCase()
    // Connection/Upgrade are hop-by-hop for HTTP, but they are exactly the
    // headers that make an upgrade an upgrade; keep them on that path.
    if (HOP_HEADERS.has(lower) && !(upgrade && (lower === 'connection' || lower === 'upgrade'))) continue
    if (lower === 'host') continue
    headers[name] = value
  }
  headers.host = `127.0.0.1:${port}`
  const remote = req.socket?.remoteAddress
  if (remote) {
    headers['x-forwarded-for'] = req.headers['x-forwarded-for']
      ? `${req.headers['x-forwarded-for']}, ${remote}`
      : remote
  }
  headers['x-forwarded-proto'] = 'http'
  if (req.headers.host) headers['x-forwarded-host'] = req.headers.host
  return headers
}
