/**
 * HTTP routes for the v1 contract.
 *
 * Public: health, capabilities, pair/claim. Device routes authenticate the
 * caller inside the handler because the gateway owns device credentials, not
 * the browser Peer model; admission is therefore `anonymous` and the Host's
 * source checks still apply before dispatch.
 * @module dsh-mobile-v1/routes
 */
import request from './vendor/e2ee-request.cjs'

import { replayableWrite, requestIdFromRequest, sharedActivationGate } from './activation-gate.js'
import { authenticate, reply } from './auth.js'
import { createFeatureEndpointGate } from './capability-gates.js'
import { advertisedFeatures } from './features.js'
import { buildCapabilitiesDiagnostics } from './diagnostics.js'
import { deriveSurfaceStates } from './surface-states.js'
import { createGatewayPrivilegedMethods, createPrivilegedBff, registerPrivilegedRoutes } from './privileged-bff.js'
import { privilegedSurfacesState } from './privileged.js'
import { sendError, sendJson } from './http.js'
import { registerCommandRoutes } from './commands.js'
import { registerFeedbackRoutes } from './feedback.js'
import { registerRuntimePanelRoutes } from './runtime-panels.js'
import { registerReferenceRoutes } from './references.js'
import { registerScheduleRoutes } from './schedule.js'
import { registerPermissionPresetRoutes } from './permission-presets.js'
import { createTransferService, registerFileRoutes } from './files.js'
import { registerInteractionRoutes } from './interactions.js'
import { claimPairing } from './pairing.js'
import { consumeTicket } from './store.js'
import { registerPluginRoutes } from './plugins.js'
import { registerSessionRoutes, dropDeviceStreams } from './sessions.js'
import { registerWorkspaceRoutes } from './workspaces.js'
import { DeviceStore, SCOPES, scopeAllows } from './store.js'
import { checkBindHost, evaluateRequestTrust, normalizeTrustedHosts } from './trust-fence.js'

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
 * Build the trust-fence policy shared by every v1 route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./index.js').normalizeConfig>} config - normalized config.
 * @param {{ trustedHosts?: unknown, bindHost?: unknown, allowLoopback?: boolean, scheme?: string }} options - test overrides.
 * @returns {{ trustedHosts: string[], allowLoopback: boolean, bindHost?: string, scheme?: 'http'|'https' }} policy.
 */
function createTrustPolicy(ctx, config, options) {
  const trustedHosts = normalizeTrustedHosts(options.trustedHosts ?? config.trustedHosts ?? [])
  let bindHost
  if (typeof options.bindHost === 'string' && options.bindHost !== '') {
    bindHost = options.bindHost
  } else if (typeof ctx.webServer?.host === 'string') {
    const checked = checkBindHost(ctx.webServer.host)
    if (checked.ok) bindHost = checked.host
  }
  return {
    trustedHosts,
    allowLoopback: options.allowLoopback !== false,
    ...(bindHost === undefined ? {} : { bindHost }),
    ...(options.scheme === 'https' || options.scheme === 'http' ? { scheme: options.scheme } : {}),
  }
}

/**
 * Classify one write request in the activation window. Approvals and chunked
 * upload continuations stay allowed; management/admin mutations yield 503.
 * @param {string} base - route base path.
 * @param {string} pathname - request pathname.
 * @param {string} method - HTTP method.
 * @returns {'approval'|'chunk'|'management'|'admin'|null} write kind, or null for reads/unclassified paths.
 */
function classifyActivationWrite(base, pathname, method) {
  const verb = typeof method === 'string' ? method.toUpperCase() : 'GET'
  if (!['POST', 'PATCH', 'DELETE', 'PUT'].includes(verb)) return null
  if (!pathname.startsWith(`${base}/`)) return null
  const suffix = pathname.slice(base.length)
  if (/^\/approvals(?:\/|$)/.test(suffix) || /^\/questions(?:\/|$)/.test(suffix)) return 'approval'
  if (/^\/sessions\/[^/]+\/(?:upload|attach-workspace|attachment)$/.test(suffix)) return 'chunk'
  if (/^\/files\/(?:chunks|complete)(?:\/|$)/.test(suffix)) return 'chunk'
  if (suffix === '/pair/claim') return 'management'
  if (suffix === '/session/goal') return 'admin'
  if (/^\/feedback(?:\/|$)/.test(suffix)) return 'admin'
  if (/^\/schedule(?:\/|$)/.test(suffix)) return 'admin'
  if (/^\/devices(?:\/|$)/.test(suffix)) return 'admin'
  if (/^\/plugins(?:\/|$)/.test(suffix)) return 'admin'
  if (/^\/sessions\/?$/.test(suffix)) return 'admin'
  if (/^\/sessions(?:\/|$)/.test(suffix)) return 'management'
  return null
}

/**
 * Proxy a Cordis context so every route registration wraps its handler with
 * the request policy chain (trust fence, capability endpoint gate, activation
 * window write gate), including routes registered by submodules.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {(handler: Function, route: object) => Function} wrapHandler - policy wrapper.
 * @returns {import('@deepseek-ai/cordis').Context} context with guarded webServer.register.
 */
function createGuardedContext(ctx, wrapHandler) {
  return new Proxy(ctx, {
    get(target, property, receiver) {
      if (property === 'webServer' && target.webServer && typeof target.webServer === 'object') {
        return new Proxy(target.webServer, {
          get(server, key) {
            if (key === 'register') {
              return (route) => {
                if (!route || typeof route !== 'object' || typeof route.handler !== 'function') {
                  return server.register(route)
                }
                return server.register({ ...route, handler: wrapHandler(route.handler, route) })
              }
            }
            const value = Reflect.get(server, key, server)
            return typeof value === 'function' ? value.bind(server) : value
          },
        })
      }
      const value = Reflect.get(target, property, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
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
  const trustPolicy = createTrustPolicy(ctx, config, options)
  const featureGate = createFeatureEndpointGate(config.features ?? [], { basePath: base })
  const activationGate = options.activationGate ?? sharedActivationGate()
  const enforcePolicies = (handler) => async (req, res) => {
    const decision = evaluateRequestTrust(req, trustPolicy)
    if (!decision.ok) {
      sendError(res, 403, decision.code ?? 'FORBIDDEN_ORIGIN', '来源不可信')
      return
    }
    let pathname
    try {
      pathname = new URL(req.url ?? '/', 'http://gateway.invalid').pathname
    } catch {
      pathname = ''
    }
    const capability = featureGate.check({ path: pathname, method: req.method ?? 'GET' })
    if (!capability.ok) {
      sendError(res, capability.status, capability.code, capability.message, {
        retryable: false,
        details: { missing: capability.missing },
      })
      return
    }
    if (typeof activationGate?.state === 'function' && activationGate.state() === 'activating') {
      const kind = classifyActivationWrite(base, pathname, req.method ?? 'GET')
      if (kind === 'management' || kind === 'admin') {
        const header = req.headers?.['x-request-id'] ?? req.headers?.['idempotency-key']
        const requestId = typeof header === 'string' && header !== '' ? header : 'activation-probe'
        const checked = activationGate.checkWrite({ kind, requestId })
        if (!checked.ok) {
          sendError(res, checked.status, checked.code, '宿主正在切换实现，请复用同一 requestId 重试', {
            retryable: checked.retryable === true,
            details: { reuseRequestId: checked.reuseRequestId === true },
          })
          return
        }
      }
    }
    return handler(req, res)
  }
  const guarded = createGuardedContext(ctx, enforcePolicies)
  const privilegedService = options.privilegedService ?? createPrivilegedBff({
    methods: {
      ...createGatewayPrivilegedMethods(ctx),
      ...(options.privilegedMethods ?? {}),
    },
    ...(typeof options.privilegedAudit === 'function' ? { audit: options.privilegedAudit } : {}),
    ...(typeof options.privilegedBalanceSnapshot === 'function' ? { balanceSnapshot: options.privilegedBalanceSnapshot } : {}),
  })
  const privilegedBase = privilegedService.privilegedStates({ scope: 'viewer' })

  const health = guard((_req, res) => {
    sendJson(res, 200, { ok: true, service: 'dsh-mobile', version: config.bffVersion, time: Date.now() })
  })

  const capabilities = guard((_req, res) => {
    const lines = hostLines()
    const diagnostics = { ...(options.diagnostics ?? {}) }
    const overrides = options.diagnostics?.privilegedStates
    const privilegedStates = overrides && typeof overrides === 'object'
      ? {
        readonly: { ...privilegedBase.readonly, ...(overrides.readonly ?? {}) },
        interactive: { ...privilegedBase.interactive, ...(overrides.interactive ?? {}) },
        protected: { ...privilegedBase.protected, ...(overrides.protected ?? {}) },
      }
      : privilegedBase
    diagnostics.privilegedStates = privilegedStates
    diagnostics.surfaceStates = {
      ...deriveSurfaceStates(ctx),
      privilegedSurfaces: privilegedSurfacesState(privilegedStates),
      ...(options.diagnostics?.surfaceStates ?? {}),
    }
    if (typeof options.linesRevision === 'function') {
      const revision = options.linesRevision()
      if (Number.isSafeInteger(revision) && revision >= 0) diagnostics.linesRevision = revision
    }
    sendJson(res, 200, {
      proto: 1,
      contract: config.contract,
      minApp: 0,
      features: advertisedFeatures(config),
      limits: { ...config.limits },
      ...buildCapabilitiesDiagnostics(diagnostics),
      host: {
        instanceId: config.instanceId,
        ...(config.instanceName === '' ? {} : { name: config.instanceName }),
      },
      bff: { version: config.bffVersion },
      // Legacy shells without dshMobileTransportExtraLines rebuild doors per
      // generation; clients/operators should know continuity needs a restart.
      ...(options.restartRequiredForContinuity === true ? { restartRequiredForContinuity: true } : {}),
      // Opt-in desktop Web UI surface for the experimental WebView panel.
      // Empty means the phone hides the entry; no loopback is derived here.
      ...(typeof config.webUi?.url === 'string' && config.webUi.url !== ''
        ? { webUi: { url: config.webUi.url } }
        : {}),
      // Runtime facts from the host (lan/tailnet/Cloudflare/provider channels);
      // the phone treats source="host" lines as read-only and never sends them back.
      lines,
    })
  })

  const connection = guard(async (req, res) => {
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

  const rehandshake = guard(async (req, res) => {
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
      // Renaming your own device is self-service; anything else, including any
      // scope change, needs an admin device.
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
      const write = await replayableWrite(activationGate, {
        kind: 'admin',
        requestId: requestIdFromRequest(req, auth.body),
        run: () => {
          const updated = store.update(deviceId, patch)
          if (!updated) {
            const failure = new Error('device not found')
            failure.failure = { ok: false, status: 404, code: 'not-found', message: '设备不存在' }
            throw failure
          }
          const row = store.list(auth.device.deviceId).find((item) => item.deviceId === deviceId)
          return { device: row }
        },
      })
      if (!write.ok) {
        sendError(res, write.status, write.code, write.message ?? '激活窗口写失败', {
          ...(write.retryable === undefined ? {} : { retryable: write.retryable }),
          ...(write.reuseRequestId === true ? { details: { reuseRequestId: true } } : {}),
        })
        return
      }
      reply(req, res, auth, { ok: true, device: write.value.device, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
      return
    }

    if (req.method === 'DELETE') {
      if (!scopeAllows(auth.device, 'admin') && deviceId !== auth.device.deviceId) {
        sendError(res, 403, 'scope-denied', '需要管理员设备才能撤销其它设备')
        return
      }
      const write = await replayableWrite(activationGate, {
        kind: 'admin',
        requestId: requestIdFromRequest(req, auth.body),
        run: () => {
          if (!store.remove(deviceId)) {
            const failure = new Error('device not found')
            failure.failure = { ok: false, status: 404, code: 'not-found', message: '设备不存在' }
            throw failure
          }
          // Revocation invalidates unused pairing codes as well as the device's
          // credential; regeneration later does not affect other paired devices.
          consumeTicket()
          // A revoked device must lose its live SSE immediately, not on the next
          // request it happens to make.
          dropDeviceStreams(deviceId)
          return { revoked: true }
        },
      })
      if (!write.ok) {
        sendError(res, write.status, write.code, write.message ?? '激活窗口写失败', {
          ...(write.retryable === undefined ? {} : { retryable: write.retryable }),
          ...(write.reuseRequestId === true ? { details: { reuseRequestId: true } } : {}),
        })
        return
      }
      reply(req, res, auth, { ok: true, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
      return
    }

    methodNotAllowed(res, 'GET, PATCH, DELETE')
  }, 'GET, HEAD, PATCH, DELETE')

  guarded.effect(() => guarded.webServer.register({
    kind: 'exact',
    path: `${base}/health`,
    auth: 'anonymous',
    handler: health,
  }))
  guarded.effect(() => guarded.webServer.register({
    kind: 'exact',
    path: `${base}/capabilities`,
    auth: 'anonymous',
    handler: capabilities,
  }))
  guarded.effect(() => guarded.webServer.register({
    kind: 'exact',
    path: `${base}/connection`,
    auth: 'anonymous',
    handler: connection,
  }))
  guarded.effect(() => guarded.webServer.register({
    kind: 'exact',
    path: `${base}/connection/rehandshake`,
    auth: 'anonymous',
    handler: rehandshake,
  }))
  guarded.effect(() => guarded.webServer.register({
    kind: 'exact',
    path: `${base}/pair/claim`,
    auth: 'anonymous',
    handler: claim,
  }))
  guarded.effect(() => guarded.webServer.register({
    kind: 'prefix',
    path: `${base}/devices`,
    auth: 'anonymous',
    handler: devices,
  }))

  const transferService = createTransferService()
  registerSessionRoutes(guarded, config, { activationGate, transferService })
  registerCommandRoutes(guarded, config)
  registerFeedbackRoutes(guarded, config)
  registerRuntimePanelRoutes(guarded, config)
  registerReferenceRoutes(guarded, config)
  registerScheduleRoutes(guarded, config)
  registerPermissionPresetRoutes(guarded, config)
  registerPrivilegedRoutes(guarded, config, privilegedService, {
    ...(typeof options.verifySixStep === 'function' ? { verifySixStep: options.verifySixStep } : {}),
  })
  registerWorkspaceRoutes(guarded, config, { activationGate })
  registerFileRoutes(guarded, config, { service: transferService })
  registerPluginRoutes(guarded, config)
  registerInteractionRoutes(guarded, config, {
    answererState: options.diagnostics?.answererState === 'available' ? 'available' : 'stub',
  })
}
