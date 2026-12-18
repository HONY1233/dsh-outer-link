/**
 * BFF privileged method endpoints (supplement §8 / M5-05).
 *
 * Each endpoint maps to one fixed official method anchor; no endpoint invents
 * a synonym method and `llm.balance` is never revived (balance is a BFF
 * snapshot projection). Three tiers are enforced by `privileged.js`: readonly
 * viewer+, interactive/protected admin + six-step + confirmation + requestId +
 * audit. Audit records only method/tier/operation/requestId, never payloads.
 * @module dsh-mobile-v1/privileged-bff
 */
import request from './vendor/e2ee-request.cjs'

import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { checkPrivilegedCall, derivePrivilegedStates } from './privileged.js'
import { SCOPES, scopeAllows } from './store.js'

const { readRawBody } = request
const MAX_BODY = 64 * 1024

/** Fixed endpoint -> official method mapping. */
export const PRIVILEGED_ENDPOINTS = Object.freeze([
  Object.freeze({ method: 'GET', path: 'providers', official: 'llm.listProviders', tier: 'readonly' }),
  Object.freeze({ method: 'GET', path: 'providers/configurable', official: 'llm.listConfigurableProviders', tier: 'readonly' }),
  Object.freeze({ method: 'GET', path: 'models/discover', official: 'llm.discoverModels', tier: 'readonly' }),
  Object.freeze({ method: 'GET', path: 'presets/read', official: 'agentPreset.read', tier: 'readonly' }),
  Object.freeze({ method: 'GET', path: 'settings/read', official: 'settings.read', tier: 'readonly' }),
  Object.freeze({ method: 'POST', path: 'pick-directory', official: 'host.pickDirectory', tier: 'interactive' }),
  Object.freeze({ method: 'POST', path: 'open-path', official: 'host.openPath', tier: 'interactive' }),
  Object.freeze({ method: 'POST', path: 'presets/copy', official: 'agentPreset.copy', tier: 'interactive' }),
  Object.freeze({ method: 'POST', path: 'presets/open-document', official: 'agentPreset.openDocument', tier: 'interactive' }),
  Object.freeze({ method: 'POST', path: 'presets/remove', official: 'agentPreset.remove', tier: 'interactive' }),
  Object.freeze({ method: 'POST', path: 'credentials/write', official: 'credentials.set', tier: 'protected' }),
  Object.freeze({ method: 'POST', path: 'settings/write', official: 'settings.set', tier: 'protected' }),
])

function badSettingsPayload(message) {
  const error = new Error(message)
  error.status = 400
  error.code = 'invalid-argument'
  return error
}

/** Validate the `settings.set` protected BFF payload before it reaches `settings/mutate`. */
function normalizeSettingsSetPayload(payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw badSettingsPayload('设置写入请求体必须是对象')
  }
  const ns = typeof payload.ns === 'string' ? payload.ns.trim() : ''
  if (ns === '' || ns.length > 128) throw badSettingsPayload('需要有效的设置命名空间 ns')
  if (!Array.isArray(payload.ops) || payload.ops.length === 0 || payload.ops.length > 64) {
    throw badSettingsPayload('ops 必须是 1–64 条操作')
  }
  const ops = payload.ops.map((item) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw badSettingsPayload('每条设置操作必须是对象')
    }
    if (item.op !== 'set' && item.op !== 'unset') throw badSettingsPayload('操作只能是 set 或 unset')
    if (!Array.isArray(item.path) || item.path.length === 0 || item.path.length > 32) {
      throw badSettingsPayload('path 必须是 1–32 段字符串')
    }
    const path = item.path.map((part) => {
      if (typeof part !== 'string' || part === '' || part.length > 128) {
        throw badSettingsPayload('path 段必须是非空短字符串')
      }
      return part
    })
    if (item.op === 'set' && !Object.hasOwn(item, 'value')) {
      throw badSettingsPayload('set 操作需要 value')
    }
    return {
      op: item.op,
      path,
      ...(Object.hasOwn(item, 'value') ? { value: item.value } : {}),
    }
  })
  let expectedRevision
  if (payload.expectedRevision !== undefined && payload.expectedRevision !== null) {
    if (!Number.isSafeInteger(payload.expectedRevision) || payload.expectedRevision < 0) {
      throw badSettingsPayload('expectedRevision 必须是非负整数')
    }
    expectedRevision = payload.expectedRevision
  }
  return {
    ns,
    ops,
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
  }
}

/**
 * Build safe gateway-backed handlers for the privileged methods whose official
 * wire shape is already pinned by the legacy host bridge. Methods not in this
 * list stay absent instead of guessing an unknown Host signature; writes still
 * pass through the BFF's admin + six-step + confirmation + requestId + audit gate.
 * @param {object} ctx - plugin context.
 * @param {{ timeoutMs?: number }} [options] - call options.
 * @returns {Record<string, (payload: unknown, context: { method: string, requestId?: string }) => Promise<unknown>>} method handlers.
 */
export function createGatewayPrivilegedMethods(ctx, options = {}) {
  let gateway = null
  try {
    gateway = ctx && typeof ctx.get === 'function' ? ctx.get('typertGateway') : null
  } catch {
    gateway = null
  }
  if (!gateway || typeof gateway.invoke !== 'function') return {}
  let peer = null
  try {
    peer = ctx.get('connection')?.browserPeer ?? null
  } catch {
    peer = null
  }
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 15_000
  const invoke = (namespace, method, args) => gateway.invoke({
    namespace,
    method,
    args,
    signal: AbortSignal.timeout(timeoutMs),
    ...(peer && typeof peer === 'object' ? { peer } : {}),
  })
  return {
    'llm.listProviders': () => invoke('llm', 'listProviders', {}),
    'agentPreset.read': (payload) => invoke('agentPresets', 'read', {
      agentPreset: payload && typeof payload === 'object' ? payload.agentPreset : undefined,
    }),
    'settings.read': () => invoke('settings', 'describe', {}),
    'settings.set': async (payload) => invoke('settings', 'mutate', normalizeSettingsSetPayload(payload)),
  }
}

function hostSupportsFor(methods) {
  const supports = {}
  for (const method of Object.keys(methods)) {
    if (typeof methods[method] === 'function') supports[method] = true
  }
  if (Object.keys(methods).some((key) => key.startsWith('credentials.'))) supports['credentials.*'] = true
  if (Object.keys(methods).some((key) => key.startsWith('settings.'))) supports['settings.*'] = true
  return supports
}

/**
 * Create the privileged BFF service.
 * @param {{
 *   methods?: Record<string, (payload: unknown, context: { method: string, requestId?: string }) => unknown|Promise<unknown>>,
 *   audit?: (record: object) => void,
 *   gate?: { executeWrite: Function } | null,
 *   balanceSnapshot?: () => object | null,
 *   phase?: () => string,
 * }} [options] - service options.
 * @returns {{
 *   call: (input: { method: string, payload?: unknown, actor?: object, confirmed?: boolean }) => Promise<{ ok: true, value: unknown, replayed?: boolean } | { ok: false, status: number, code: string, message: string }>,
 *   privilegedStates: (actor?: { scope?: string }) => object,
 *   list: () => object[],
 * }} service.
 */
export function createPrivilegedBff(options = {}) {
  const methods = {}
  for (const [name, handler] of Object.entries(options.methods ?? {})) {
    if (typeof handler === 'function') methods[name] = handler
  }
  const audit = typeof options.audit === 'function' ? options.audit : () => {}
  const gate = options.gate ?? null
  const balanceSnapshot = typeof options.balanceSnapshot === 'function' ? options.balanceSnapshot : () => null
  const phase = typeof options.phase === 'function' ? options.phase : undefined

  async function execute(input, method) {
    const handler = methods[method]
    if (typeof handler !== 'function') {
      return { ok: false, status: 404, code: 'not-found', message: '宿主未提供该方法' }
    }
    try {
      const value = await handler(input.payload, { method, requestId: input.actor?.requestId })
      return { ok: true, value }
    } catch (error) {
      return {
        ok: false,
        status: Number.isInteger(error?.status) ? error.status : 503,
        code: typeof error?.code === 'string' ? error.code : 'host-error',
        message: '宿主方法执行失败',
      }
    }
  }

  async function call(input = {}) {
    const method = typeof input.method === 'string' ? input.method : ''
    const actor = { ...(input.actor ?? {}) }
    if (input.confirmed === true) actor.confirmed = true
    if (phase !== undefined && actor.phase === undefined) actor.phase = phase()
    const classification = (() => {
      try { return checkPrivilegedCall({ method, actor, audit, hostSupports: true }) } catch {
        return { ok: false, status: 400, code: 'bad-request', message: '无效的方法名' }
      }
    })()
    if (!classification.ok) {
      return {
        ok: false,
        status: classification.status ?? 403,
        code: classification.code ?? 'SCOPE_DENIED',
        // Never expose details/payload; keep the public message fixed.
        message: classification.code === 'UNAUTHORIZED' ? '需要完成 6 步验签' : classification.code === 'ACTIVATING' ? '宿主正在切换实现，请复用同一 requestId 重试' : '权限不足或参数无效',
      }
    }
    if (classification.write === true && gate !== null) {
      const outcome = await gate.executeWrite({
        kind: 'admin',
        requestId: `${method}:${actor.requestId}`,
        run: () => execute(input, method),
      })
      if (!outcome.ok) {
        return {
          ok: false,
          status: outcome.status,
          code: outcome.code,
          message: outcome.status === 503 ? '宿主正在切换实现，请复用同一 requestId 重试' : '参数无效',
        }
      }
      if (outcome.replayed) return { ok: true, value: outcome.value.value, replayed: true }
      if (outcome.value.ok === false) return outcome.value
      return { ok: true, value: outcome.value.value, replayed: false }
    }
    return execute(input, method)
  }

  return {
    call,
    privilegedStates: (actor = {}) => derivePrivilegedStates({ scope: actor.scope ?? 'viewer', hostSupports: hostSupportsFor(methods) }),
    list: () => PRIVILEGED_ENDPOINTS.map((entry) => ({ ...entry })),
    balance: () => {
      const snapshot = balanceSnapshot()
      const supported = snapshot !== null && snapshot !== undefined
      return { ok: true, supported, snapshot: supported ? snapshot : null }
    },
  }
}

/**
 * Register `/privileged/*` routes on the guarded v1 context.
 * @param {import('@deepseek-ai/cordis').Context} ctx - guarded context.
 * @param {{ basePath: string }} config - normalized config.
 * @param {ReturnType<typeof createPrivilegedBff>} service - privileged service.
 * @param {{ verifySixStep?: (req: object, auth: object) => boolean|Promise<boolean> }} [options] - request hooks.
 * @returns {void}
 */
export function registerPrivilegedRoutes(ctx, config, service, options = {}) {
  const base = config.basePath
  const verifySixStep = typeof options.verifySixStep === 'function' ? options.verifySixStep : async () => false

  const route = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const suffix = url.pathname.slice(`${base}/privileged`.length)
    let raw
    if (req.method === 'POST') {
      try {
        raw = await readRawBody(req, MAX_BODY)
      } catch {
        sendError(res, 413, 'invalid-argument', '请求体过大')
        return
      }
    }
    const auth = authenticate(req, raw)
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return
    }

    if (suffix === '/balance' && (req.method === 'GET' || req.method === 'HEAD')) {
      reply(req, res, auth, service.balance(), sendJson)
      return
    }

    const relative = suffix.startsWith('/') ? suffix.slice(1) : null
    const entry = PRIVILEGED_ENDPOINTS.find((item) => item.path === relative)
    if (!entry) {
      sendError(res, 404, 'not-found', '特权端点不存在')
      return
    }
    if (req.method !== entry.method) {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: entry.method } })
      return
    }
    if (!scopeAllows(auth.device, entry.tier === 'readonly' ? 'viewer' : 'admin')) {
      sendError(res, 403, 'SCOPE_DENIED', '权限不足')
      return
    }
    const queryPayload = {}
    if (req.method === 'GET' || req.method === 'HEAD') {
      for (const [key, value] of url.searchParams.entries()) {
        if (value !== '') queryPayload[key] = value
      }
    }
    const body = {
      ...queryPayload,
      ...(auth.body && typeof auth.body === 'object' && !Array.isArray(auth.body) ? auth.body : {}),
    }
    const headerRequestId = req.headers?.['x-request-id'] ?? req.headers?.['idempotency-key']
    const requestId = typeof body.requestId === 'string' && body.requestId !== ''
      ? body.requestId
      : typeof headerRequestId === 'string' ? headerRequestId : undefined
    const actor = {
      scope: auth.device.scope,
      sixStepVerified: entry.tier === 'readonly' ? false : await verifySixStep(req, auth),
      confirmed: body.confirmed === true,
      ...(requestId === undefined ? {} : { requestId }),
    }
    const payload = { ...body }
    delete payload.confirmed
    delete payload.requestId
    const result = await service.call({ method: entry.official, payload, actor, confirmed: actor.confirmed })
    if (!result.ok) {
      sendError(res, result.status, result.code, result.message, result.code === 'ACTIVATING' ? { retryable: true, details: { reuseRequestId: true } } : {})
      return
    }
    reply(req, res, auth, { ok: true, ...(result.replayed === true ? { replayed: true } : {}), value: result.value }, sendJson)
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: `${base}/privileged`,
    auth: 'anonymous',
    handler: route,
  }))
}
