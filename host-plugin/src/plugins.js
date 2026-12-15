/**
 * Read-only plugin inventory plus an admin-gated enable/disable switch.
 *
 * The phone never sees module paths, configuration or credentials: rows are
 * reduced to display fields and a coarse phase. Toggling a plugin reloads it on
 * the desktop Host, so it stays admin-only and refuses protected entries.
 * @module dsh-mobile-gateway/plugins
 */
import { readFileSync } from 'node:fs'

import request from './vendor/e2ee-request.cjs'

import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

const { readRawBody } = request

/** Largest toggle body. */
const MAX_TOGGLE_BODY = 8 * 1024
/** Inventory cache lifetime; the refresh query bypasses it. */
const CACHE_MS = 30_000
/** The gateway's own package name(s), never toggleable from the phone. */
const SELF_MODULES = new Set(['dsh-mobile-gateway'])
/** Display metadata used when the Host supplies no localized meta for ourselves. */
const SELF_TITLE = Object.freeze({
  en: 'DeepSeek Harness Mobile Gateway',
  'zh-CN': 'DeepSeek Harness 移动网关',
})
const SELF_DESCRIPTION = Object.freeze({
  en: "Connect a phone to this computer's DeepSeek Harness: pairing, sessions, plugin content and files.",
  'zh-CN': '把手机接上这台电脑的 DeepSeek Harness：配对、会话、插件内容与文件。',
})
const SELF_ICON = (() => {
  try {
    return `data:image/png;base64,${readFileSync(new URL('../icon.png', import.meta.url)).toString('base64')}`
  } catch {
    return undefined
  }
})()

/** @type {WeakMap<object, { at: number, body: object }>} */
const caches = new WeakMap()
/** @type {WeakMap<object, { at: number, titles: Map<string, string> }>} */
const titleCaches = new WeakMap()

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
 * Whether a Loader module name names the gateway package itself.
 * Exact package segment matching avoids protecting unrelated plugins whose
 * names merely contain "dsh-mobile-gateway".
 * @param {unknown} moduleName - Loader entry module name or resolved path.
 * @returns {boolean} true for the gateway package.
 */
export function isSelfModule(moduleName) {
  if (typeof moduleName !== 'string' || moduleName === '') return false
  const normalized = moduleName.replace(/\\/g, '/')
  const segments = normalized.split('/')
  for (const self of SELF_MODULES) {
    if (normalized === self || segments.includes(self)) return true
  }
  return false
}

/**
 * Display titles for plugin-record prefixes, keyed by module name and entry id.
 * Best effort: a missing manager, lookup failure or stale cache yields an empty map.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @returns {Promise<Map<string, string>>} title index.
 */
export async function pluginDisplayTitles(ctx) {
  const manager = managerOf(ctx)
  if (manager === null || typeof manager.listPlugins !== 'function') return new Map()
  const cached = titleCaches.get(ctx)
  if (cached !== undefined && Date.now() - cached.at < CACHE_MS) return cached.titles
  try {
    const rows = await manager.listPlugins()
    const titles = new Map()
    for (const row of rows) {
      const title = localized(row.meta?.title)
      if (title === undefined) continue
      if (typeof row.moduleName === 'string' && row.moduleName !== '') titles.set(row.moduleName, title)
      if (typeof row.entryId === 'string' && row.entryId !== '') titles.set(row.entryId, title)
    }
    titleCaches.set(ctx, { at: Date.now(), titles })
    return titles
  } catch {
    return new Map()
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
    const self = isSelfModule(row.moduleName)
    const title = localized(row.meta?.title) ?? (self ? localized(SELF_TITLE) : undefined)
    // Entries without display metadata are internal modules, not plugins;
    // the gateway itself always gets display metadata so the phone can show it.
    if (title === undefined) continue
    const rowIcon = row.meta?.icon
    const icon = typeof rowIcon === 'string' && rowIcon.startsWith('data:image/')
      ? rowIcon
      : self
      ? SELF_ICON
      : undefined
    items.push({
      id: String(row.entryId),
      title,
      description: localized(row.meta?.description) ?? (self ? localized(SELF_DESCRIPTION) : '') ?? '',
      ...(typeof icon === 'string' ? { icon } : {}),
      enabled: row.enabled === true,
      phase: typeof row.fiberPhase === 'string' ? row.fiberPhase : null,
      readOnly: row.readOnlyReason !== undefined || self,
      ...(self ? { protected: true } : {}),
    })
  }
  // The connection component stays first so it is easy to find and cannot be
  // buried by third-party plugins.
  items.sort((a, b) => Number(b.protected === true) - Number(a.protected === true))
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
  if (isSelfModule(row.moduleName)) {
    throw failure(409, 'plugin-protected', '不能关闭手机连接所在的插件', false)
  }
  await manager.setPluginEnabled(row.entryId, enabled)
  caches.delete(ctx)
  titleCaches.delete(ctx)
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
