/**
 * Permission preset discovery (supplement §7.2, M5-02).
 *
 * Reads the Host's `permissionPresets.catalog()` projection. It is a discovery
 * route only: switching a session's access policy still goes through the Host
 * command (`/permission <preset>`) so the Host owns the session-level policy
 * and its audit trail; nothing here writes `settings.*`.
 * @module dsh-mobile-v1/permission-presets
 */
import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

const MAX_ITEMS = 16
const MAX_VALUE = 64
const MAX_NAME = 128
const MAX_DESCRIPTION = 512

function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

/**
 * Normalize the Host permission catalog into the mobile preset list.
 * Prefers `defaultOptions` (configurable presets) over per-call `options`.
 * @param {unknown} catalog - raw `permissionPresets.catalog()` value.
 * @returns {{ available: boolean, items: object[], default?: string }} normalized projection.
 */
export function normalizePermissionPresets(catalog) {
  if (catalog === null || catalog === undefined) return { available: false, items: [] }
  const source = Array.isArray(catalog)
    ? catalog
    : (Array.isArray(catalog.defaultOptions) && catalog.defaultOptions.length > 0
      ? catalog.defaultOptions
      : Array.isArray(catalog.options) ? catalog.options : [])
  const seen = new Set()
  const items = []
  for (const row of source) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) continue
    const rawValue = typeof row.value === 'string' ? row.value : typeof row.id === 'string' ? row.id : ''
    const value = rawValue.trim()
    if (value === '' || value.length > MAX_VALUE || seen.has(value)) continue
    seen.add(value)
    const name = typeof row.name === 'string' && row.name.trim() !== ''
      ? row.name.trim().slice(0, MAX_NAME)
      : value
    items.push({
      value,
      name,
      ...(typeof row.description === 'string' && row.description.trim() !== ''
        ? { description: row.description.trim().slice(0, MAX_DESCRIPTION) }
        : {}),
    })
    if (items.length >= MAX_ITEMS) break
  }
  if (items.length === 0) return { available: false, items: [] }
  const rawDefault = !Array.isArray(catalog) && typeof catalog.defaultPreset === 'string'
    ? catalog.defaultPreset.trim()
    : ''
  const fallback = rawDefault !== '' && seen.has(rawDefault) ? rawDefault : undefined
  return {
    available: true,
    items,
    ...(fallback === undefined ? {} : { default: fallback }),
  }
}

/**
 * Read and normalize the Host permission catalog.
 * Missing/unavailable services degrade to `{ available: false, items: [] }`.
 * @param {object} ctx - plugin context.
 * @returns {{ available: boolean, items: object[], default?: string }} normalized projection.
 */
export function listPermissionPresets(ctx) {
  const service = serviceOf(ctx, 'permissionPresets')
  if (service === null || typeof service.catalog !== 'function') {
    return { available: false, items: [] }
  }
  let catalog
  try {
    catalog = service.catalog()
  } catch {
    return { available: false, items: [] }
  }
  return normalizePermissionPresets(catalog)
}

/**
 * Register `GET /permission-presets?sessionId=…` on the guarded v1 context.
 * @param {object} ctx - guarded context.
 * @param {{ basePath: string }} config - normalized config.
 * @returns {void}
 */
export function registerPermissionPresetRoutes(ctx, config) {
  const base = config.basePath
  const route = async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
      return
    }
    const auth = authenticate(req)
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return
    }
    if (!scopeAllows(auth.device, 'viewer')) {
      sendError(res, 403, 'scope-denied', '这台设备不能读取权限预设')
      return
    }
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const sessionId = url.searchParams.get('sessionId') ?? ''
    if (sessionId.length > 200) {
      sendError(res, 400, 'invalid-argument', 'sessionId 上限 200 字符')
      return
    }
    reply(req, res, auth, { ok: true, ...listPermissionPresets(ctx) }, sendJson)
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}/permission-presets`,
    auth: 'anonymous',
    handler: route,
  }))
}
