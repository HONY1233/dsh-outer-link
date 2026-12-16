/**
 * Read-only plugin inventory plus admin-gated enable/disable switches.
 *
 * The phone never sees module paths, configuration or credentials: rows are
 * reduced to display fields and a coarse phase. `listBundles()` adds the
 * official/self-installed grouping and bundle-level switches; older hosts
 * without it fall back to prefix-based groups while keeping the flat `items`
 * list. Toggling a plugin reloads it on the desktop Host, so it stays
 * admin-only and refuses protected entries.
 * @module dsh-mobile-gateway/plugins
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import request from './vendor/e2ee-request.cjs'

import { authenticate, reply } from './auth.js'
import { appendPluginAudit } from './audit.js'
import { sendError, sendJson } from './http.js'
import { idempotent } from './idempotency.js'
import { scopeAllows } from './store.js'

const { readRawBody } = request

/** Largest toggle body. */
const MAX_TOGGLE_BODY = 8 * 1024
/** Inventory cache lifetime; the refresh query bypasses it. */
const CACHE_MS = 30_000
/** The gateway's own package name(s), never toggleable from the phone. */
const SELF_MODULES = new Set(['dsh-mobile-gateway'])
/** Installation-owned base bundles whose entries are shown as one built-in group. */
const CORE_BUNDLES = new Set([
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-desktop-host',
  '@deepseek-ai/dsh-headless',
  '@deepseek-ai/dsh-sdk-app',
  '@deepseek-ai/dsh-acp-app',
  '@deepseek-ai/dsh-sdk-minimal',
])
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

/** @type {WeakMap<object, { at: number, body: object, bundles: Map<string, string> }>} */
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
 * Stable opaque id for one group; package names stay in-process so the phone
 * never sees module paths or dependency specs.
 * @param {string} prefix - id namespace.
 * @param {string} value - internal value to hash.
 * @returns {string} opaque id.
 */
function opaqueId(prefix, value) {
  const digest = createHash('sha256').update(value).digest('hex').slice(0, 12)
  return `${prefix}_${digest}`
}

/**
 * Opaque revision of the projected inventory for optimistic plugin toggles.
 * @param {{ items: object[], groups?: object[] }} body - projected inventory.
 * @returns {string} stable short revision.
 */
function inventoryRevision(body) {
  return createHash('sha256')
    .update(JSON.stringify({ items: body.items ?? [], groups: body.groups ?? [] }))
    .digest('hex')
    .slice(0, 16)
}

/**
 * Reject a toggle based on an inventory snapshot that has already changed.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {unknown} expectedRevision - optional client revision.
 * @returns {Promise<void>} resolves when current or unchecked.
 */
async function assertExpectedRevision(ctx, expectedRevision) {
  if (expectedRevision === undefined || expectedRevision === null || expectedRevision === '') return
  const inventory = await readPlugins(ctx, { refresh: true })
  if (inventory.revision !== expectedRevision) {
    throw failure(409, 'stale-revision', '插件清单已变化，请刷新后重试', false)
  }
}

/**
 * Human title fallback for a bundle without display metadata.
 * @param {any} bundle - host BundleInfo.
 * @returns {string} short title.
 */
function bundleTitle(bundle) {
  const meta = localized(bundle?.meta?.title)
  if (meta !== undefined) return meta
  const name = typeof bundle?.name === 'string' ? bundle.name : ''
  const short = name.split('/').filter(Boolean).at(-1) ?? name
  return short === '' ? '插件' : short
}

/**
 * @param {any} bundle - host BundleInfo.
 * @returns {string} display description.
 */
function bundleDescription(bundle) {
  return localized(bundle?.meta?.description) ?? (typeof bundle?.description === 'string' ? bundle.description : '')
}

/**
 * @param {unknown} rawIcon - metadata icon value.
 * @returns {string|undefined} safe data URL icon.
 */
function safeIcon(rawIcon) {
  return typeof rawIcon === 'string' && rawIcon.startsWith('data:image/') ? rawIcon : undefined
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
 * Whether a bundle belongs to the official installation/catalog surface.
 * @param {any} bundle - host BundleInfo.
 * @returns {boolean} true when official.
 */
function isOfficialBundle(bundle) {
  if (bundle?.official === true) return true
  if (typeof bundle?.name === 'string' && bundle.name.startsWith('@deepseek-ai/')) return true
  if (CORE_BUNDLES.has(bundle?.name)) return true
  return Array.isArray(bundle?.rows) &&
    bundle.rows.some((row) => typeof row?.moduleName === 'string' && row.moduleName.startsWith('@deepseek-ai/'))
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
 * Project one live Host plugin row into a display item.
 * @param {any} row - host plugin row.
 * @param {boolean} self - whether this row is the gateway itself.
 * @returns {{ item: object, moduleName: string, entryId: string, self: boolean } | null} projected row.
 */
function projectRow(row, self) {
  const title = localized(row.meta?.title) ?? (self ? localized(SELF_TITLE) : undefined)
  // Entries without display metadata are internal modules, not plugins;
  // the gateway itself always gets display metadata so the phone can show it.
  if (title === undefined) return null
  const icon = safeIcon(row.meta?.icon) ?? (self ? SELF_ICON : undefined)
  return {
    item: {
      id: String(row.entryId),
      title,
      description: localized(row.meta?.description) ?? (self ? localized(SELF_DESCRIPTION) : '') ?? '',
      ...(typeof icon === 'string' ? { icon } : {}),
      enabled: row.enabled === true,
      phase: typeof row.fiberPhase === 'string' ? row.fiberPhase : null,
      readOnly: row.readOnlyReason !== undefined || self,
      ...(self ? { protected: true } : {}),
    },
    moduleName: typeof row.moduleName === 'string' ? row.moduleName : '',
    entryId: String(row.entryId),
    self,
  }
}

/**
 * Project one bundle group (live entries plus declared rows when disabled).
 * @param {any} bundle - host BundleInfo.
 * @param {Map<string, { item: object, moduleName: string, self: boolean }>} liveByEntry - live items by entry id.
 * @param {Set<string>} consumed - live entry ids claimed by a group.
 * @returns {{ kind: 'official'|'installed', group: object, bundleName: string } | null} group or null.
 */
function bundleGroup(bundle, liveByEntry, consumed) {
  if (bundle === null || typeof bundle !== 'object') return null
  const bundleName = typeof bundle.name === 'string' ? bundle.name : ''
  if (bundleName === '') return null
  const official = isOfficialBundle(bundle)
  if (CORE_BUNDLES.has(bundleName) || (!official && bundle.installed !== true)) {
    // Core/installation base bundles are folded into the built-in group below;
    // non-official entries not installed in the profile are not user plugins.
    if (CORE_BUNDLES.has(bundleName)) return null
    if (!official && bundle.rows?.some((row) => row?.entryId !== undefined) !== true) return null
  }
  const rows = Array.isArray(bundle.rows) ? bundle.rows : []
  const items = []
  let protectedBundle = false
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue
    const entryId = typeof row.entryId === 'string' ? row.entryId : undefined
    const live = entryId === undefined ? undefined : liveByEntry.get(entryId)
    if (live !== undefined) {
      consumed.add(entryId)
      items.push(live.item)
      if (live.self) protectedBundle = true
      continue
    }
    if (isSelfModule(row.moduleName)) protectedBundle = true
    const rowTitle = localized(row.meta?.title) ?? (isSelfModule(row.moduleName) ? localized(SELF_TITLE) : undefined)
    if (rowTitle === undefined) continue
    const rowIcon = safeIcon(row.meta?.icon)
    const rowSelf = isSelfModule(row.moduleName)
    items.push({
      id: opaqueId('r', `${bundleName}:${String(row.rowId ?? row.moduleName ?? '')}`),
      title: rowTitle,
      description: localized(row.meta?.description) ?? '',
      ...(rowIcon !== undefined ? { icon: rowIcon } : rowSelf && SELF_ICON !== undefined ? { icon: SELF_ICON } : {}),
      enabled: false,
      phase: null,
      readOnly: true,
      ...(rowSelf ? { protected: true } : {}),
    })
  }
  if (items.length === 0) return null
  const groupId = opaqueId('g_b', bundleName)
  const toggleable =
    !protectedBundle &&
    bundle.readOnlyReason === undefined &&
    bundle.availability !== 'missing' &&
    (bundle.installed === true || bundle.enabled === true || bundle.official === true || official)
  const kind = official ? 'official' : 'installed'
  return {
    kind,
    bundleName,
    group: {
      id: groupId,
      title: bundleTitle(bundle),
      description: bundleDescription(bundle),
      kind,
      defaultExpanded: false,
      bundle: {
        enabled: bundle.enabled === true,
        toggleable,
        ...(protectedBundle ? { protected: true } : {}),
      },
      items,
    },
  }
}

/**
 * Read the Host plugin inventory, reduced to display fields.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ refresh?: boolean }} [options] - bypass the short cache.
 * @returns {Promise<{ ok: true, unavailable: boolean, items: object[], groups?: object[] }>} inventory.
 */
export async function readPlugins(ctx, options = {}) {
  const manager = managerOf(ctx)
  if (manager === null || typeof manager.listPlugins !== 'function') {
    return { ok: true, unavailable: true, items: [], groups: [] }
  }
  const cached = caches.get(ctx)
  if (options.refresh !== true && cached !== undefined && Date.now() - cached.at < CACHE_MS) {
    return cached.body
  }
  const rows = await manager.listPlugins()
  const live = []
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue
    const self = isSelfModule(row.moduleName)
    const projected = projectRow(row, self)
    if (projected !== null) live.push(projected)
  }
  // The connection component stays first so it is easy to find and cannot be
  // buried by third-party plugins.
  live.sort((a, b) => Number(b.self) - Number(a.self))
  const items = live.map((entry) => entry.item)

  let bundleList = null
  if (typeof manager.listBundles === 'function') {
    try {
      const value = await manager.listBundles()
      if (Array.isArray(value)) bundleList = value
    } catch {
      bundleList = null
    }
  }

  const groups = []
  const bundleMap = new Map()
  const liveByEntry = new Map(live.map((entry) => [entry.entryId, entry]))
  const consumed = new Set()
  const gateway = live.filter((entry) => entry.self)
  if (gateway.length > 0) {
    const gatewayItems = gateway.map((entry) => entry.item)
    groups.push({
      id: 'g_gateway',
      title: '移动网关',
      description: '手机连接依赖此插件，不可关闭',
      kind: 'gateway',
      defaultExpanded: true,
      bundle: null,
      items: gatewayItems,
    })
  }

  if (bundleList !== null) {
    const coreItems = []
    const officialGroups = []
    const installedGroups = []
    for (const bundle of bundleList) {
      if (bundle === null || typeof bundle !== 'object') continue
      const bundleName = typeof bundle.name === 'string' ? bundle.name : ''
      if (bundleName === '') continue
      if (CORE_BUNDLES.has(bundleName)) {
        const rows = Array.isArray(bundle.rows) ? bundle.rows : []
        for (const row of rows) {
          const entryId = typeof row?.entryId === 'string' ? row.entryId : undefined
          const entry = entryId === undefined ? undefined : liveByEntry.get(entryId)
          if (entry === undefined || consumed.has(entryId)) continue
          consumed.add(entryId)
          coreItems.push(entry.item)
        }
        continue
      }
      // Skip on-demand catalog entries that are neither installed nor enabled.
      if (bundle.availability === 'missing' && bundle.installed !== true && bundle.enabled !== true) continue
      const built = bundleGroup(bundle, liveByEntry, consumed)
      if (built === null) continue
      bundleMap.set(built.group.id, built.bundleName)
      if (built.kind === 'official') officialGroups.push(built.group)
      else installedGroups.push(built.group)
    }
    for (const entry of live) {
      if (entry.self || consumed.has(entry.entryId)) continue
      consumed.add(entry.entryId)
      if (entry.moduleName.startsWith('@deepseek-ai/')) coreItems.push(entry.item)
      else installedGroups.push({
        id: opaqueId('g_i', entry.entryId),
        title: entry.item.title,
        description: entry.item.description,
        kind: 'installed',
        defaultExpanded: false,
        bundle: null,
        items: [entry.item],
      })
    }
    if (coreItems.length > 0) {
      groups.push({
        id: 'g_core',
        title: '内置插件',
        description: 'DeepSeek Harness 内置的基础插件',
        kind: 'official',
        defaultExpanded: false,
        bundle: null,
        items: coreItems,
      })
    }
    groups.push(...officialGroups, ...installedGroups)
  } else {
    // Old hosts have no bundle inventory: split by package prefix.
    const officialItems = []
    const installedItems = []
    for (const entry of live) {
      if (entry.self) continue
      if (entry.moduleName.startsWith('@deepseek-ai/')) officialItems.push(entry.item)
      else installedItems.push(entry.item)
    }
    if (officialItems.length > 0) {
      groups.push({
        id: 'g_official',
        title: '官方插件',
        kind: 'official',
        defaultExpanded: false,
        bundle: null,
        items: officialItems,
      })
    }
    if (installedItems.length > 0) {
      groups.push({
        id: 'g_installed',
        title: '已安装插件',
        kind: 'installed',
        defaultExpanded: false,
        bundle: null,
        items: installedItems,
      })
    }
  }

  const body = { ok: true, unavailable: false, items, groups }
  body.revision = inventoryRevision(body)
  caches.set(ctx, { at: Date.now(), body, bundles: bundleMap })
  return body
}

/**
 * Toggle one plugin entry. Protected entries, the gateway itself and entries
 * the Host reports as unaddressable are refused.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} id - entry id from the inventory.
 * @param {boolean} enabled - desired state.
 * @param {{ expectedRevision?: string, deviceId?: string }} [options] - concurrency/audit context.
 * @returns {Promise<{ ok: true, enabled: boolean }>} result.
 */
export async function setPluginEnabled(ctx, id, enabled, options = {}) {
  const manager = managerOf(ctx)
  if (manager === null || typeof manager.setPluginEnabled !== 'function') {
    throw failure(503, 'plugin-manager-unavailable', '宿主没有加载插件管理服务', false)
  }
  await assertExpectedRevision(ctx, options.expectedRevision)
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
  appendPluginAudit({
    deviceId: options.deviceId,
    action: 'plugin',
    targetId: id,
    enabled,
    result: 'ok',
  })
  caches.delete(ctx)
  titleCaches.delete(ctx)
  return { ok: true, enabled }
}

/**
 * Toggle one bundle (official optional bundle or profile-installed plugin).
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} id - opaque group id from the inventory.
 * @param {boolean} enabled - desired state.
 * @param {{ expectedRevision?: string, deviceId?: string }} [options] - concurrency/audit context.
 * @returns {Promise<{ ok: true, enabled: boolean }>} result.
 */
export async function setPluginBundleEnabled(ctx, id, enabled, options = {}) {
  const manager = managerOf(ctx)
  if (manager === null || typeof manager.setBundleEnabled !== 'function') {
    throw failure(503, 'plugin-manager-unavailable', '宿主没有加载插件管理服务', false)
  }
  await assertExpectedRevision(ctx, options.expectedRevision)
  let cached = caches.get(ctx)
  if (cached === undefined) {
    await readPlugins(ctx, { refresh: true })
    cached = caches.get(ctx)
  }
  let bundleName = cached?.bundles.get(id)
  if (bundleName === undefined && typeof manager.listBundles === 'function') {
    await readPlugins(ctx, { refresh: true })
    cached = caches.get(ctx)
    bundleName = cached?.bundles.get(id)
  }
  if (bundleName === undefined) throw failure(404, 'not-found', '插件包不存在', false)
  let bundle
  if (typeof manager.listBundles === 'function') {
    const bundles = await manager.listBundles()
    bundle = Array.isArray(bundles) ? bundles.find((item) => item?.name === bundleName) : undefined
  }
  if (bundle === undefined) throw failure(404, 'not-found', '插件包不存在', false)
  if (bundle.readOnlyReason !== undefined) {
    throw failure(409, 'plugin-read-only', '这个插件包只能由电脑端管理', false)
  }
  const rows = Array.isArray(bundle.rows) ? bundle.rows : []
  if (rows.some((row) => isSelfModule(row?.moduleName))) {
    throw failure(409, 'plugin-protected', '不能关闭手机连接所在的插件', false)
  }
  if (CORE_BUNDLES.has(bundleName)) {
    throw failure(409, 'plugin-protected', '内置插件包不能整体关闭', false)
  }
  try {
    await manager.setBundleEnabled(bundleName, enabled)
  } catch {
    throw failure(503, 'host-error', '切换插件包失败', true)
  }
  appendPluginAudit({
    deviceId: options.deviceId,
    action: 'bundle',
    targetId: id,
    enabled,
    result: 'ok',
  })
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
        // Feature off keeps the old flat inventory without bundle groups or revision.
        const projected = config.features.includes('pluginGroups')
          ? body
          : { ok: body.ok, unavailable: body.unavailable, items: body.items }
        reply(req, res, auth, projected, sendJson)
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

    const bundleMatch = /^\/bundles\/([^/]+)\/enabled$/.exec(suffix)
    const match = bundleMatch ?? /^\/([^/]+)\/enabled$/.exec(suffix)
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
    if (!config.features.includes('pluginGroups') && /^\/bundles\//.test(suffix)) {
      sendError(res, 409, 'capability-disabled', '当前宿主未启用插件分组能力')
      return
    }
    if (typeof auth.body?.enabled !== 'boolean') {
      sendError(res, 400, 'invalid-argument', 'enabled 必须是布尔值')
      return
    }
    if (auth.body?.expectedRevision !== undefined && typeof auth.body.expectedRevision !== 'string') {
      sendError(res, 400, 'invalid-argument', 'expectedRevision 必须是字符串')
      return
    }
    try {
      const id = decodeURIComponent(match[1])
      const options = {
        expectedRevision: auth.body?.expectedRevision,
        deviceId: auth.device.deviceId,
      }
      const body = await idempotent(
        { req, deviceId: auth.device.deviceId, method: 'POST', path: url.pathname, body: auth.body },
        () => bundleMatch !== null
          ? setPluginBundleEnabled(ctx, id, auth.body.enabled, options)
          : setPluginEnabled(ctx, id, auth.body.enabled, options),
      )
      reply(req, res, auth, body, sendJson)
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 503
      sendError(
        res,
        status,
        typeof error?.code === 'string' ? error.code : 'host-error',
        error instanceof Error ? error.message : '切换插件失败',
        error?.retryable === true || status === 503 ? { retryable: true } : {},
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
