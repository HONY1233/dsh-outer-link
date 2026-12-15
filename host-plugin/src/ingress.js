/**
 * Stable mobile entry point.
 *
 * LAN, tailnet and Cloudflare all point here instead of the DeepSeek Harness web origin.
 * The ingress forwards only the mobile API and WebRTC signaling, rewrites
 * `Host` to the loopback origin (DeepSeek Harness trusts loopback by default), and keeps
 * every other DeepSeek Harness route off the network. This removes the need to configure
 * `--trusted-host` per external hostname and keeps the full web UI private.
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

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ basePath: string, ingress: { enabled: boolean, host: string, port: number } }} config
 */
export function installIngress(ctx, config) {
  if (!config.ingress.enabled) return
  const logger = ctx.logger ?? console
  const server = http.createServer((req, res) => {
    if (!allowed(req.url, config.basePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found\n')
      return
    }
    forwardHttp(ctx, req, res, logger)
  })
  server.on('upgrade', (req, socket, head) => {
    if (!allowed(req.url, config.basePath)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    forwardUpgrade(ctx, req, socket, head, logger)
  })

  /** Every accepted socket, so a plugin reload does not leak listeners. */
  const sockets = new Set()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })

  ctx.effect(() => {
    server.on('error', (error) => {
      logger.warn?.('mobile ingress failed', { error: error.message })
    })
    server.listen(config.ingress.port, config.ingress.host, () => {
      logger.info?.('mobile ingress listening', {
        host: config.ingress.host,
        port: config.ingress.port,
      })
    })
    return () => {
      for (const socket of sockets) socket.destroy()
      sockets.clear()
      server.close()
    }
  })
}

/** Only the mobile API and signaling are reachable from outside. */
export function allowed(rawUrl, basePath) {
  const path = String(rawUrl ?? '/').split('?')[0]
  return path === '/rtc/ws' || path === basePath || path.startsWith(`${basePath}/`)
}

function forwardHttp(ctx, req, res, logger) {
  const port = ctx.webServer.port
  if (!port) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('host not ready\n')
    return
  }
  const headers = forwardHeaders(req, port)
  const upstream = http.request(
    {
      host: '127.0.0.1',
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

function forwardUpgrade(ctx, req, socket, head, logger) {
  const port = ctx.webServer.port
  if (!port) {
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    return
  }
  const target = net.connect(port, '127.0.0.1')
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
