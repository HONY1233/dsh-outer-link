/**
 * Local desktop control panel routes: pairing QR issuance and device
 * management for the DeepSeek Harness settings UI.
 *
 * These routes are intentionally separate from the v1 contract mount: the
 * mobile ingress and tunnels only expose `{basePath}/*` and `/rtc/ws`, so a
 * panel route can never be reached through them. On top of that path
 * separation the handler performs its own local-only checks (loopback/private
 * peer, literal local Host, same-origin, no forwarding markers) because
 * panel routes bypass the mobile device credential model.
 * @module dsh-mobile-gateway/panel
 */
import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'

import QRCode from 'qrcode'

import request from './vendor/e2ee-request.cjs'

import { appendAudit } from './audit.js'

import { sendError, sendJson } from './http.js'
import { issuePairing } from './pairing.js'
import { dropDeviceStreams } from './sessions.js'
import { DeviceStore, SCOPES, TICKET_TTL_MS } from './store.js'

const { readRawBody } = request

/** Panel mount point. Fixed so desktop client and host agree. */
export const PANEL_BASE = '/api/mobile-gateway/panel'
/** Largest panel mutation body. */
const MAX_PANEL_BODY = 16 * 1024
/** Device ids follow the store format. */
const DEVICE_ID_RE = /^dev_[0-9a-f]{16}$/
const RESPONSE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
}
const FORWARDING_HEADERS = [
  'forwarded',
  'via',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'x-dsh-via',
  'x-dsh-instance',
]
const PROXY_COOKIES = new Set(['dsh_pair', 'dsh_lan'])

/**
 * Expand an IPv4-mapped IPv6 address and normalize loopback forms.
 * @param {string} raw - remote address or host literal.
 * @returns {string} normalized address.
 */
function normalizeAddress(raw) {
  const lower = String(raw).trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (lower.startsWith('::ffff:')) return lower.slice('::ffff:'.length)
  return lower
}

/**
 * @param {string} raw - address literal.
 * @returns {boolean} loopback address.
 */
function isLoopbackAddress(raw) {
  const address = normalizeAddress(raw)
  return address === '::1' || address === 'localhost' || /^127\./.test(address)
}

/**
 * @param {string} raw - address literal.
 * @returns {boolean} RFC1918 / link-local / CGNAT / ULA address.
 */
function isPrivateAddress(raw) {
  const address = normalizeAddress(raw)
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map((part) => Number.parseInt(part, 10))
    return a === 10
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 169 && b === 254)
      || (a === 100 && b >= 64 && b <= 127)
  }
  if (isIP(address) === 6) {
    const first = Number.parseInt(address.split(':')[0], 16)
    return address === '::1' || (first >= 0xfc00 && first <= 0xfdff) || (first >= 0xfe80 && first <= 0xfebf)
  }
  return false
}

/**
 * Whether an address is a loopback or private local-network peer.
 * @param {string} raw - address literal.
 * @returns {boolean} trusted local-network address.
 */
function isLocalNetwork(raw) {
  return isLoopbackAddress(raw) || isPrivateAddress(raw)
}

/**
 * Split a Host header into hostname and port without throwing.
 * @param {string} value - raw Host header.
 * @returns {{ hostname: string, host: string } | null} normalized parts.
 */
function parseHost(value) {
  const raw = String(value ?? '').trim()
  if (raw === '' || /[\s/\\?#@]/.test(raw)) return null
  try {
    const url = new URL(`http://${raw}`)
    if (url.username !== '' || url.password !== '' || url.pathname !== '/' || url.search !== '' || url.hash !== '') {
      return null
    }
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return { hostname, host: url.host.toLowerCase() }
  } catch {
    return null
  }
}

/**
 * Whether the request reaches the host directly from a local-network UI.
 * Rejects forwarded/proxied requests, mobile ingress cookies, public peers,
 * DNS-rebinding Host headers and cross-site browser requests.
 * @param {import('node:http').IncomingMessage} req - incoming request.
 * @returns {boolean} true when local panel access is allowed.
 */
export function localPanelAllowed(req) {
  const headers = req.headers ?? {}
  const remote = req.socket?.remoteAddress ?? req.connection?.remoteAddress
  if (typeof remote !== 'string' || !isLocalNetwork(remote)) return false

  for (const name of FORWARDING_HEADERS) {
    if (headers[name] !== undefined) return false
  }

  const cookie = headers.cookie
  if (typeof cookie === 'string' && cookie !== '') {
    for (const part of cookie.split(';')) {
      const name = part.split('=')[0]?.trim().toLowerCase()
      if (name !== undefined && PROXY_COOKIES.has(name)) return false
    }
  }

  const host = parseHost(Array.isArray(headers.host) ? headers.host[0] : headers.host)
  if (!host) return false
  if (host.hostname !== 'localhost' && !isLocalNetwork(host.hostname)) return false

  const secFetchSite = headers['sec-fetch-site']
  if (typeof secFetchSite === 'string' && secFetchSite.toLowerCase() === 'cross-site') return false

  const origin = headers.origin
  if (origin !== undefined) {
    if (typeof origin !== 'string' || origin === 'null') return false
    try {
      const parsed = new URL(origin)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
      if (parsed.host.toLowerCase() !== host.host) return false
    } catch {
      return false
    }
  }
  return true
}

/**
 * Reject a method with an `Allow` header.
 * @param {import('node:http').ServerResponse} res - response to own.
 * @param {string} allow - permitted methods.
 * @returns {void}
 */
function methodNotAllowed(res, allow) {
  sendError(res, 405, 'invalid-argument', 'method not allowed', {
    headers: { Allow: allow, ...RESPONSE_HEADERS },
  })
}

/**
 * Read and parse a JSON object body.
 * @param {import('node:http').IncomingMessage} req - request to read.
 * @param {boolean} allowEmpty - accept an empty body as `{}`.
 * @returns {Promise<{ ok: true, value: object } | { ok: false, status: number, message: string }>} parsed result.
 */
async function readJsonObject(req, allowEmpty = false) {
  let raw
  try {
    raw = await readRawBody(req, MAX_PANEL_BODY)
  } catch {
    return { ok: false, status: 413, message: '请求体过大' }
  }
  if (raw.length === 0) {
    return allowEmpty
      ? { ok: true, value: {} }
      : { ok: false, status: 400, message: '请求体不能为空' }
  }
  try {
    const value = JSON.parse(raw.toString('utf8'))
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, status: 400, message: '请求体必须是 JSON 对象' }
    }
    return { ok: true, value }
  } catch {
    return { ok: false, status: 400, message: '请求体不是合法 JSON' }
  }
}

/**
 * Mutating panel requests must use JSON so browsers cannot send them as
 * simple cross-site requests without a CORS preflight.
 * @param {import('node:http').IncomingMessage} req - incoming request.
 * @returns {boolean} whether the content type is acceptable.
 */
function isJsonContentType(req) {
  const value = req.headers['content-type']
  return typeof value === 'string' && value.toLowerCase().startsWith('application/json')
}

/**
 * Collect reachable base origin URLs for a pairing URI.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./index.js').normalizeConfig>} config - normalized config.
 * @param {() => object[]} hostLines - runtime lines supplied by the host.
 * @returns {string[]} deduplicated http(s) origins.
 */
export function pairingUrls(ctx, config, hostLines) {
  const urls = []
  const add = (value) => {
    if (typeof value !== 'string') return
    const trimmed = value.trim().replace(/\/+$/, '')
    if (!/^https?:\/\/[^/\s]+$/i.test(trimmed)) return
    if (!urls.includes(trimmed)) urls.push(trimmed)
  }

  const isQuickTunnel = (value) => {
    try {
      return new URL(value).hostname.toLowerCase().endsWith('.trycloudflare.com')
    } catch {
      return false
    }
  }

  for (const line of hostLines()) {
    if (line?.stable === false) continue
    const value = line?.url
    if (typeof value === 'string' && isQuickTunnel(value.trim())) continue
    add(value)
  }

  const interfaceAddresses = () => {
    const result = []
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (entry.family === 'IPv4' && !entry.internal) result.push(entry.address)
      }
    }
    return result
  }

  if (config.ingress.enabled) {
    const port = config.ingress.port
    const host = config.ingress.host
    if (host === '0.0.0.0' || host === '::') {
      const addresses = interfaceAddresses()
      for (const address of addresses) add(`http://${address}:${port}`)
      if (addresses.length === 0) add(`http://127.0.0.1:${port}`)
    } else if (host.includes(':') && !host.startsWith('[')) {
      add(`http://[${host}]:${port}`)
    } else {
      add(`http://${host}:${port}`)
    }
  }

  const webPort = ctx.webServer?.port
  if (Number.isInteger(webPort) && webPort > 0 && urls.length === 0) {
    const rawHost = typeof ctx.webServer?.host === 'string' ? ctx.webServer.host : ''
    const host = rawHost === '' ? '127.0.0.1' : rawHost
    if (host === '0.0.0.0' || host === '::') {
      for (const address of interfaceAddresses()) add(`http://${address}:${webPort}`)
      if (urls.length === 0) add(`http://127.0.0.1:${webPort}`)
    } else if (host.includes(':') && !host.startsWith('[')) {
      add(`http://[${host}]:${webPort}`)
    } else {
      add(`http://${host}:${webPort}`)
    }
  }

  return urls
}

/**
 * Explicit device projection without `current` or any secret fields.
 * @param {object} row - store row.
 * @returns {object} public panel row.
 */
function publicDevice(row) {
  return {
    deviceId: row.deviceId,
    name: row.name,
    ...(row.platform === undefined ? {} : { platform: row.platform }),
    ...(row.model === undefined ? {} : { model: row.model }),
    scope: row.scope,
    pairedAt: row.pairedAt,
    lastSeenAt: row.lastSeenAt,
  }
}

/**
 * Panel status payload (never includes secrets).
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./index.js').normalizeConfig>} config - normalized config.
 * @param {() => object[]} hostLines - runtime host lines.
 * @returns {object} status.
 */
function panelStatus(ctx, config, hostLines) {
  return {
    ok: true,
    now: Date.now(),
    host: {
      instanceId: config.instanceId,
      ...(config.instanceName === '' ? {} : { name: config.instanceName }),
    },
    service: {
      basePath: config.basePath,
      contract: config.contract,
      version: config.bffVersion,
    },
    features: [...config.features],
    lines: hostLines(),
    pairingUrls: pairingUrls(ctx, config, hostLines),
    ticketTtlMs: TICKET_TTL_MS,
    ingress: { enabled: config.ingress.enabled, host: config.ingress.host, port: config.ingress.port },
    cloudflare: {
      enabled: config.cloudflare.enabled,
      mode: config.cloudflare.mode,
      ...(config.cloudflare.mode === 'named' && config.cloudflare.hostname !== ''
        ? { hostname: config.cloudflare.hostname }
        : {}),
    },
    rtc: { enabled: config.rtc.enabled },
    discovery: { enabled: config.discovery.enabled },
    scopes: [...SCOPES],
  }
}

/**
 * Build the request handler shared by tests and route registration.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./index.js').normalizeConfig>} config - normalized config.
 * @param {() => object[]} hostLines - runtime host lines.
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>} panel handler.
 */
export function panelHandler(ctx, config, hostLines) {
  return async (req, res) => {
    const respond = (status, body) => sendJson(res, status, body, RESPONSE_HEADERS)
    const fail = (status, code, message, options) => sendError(res, status, code, message, {
      ...options,
      headers: { ...RESPONSE_HEADERS, ...(options?.headers ?? {}) },
    })

    if (!localPanelAllowed(req)) {
      fail(403, 'forbidden', '仅允许从本机或受信任的本地界面访问移动网关面板')
      return
    }

    const pathname = new URL(req.url ?? '/', 'http://gateway.invalid').pathname
    const suffix = pathname.slice(PANEL_BASE.length)
    const method = req.method ?? 'GET'

    try {
      if (suffix === '/status' || suffix === '/status/') {
        if (method !== 'GET' && method !== 'HEAD') {
          methodNotAllowed(res, 'GET, HEAD')
          return
        }
        respond(200, panelStatus(ctx, config, hostLines))
        return
      }

      if (suffix === '/pairing' || suffix === '/pairing/') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        if (!isJsonContentType(req)) {
          fail(415, 'invalid-argument', '配对请求必须使用 application/json')
          return
        }
        const parsed = await readJsonObject(req, true)
        if (!parsed.ok) {
          fail(parsed.status, 'invalid-argument', parsed.message)
          return
        }
        const urls = pairingUrls(ctx, config, hostLines)
        const name = config.instanceName === '' ? undefined : config.instanceName
        const issued = issuePairing({
          instanceId: config.instanceId,
          urls,
          ...(name === undefined ? {} : { name }),
        })
        const qrSvg = await QRCode.toString(issued.uri, {
          type: 'svg',
          margin: 1,
          width: 240,
          errorCorrectionLevel: 'M',
        })
        appendAudit({
          action: 'pairing-issue',
          targetId: config.instanceId,
          result: 'ok',
        })
        respond(200, {
          ok: true,
          uri: issued.uri,
          qrSvg,
          expiresAt: issued.expiresAt,
          ttlMs: TICKET_TTL_MS,
          instanceId: config.instanceId,
          ...(name === undefined ? {} : { name }),
          urls,
        })
        return
      }

      if (suffix === '/devices' || suffix === '/devices/') {
        if (method !== 'GET' && method !== 'HEAD') {
          methodNotAllowed(res, 'GET, HEAD')
          return
        }
        const store = new DeviceStore()
        respond(200, {
          ok: true,
          now: Date.now(),
          scopes: [...SCOPES],
          devices: store.list().map(publicDevice),
        })
        return
      }

      if (suffix.startsWith('/devices/')) {
        let deviceId
        try {
          deviceId = decodeURIComponent(suffix.slice('/devices/'.length))
        } catch {
          fail(400, 'invalid-argument', '设备 id 不合法')
          return
        }
        if (!DEVICE_ID_RE.test(deviceId)) {
          fail(404, 'not-found', '设备不存在')
          return
        }
        const store = new DeviceStore()

        if (method === 'PATCH') {
          if (!isJsonContentType(req)) {
            fail(415, 'invalid-argument', '设备修改必须使用 application/json')
            return
          }
          const parsed = await readJsonObject(req, false)
          if (!parsed.ok) {
            fail(parsed.status, 'invalid-argument', parsed.message)
            return
          }
          const body = parsed.value
          const patch = {}
          if (body.name !== undefined) {
            if (typeof body.name !== 'string' || body.name.trim() === '' || body.name.length > 64) {
              fail(400, 'invalid-argument', '设备名必须是 1–64 个字符')
              return
            }
            patch.name = body.name.trim()
          }
          if (body.scope !== undefined) {
            if (typeof body.scope !== 'string' || !SCOPES.includes(body.scope)) {
              fail(400, 'invalid-argument', `scope 必须是 ${SCOPES.join(' / ')}`)
              return
            }
            patch.scope = body.scope
          }
          if (Object.keys(patch).length === 0) {
            fail(400, 'invalid-argument', '至少需要提供 name 或 scope')
            return
          }
          const updated = store.update(deviceId, patch)
          if (!updated) {
            fail(404, 'not-found', '设备不存在')
            return
          }
          if (patch.name !== undefined) {
            appendAudit({
              action: 'device-rename',
              targetId: deviceId,
              result: 'ok',
            })
          }
          if (patch.scope !== undefined) {
            appendAudit({
              action: 'device-scope',
              targetId: deviceId,
              result: 'ok',
            })
          }
          respond(200, { ok: true, device: publicDevice(updated) })
          return
        }

        if (method === 'DELETE') {
          if (!store.remove(deviceId)) {
            fail(404, 'not-found', '设备不存在')
            return
          }
          dropDeviceStreams(deviceId)
          appendAudit({
            action: 'device-revoke',
            targetId: deviceId,
            result: 'ok',
          })
          respond(200, { ok: true, removed: true, deviceId })
          return
        }

        methodNotAllowed(res, 'PATCH, DELETE')
        return
      }

      fail(404, 'not-found', 'panel route not found')
    } catch (error) {
      fail(500, 'host-error', error instanceof Error ? error.message : 'internal error', { retryable: true })
    }
  }
}

/**
 * Register the panel route. `anonymous` because desktop browser sessions and
 * the desktop shell do not share mobile device credentials; local-only guards
 * run inside the handler before any state is read.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./index.js').normalizeConfig>} config - normalized config.
 * @param {{ hostLines?: () => object[] }} [options] - runtime facts.
 * @returns {void}
 */
export function registerPanelRoutes(ctx, config, options = {}) {
  const hostLines = typeof options.hostLines === 'function' ? options.hostLines : () => []
  const handler = panelHandler(ctx, config, hostLines)
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PANEL_BASE,
    auth: 'anonymous',
    handler,
  }))
}
