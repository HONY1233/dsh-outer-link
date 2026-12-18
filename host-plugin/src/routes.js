/**
 * HTTP routes for the v1 contract.
 *
 * Public: health, capabilities, pair/claim. Device routes authenticate the
 * caller inside the handler because the gateway owns device credentials, not
 * the browser Peer model; admission is therefore `anonymous` and the Host's
 * source checks still apply before dispatch.
 * @module dsh-mobile-gateway/routes
 */
import request from './vendor/e2ee-request.cjs'

import { appendAudit } from './audit.js'
import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { registerInteractionRoutes } from './interactions.js'
import { registerPanelRoutes } from './panel.js'
import { claimPairing } from './pairing.js'
import { registerPluginRoutes } from './plugins.js'
import { registerModeRoutes } from './modes.js'
import { registerSessionRoutes, dropDeviceStreams } from './sessions.js'
import { registerWorkspaceRoutes } from './workspaces.js'
import { DeviceStore, SCOPES, scopeAllows } from './store.js'

const { readRawBody } = request

/** Largest pairing request body; the sealed claim is a few hundred bytes. */
const MAX_PAIR_BODY = 64 * 1024
/** Largest device mutation body. */
const MAX_DEVICE_BODY = 16 * 1024
/** Pairing attempts allowed per source and instance inside one window. */
const PAIR_WINDOW_MS = 60_000
const PAIR_MAX_ATTEMPTS = 20
/** Recent pairing attempts; keyed by source address + instance id. */
const pairAttempts = new Map()

/**
 * Admit one pairing attempt.
 * @param {string} key - source + instance.
 * @param {number} [now] - clock for tests.
 * @returns {boolean} false when the window is exhausted.
 */
export function pairingAllowed(key, now = Date.now()) {
  const recent = (pairAttempts.get(key) ?? []).filter((at) => now - at < PAIR_WINDOW_MS)
  if (recent.length >= PAIR_MAX_ATTEMPTS) {
    pairAttempts.set(key, recent)
    return false
  }
  recent.push(now)
  pairAttempts.set(key, recent)
  if (pairAttempts.size > 1024) {
    for (const [candidate, times] of pairAttempts) {
      if (times.every((at) => now - at >= PAIR_WINDOW_MS)) pairAttempts.delete(candidate)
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
  sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: allow } })
}

/**
 * Read and parse a JSON body with a size limit.
 * @param {import('node:http').IncomingMessage} req - request to read.
 * @param {number} limit - maximum bytes.
 * @returns {Promise<{ ok: true, value: object } | { ok: false, status: number, message: string }>} parsed result.
 */
async function readJson(req, limit) {
  let raw
  try {
    raw = await readRawBody(req, limit)
  } catch {
    return { ok: false, status: 413, message: '请求体过大' }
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
 * Answer one route, guarding the method and containing handler failures.
 * @param {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void|Promise<void>} answer - route body.
 * @param {string} [allow] - permitted methods.
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>} wrapped handler.
 */
function guard(answer, allow = 'GET, HEAD') {
  return async (req, res) => {
    if (!allow.split(', ').includes(req.method ?? '')) {
      methodNotAllowed(res, allow)
      return
    }
    try {
      await answer(req, res)
    } catch (error) {
      sendError(res, 500, 'host-error', error instanceof Error ? error.message : 'internal error', { retryable: true })
    }
  }
}

/**
 * Register every v1 route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context owning the registrations.
 * @param {ReturnType<import('./index.js').normalizeConfig>} config - normalized config.
 * @returns {void}
 */
export function registerRoutes(ctx, config, options = {}) {
  const base = config.basePath
  const hostLines = typeof options.hostLines === 'function' ? options.hostLines : () => []

  const health = guard((_req, res) => {
    sendJson(res, 200, { ok: true, service: 'dsh-mobile', version: config.bffVersion, time: Date.now() })
  })

  const capabilities = guard((_req, res) => {
    sendJson(res, 200, {
      proto: 1,
      contract: config.contract,
      minApp: 0,
      features: [...config.features, ...(config.rtc?.enabled === true ? ['p2p'] : [])],
      limits: { ...config.limits },
      host: {
        instanceId: config.instanceId,
        ...(config.instanceName === '' ? {} : { name: config.instanceName }),
      },
      bff: { version: config.bffVersion },
      // Opt-in desktop Web UI surface for the experimental WebView panel.
      // Empty means the phone hides the entry; no loopback is derived here.
      ...(typeof config.webUi?.url === 'string' && config.webUi.url !== ''
        ? { webUi: { url: config.webUi.url } }
        : {}),
      // Runtime facts from the host (currently Cloudflare); the phone treats
      // source="host" lines as read-only and never sends them back.
      lines: hostLines(),
    })
  })

  const connection = guard((req, res) => {
    if (!config.features.includes('connectionSummary')) {
      sendError(res, 409, 'capability-disabled', '当前宿主未启用连接摘要能力')
      return
    }
    const auth = authenticate(req, Buffer.alloc(0))
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return
    }
    if (!scopeAllows(auth.device, 'viewer')) {
      sendError(res, 403, 'scope-denied', '这台设备不能探测连接')
      return
    }
    reply(req, res, auth, {
      ok: true,
      serverTime: Date.now(),
      scope: auth.device.scope,
      contract: config.contract,
    }, sendJson)
  })

  const rehandshake = guard((req, res) => {
    if (!config.features.includes('rehandshake')) {
      sendError(res, 409, 'capability-disabled', '当前宿主未启用重新握手能力')
      return
    }
    const auth = authenticate(req, Buffer.alloc(0))
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return
    }
    if (!scopeAllows(auth.device, 'viewer')) {
      sendError(res, 403, 'scope-denied', '这台设备不能重新握手')
      return
    }
    reply(req, res, auth, {
      ok: true,
      serverTime: Date.now(),
      scope: auth.device.scope,
      contract: config.contract,
    }, sendJson)
  }, 'POST')

  const claim = guard(async (req, res) => {
    const source = req.socket?.remoteAddress ?? 'unknown'
    if (!pairingAllowed(`${source}|${config.instanceId}`)) {
      sendError(res, 429, 'rate-limited', '配对请求过于频繁，请稍后再试', { retryable: true })
      return
    }
    const parsed = await readJson(req, MAX_PAIR_BODY)
    if (!parsed.ok) {
      sendError(res, parsed.status, 'invalid-argument', parsed.message)
      return
    }
    const body = parsed.value
    const result = claimPairing({
      instanceId: config.instanceId,
      sealed: typeof body.sealed === 'string' ? body.sealed : '',
      claimedInstanceId: typeof body.instanceId === 'string' ? body.instanceId : undefined,
    })
    if (!result.ok) {
      sendError(res, result.status, result.code, result.message)
      return
    }
    appendAudit({
      action: 'pair-claim',
      targetId: result.device?.deviceId,
      result: 'ok',
    })
    sendJson(res, 200, result.body)
  }, 'POST')

  const devices = guard(async (req, res) => {
    const store = new DeviceStore()
    const path = new URL(req.url ?? '/', 'http://gateway.invalid').pathname
    const suffix = path.slice(`${base}/devices`.length)
    const needsBody = req.method !== 'GET' && req.method !== 'HEAD'
    let raw
    if (needsBody) {
      try {
        raw = await readRawBody(req, MAX_DEVICE_BODY)
      } catch {
        sendError(res, 413, 'invalid-argument', '请求体过大')
        return
      }
    }

    const auth = authenticate(req, raw, store)
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return
    }

    if (suffix === '' || suffix === '/') {
      if (req.method !== 'GET') {
        methodNotAllowed(res, 'GET')
        return
      }
      if (!scopeAllows(auth.device, 'operator')) {
        sendError(res, 403, 'scope-denied', '这台设备只能查看，不能管理设备')
        return
      }
      reply(req, res, auth, { ok: true, items: store.list(auth.device.deviceId) }, sendJson)
      return
    }

    const deviceId = decodeURIComponent(suffix.slice(1))
    if (!/^dev_[0-9a-f]{16}$/.test(deviceId)) {
      sendError(res, 404, 'not-found', '设备不存在')
      return
    }

    if (req.method === 'PATCH') {
      const isSelf = deviceId === auth.device.deviceId
      const changesScope = auth.body.scope !== undefined
      // Every scope is read-only until operator; renaming your own device is
      // self-service from operator up, anything else needs admin.
      if (!scopeAllows(auth.device, 'operator')) {
        sendError(res, 403, 'scope-denied', '这台设备只能查看，不能管理设备')
        return
      }
      if (!scopeAllows(auth.device, 'admin') && (changesScope || !isSelf)) {
        sendError(res, 403, 'scope-denied', '需要管理员设备才能修改其它设备或权限')
        return
      }
      const patch = {}
      if (auth.body.name !== undefined) {
        if (typeof auth.body.name !== 'string' || auth.body.name.trim() === '' || auth.body.name.length > 64) {
          sendError(res, 400, 'invalid-argument', '设备名必须是 1–64 个字符')
          return
        }
        patch.name = auth.body.name.trim()
      }
      if (auth.body.scope !== undefined) {
        if (!SCOPES.includes(auth.body.scope)) {
          sendError(res, 400, 'invalid-argument', `scope 必须是 ${SCOPES.join(' / ')}`)
          return
        }
        if (deviceId === auth.device.deviceId && auth.body.scope !== auth.device.scope) {
          sendError(res, 400, 'invalid-argument', '不能修改自己设备的作用域')
          return
        }
        patch.scope = auth.body.scope
      }
      const updated = store.update(deviceId, patch)
      if (!updated) {
        sendError(res, 404, 'not-found', '设备不存在')
        return
      }
      if (patch.name !== undefined) {
        appendAudit({
          deviceId: auth.device.deviceId,
          action: 'device-rename',
          targetId: deviceId,
          result: 'ok',
        })
      }
      if (patch.scope !== undefined) {
        appendAudit({
          deviceId: auth.device.deviceId,
          action: 'device-scope',
          targetId: deviceId,
          result: 'ok',
        })
      }
      const row = store.list(auth.device.deviceId).find((item) => item.deviceId === deviceId)
      reply(req, res, auth, { ok: true, device: row }, sendJson)
      return
    }

    if (req.method === 'DELETE') {
      if (!scopeAllows(auth.device, 'operator')) {
        sendError(res, 403, 'scope-denied', '这台设备只能查看，不能管理设备')
        return
      }
      if (!scopeAllows(auth.device, 'admin') && deviceId !== auth.device.deviceId) {
        sendError(res, 403, 'scope-denied', '需要管理员设备才能撤销其它设备')
        return
      }
      if (!store.remove(deviceId)) {
        sendError(res, 404, 'not-found', '设备不存在')
        return
      }
      // A revoked device must lose its live SSE immediately, not on the next
      // request it happens to make.
      dropDeviceStreams(deviceId)
      appendAudit({
        deviceId: auth.device.deviceId,
        action: 'device-revoke',
        targetId: deviceId,
        result: 'ok',
      })
      reply(req, res, auth, { ok: true }, sendJson)
      return
    }

    methodNotAllowed(res, 'GET, PATCH, DELETE')
  }, 'GET, HEAD, PATCH, DELETE')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}/health`,
    auth: 'anonymous',
    handler: health,
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}/capabilities`,
    auth: 'anonymous',
    handler: capabilities,
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}/connection`,
    auth: 'anonymous',
    handler: connection,
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}/connection/rehandshake`,
    auth: 'anonymous',
    handler: rehandshake,
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}/pair/claim`,
    auth: 'anonymous',
    handler: claim,
  }))
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: `${base}/devices`,
    auth: 'anonymous',
    handler: devices,
  }))

  registerPanelRoutes(ctx, config, { hostLines })
  registerSessionRoutes(ctx, config)
  registerWorkspaceRoutes(ctx, config)
  registerPluginRoutes(ctx, config)
  registerModeRoutes(ctx, config)
  registerInteractionRoutes(ctx, config)
}
