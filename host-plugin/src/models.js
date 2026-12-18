/**
 * Model catalog reads across host generations.
 *
 * Old hosts expose `apiProxy.sessions.models`; DeepSeek Harness 0.2.3 removed that service
 * and serves the catalog through `typertGateway` (`models.catalog`, with
 * `session.modelCatalog` as the older name). The per-session selection lives in
 * the `modelSelection` projection, not in the catalog. This module hides that
 * split behind one call.
 * @module dsh-mobile-gateway/models
 */

import { sanitizeModels } from './model-catalog.js'

/**
 * @param {unknown} value - raw selection.
 * @param {string[]} keys - fields to keep.
 * @returns {Record<string, string>|null} a complete selection, or null.
 */
function pickSelection(value, keys = ['provider', 'model', 'reasoningEffort']) {
  if (value === null || typeof value !== 'object') return null
  const out = {}
  for (const key of keys) {
    if (typeof value[key] === 'string' && value[key] !== '') out[key] = value[key]
  }
  return typeof out.provider === 'string' && typeof out.model === 'string' ? out : null
}

/**
 * @param {object} ctx - plugin context.
 * @param {string} name - service name.
 * @returns {any|null} the service, or null.
 */
function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

/**
 * Invoke one typert endpoint. The host reads `request.signal.aborted` without a
 * fallback, so every call carries a deadline.
 * @param {any} gateway - typertGateway service.
 * @param {string} namespace - remote namespace.
 * @param {string} method - method name.
 * @param {object} args - request arguments.
 * @returns {Promise<unknown>} the business value.
 */
async function invoke(gateway, namespace, method, args = {}, peer = null) {
  return gateway.invoke({
    namespace,
    method,
    args,
    signal: AbortSignal.timeout(15_000),
    ...(peer === null ? {} : { peer }),
  })
}

/**
 * The gateway requires a live peer scope. In-process callers speak for the
 * browser peer the web runtime exposed on `connection`.
 * @param {object} ctx - plugin context.
 * @returns {any|null} the peer, or null when the host has none.
 */
function peerOf(ctx) {
  try {
    return serviceOf(ctx, 'connection')?.browserPeer ?? null
  } catch {
    return null
  }
}

/**
 * Read the catalog and the session's effective selection.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @returns {Promise<object>} contract model fields, or a throwable failure.
 */
export async function readModels(ctx, sessionId) {
  const proxy = serviceOf(ctx, 'apiProxy')
  if (proxy !== null && typeof proxy.sessions?.models === 'function') {
    const response = await proxy.sessions.models({
      rpcId: 'mobile-v1',
      method: 'session.models',
      payload: { sessionId },
    })
    const result = response?.result
    if (result?.ok !== true) throw hostError(result?.error, '模型目录读取失败')
    return sanitizeModels(result.value)
  }

  const gateway = serviceOf(ctx, 'typertGateway')
  const peer = peerOf(ctx)
  if (gateway === null || typeof gateway.invoke !== 'function') {
    const error = new Error('宿主没有提供模型目录服务')
    error.code = 'models-unavailable'
    throw error
  }

  let catalog
  try {
    catalog = await invoke(gateway, 'models', 'catalog', {}, peer)
  } catch (error) {
    try {
      catalog = await invoke(gateway, 'session', 'modelCatalog', {}, peer)
    } catch {
      throw hostError(error, '模型目录读取失败')
    }
  }
  const source = catalog !== null && typeof catalog === 'object' ? catalog : {}
  const defaultModel = pickSelection(source.default)

  let sessionSelection = null
  if (typeof sessionId === 'string' && sessionId !== '') {
    try {
      const projections = await invoke(gateway, 'session', 'projections', { request: { sessionId } }, peer)
      const selection = projections?.values?.modelSelection
      if (selection !== null && typeof selection === 'object') {
        sessionSelection = pickSelection(selection.next) ?? pickSelection(selection.lastUsed)
      }
    } catch {
      // A missing projection is not an error: the session simply has no choice yet.
    }
  }

  const current = sessionSelection ?? defaultModel
  const routableProviders = Array.isArray(source.routableProviders) ? source.routableProviders : []
  return sanitizeModels({
    ...(current === null ? {} : { current }),
    ...(defaultModel === null ? {} : { defaultModel }),
    routable: current !== null && routableProviders.includes(current.provider),
    groups: Array.isArray(source.groups) ? source.groups : [],
    failures: Array.isArray(source.failures) ? source.failures : [],
  })
}

/**
 * Turn a host failure into an Error with a stable code.
 * @param {unknown} error - host error object.
 * @param {string} fallback - fallback message.
 * @returns {Error} the failure.
 */
function hostError(error, fallback) {
  const failure = new Error(typeof error?.message === 'string' ? error.message : fallback)
  if (typeof error?.code === 'string') failure.code = error.code
  return failure
}
