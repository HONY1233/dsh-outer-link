/**
 * Read-only plugin inventory plus an admin-gated enable/disable switch.
 *
 * The phone never sees module paths, configuration or credentials: rows are
 * reduced to display fields and a coarse phase. Toggling a plugin reloads it on
 * the desktop Host, so it stays admin-only and refuses protected entries.
 * @module dsh-mobile-gateway/plugins
 */
import request from './vendor/e2ee-request.cjs'

import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

const { readRawBody } = request

/** Largest toggle body. */
const MAX_TOGGLE_BODY = 8 * 1024
/** Inventory cache lifetime; the refresh query bypasses it. */
const CACHE_MS = 30_000
/** Package names that host v2: standalone gateway and the fork it ships in. */
const GATEWAY_MODULES = ['dsh-mobile-gateway', 'dsh-outer-link']

/** @type {WeakMap<object, { at: number, body: object }>} */
const caches = new WeakMap()

/**
 * Resolve one localized display field to a single string.
 * @param {unknown} value - string or `{ en, 'zh-CN', ... }`.
 * @returns {string|undefined} display text.
 */
function localized(value) {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value
  if (value === null || typeof value !== 'object') return undefined
  const record = /** @type {Record<string, unknown>} */ (value)
  for (const key of ['zh-CN', 'zh', 'en']) {
    const text = record[key]
    if (typeof text === 'string' && text.trim() !== '') return text
  }
  for (const text of Object.values(record)) {
    if (typeof text === 'string' && text.trim() !== '') return text
  }
  return undefined
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @returns {object|null} the Host plugin manager service, when loaded.
 */
function managerOf(ctx) {
  try {
    return ctx.get('pluginManager') ?? null
  } catch {
    return null
  }
}

/**
 * Read the Host plugin inventory, reduced to display fields.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ refresh?: boolean }} [options] - bypass the short cache.
 * @returns {Promise<{ ok: true, unavailable: boolean, items: object[] }>} inventory.
 */
export async function readPlugins(ctx, options = {}) {
  const manager = managerOf(ctx)
  if (manager === null || typeof manager.listPlugins !== 'function') {
    return { ok: true, unavailable: true, items: [] }
  }
  const cached = caches.get(ctx)
  if (options.refresh !== true && cached !== undefined && Date.now() - cached.at < CACHE_MS) {
    return cached.body
  }
  const rows = await manager.listPlugins()
  const items = []
  for (const row of rows) {
    const title = localized(row.meta?.title)
    // Entries without display metadata are internal modules, not plugins.
    if (title === undefined) continue
    const icon = row.meta?.icon
    items.push({
      id: String(row.entryId),
      title,
      description: localized(row.meta?.description) ?? '',
      ...(typeof icon === 'string' && icon.startsWith('data:image/') ? { icon } : {}),
      enabled: row.enabled === true,
      phase: typeof row.fiberPhase === 'string' ? row.fiberPhase : null,
      readOnly: row.readOnlyReason !== undefined,
    })
  }
  const body = { ok: true, unavailable: false, items }
  caches.set(ctx, { at: Date.now(), body })
  return body
}

/**
 * Toggle one plugin entry. Protected entries, the gateway itself and entries
 * the Host reports as unaddressable are refused.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} id - entry id from the inventory.
 * @param {boolean} enabled - desired state.
 * @returns {Promise<{ ok: true, enabled: boolean }>} result.
 */
export async function setPluginEnabled(ctx, id, enabled) {
  const manager = managerOf(ctx)
  if (manager === null || typeof manager.setPluginEnabled !== 'function') {
    throw failure(503, 'plugin-manager-unavailable', '宿主没有加载插件管理服务', false)
  }
  const rows = await manager.listPlugins()
  const row = rows.find((item) => String(item.entryId) === id)
  if (row === undefined) throw failure(404, 'not-found', '插件不存在', false)
  if (row.readOnlyReason !== undefined) {
    throw failure(409, 'plugin-read-only', '这个插件只能由电脑端管理', false)
  }
  if (typeof row.moduleName === 'string' && GATEWAY_MODULES.some((name) => row.moduleName.includes(name))) {
    throw failure(409, 'plugin-protected', '不能关闭手机连接所在的插件', false)
  }
  await manager.setPluginEnabled(row.entryId, enabled)
  caches.delete(ctx)
  return { ok: true, enabled }
}

/**
 * @param {number} status - HTTP status.
 * @param {string} code - machine code.
 * @param {string} message - display message.
 * @param {boolean} retryable - whether the phone may retry.
 * @returns {Error & { status: number, code: string, retryable: boolean }} error.
 */
function failure(status, code, message, retryable) {
  const error = /** @type {Error & { status: number, code: string, retryable: boolean }} */ (
    new Error(message)
  )
  error.status = status
  error.code = code
  error.retryable = retryable
  return error
}

/**
 * Register `/plugins` on the Host web server.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ basePath: string }} config - route configuration.
 * @returns {void}
 */
export function registerPluginRoutes(ctx, config) {
  const base = config.basePath

  const route = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const suffix = url.pathname.slice(`${base}/plugins`.length)
    let raw
    if (req.method === 'POST') {
      try {
        raw = await readRawBody(req, MAX_TOGGLE_BODY)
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

    if (suffix === '' || suffix === '/') {
      if (req.method !== 'GET') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', {
          headers: { Allow: 'GET' },
        })
        return
      }
      if (!scopeAllows(auth.device, 'operator')) {
        sendError(res, 403, 'scope-denied', '这台设备只能查看，不能读取插件清单')
        return
      }
      try {
        const body = await readPlugins(ctx, { refresh: url.searchParams.get('refresh') === '1' })
        reply(req, res, auth, body, sendJson)
      } catch (error) {
        const status = Number.isInteger(error?.status) ? error.status : 503
        sendError(
          res,
          status,
          typeof error?.code === 'string' ? error.code : 'host-error',
          error instanceof Error ? error.message : '读取插件失败',
          status === 503 ? { retryable: true } : {},
        )
      }
      return
    }

    const match = /^\/([^/]+)\/enabled$/.exec(suffix)
    if (!match) {
      sendError(res, 404, 'not-found', '插件不存在')
      return
    }
    if (req.method !== 'POST') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', {
        headers: { Allow: 'POST' },
      })
      return
    }
    if (!scopeAllows(auth.device, 'admin')) {
      sendError(res, 403, 'scope-denied', '需要管理员设备才能开关插件')
      return
    }
    if (typeof auth.body?.enabled !== 'boolean') {
      sendError(res, 400, 'invalid-argument', 'enabled 必须是布尔值')
      return
    }
    try {
      const id = decodeURIComponent(match[1])
      const body = await setPluginEnabled(ctx, id, auth.body.enabled)
      reply(req, res, auth, body, sendJson)
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 503
      sendError(
        res,
        status,
        typeof error?.code === 'string' ? error.code : 'host-error',
        error instanceof Error ? error.message : '切换插件失败',
        status === 503 ? { retryable: true } : {},
      )
    }
  }

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: `${base}/plugins`,
      auth: 'anonymous',
      handler: route,
    }),
  )
}
