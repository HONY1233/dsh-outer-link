/**
 * File reference discovery endpoints (supplement §7.2, M5-02).
 *
 * Both routes only forward discovery domains to Host Typert services:
 * `GET /file-references` -> `fileReferences.list` and `GET /session-references`
 * -> `sessionReferenceResolver.candidates`. Argument wire names stay exact
 * (`agentId`, `query`). Missing services degrade with 503 `reference-unavailable`.
 * @module dsh-mobile-v1/references
 */
import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

const MAX_ID = 200
const MAX_QUERY = 200
const MAX_ITEMS = 50
const FILE_KINDS = new Set(['file', 'directory'])

function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

async function invokeReference(ctx, namespace, method, agentId, query) {
  const gateway = serviceOf(ctx, 'typertGateway')
  if (gateway === null || typeof gateway.invoke !== 'function') {
    const error = new Error('宿主没有组合引用发现服务')
    error.code = 'reference-unavailable'
    throw error
  }
  const peer = serviceOf(ctx, 'connection')?.browserPeer ?? null
  const value = await gateway.invoke({
    namespace,
    method,
    args: { agentId, query },
    signal: AbortSignal.timeout(15_000),
    ...(peer === null ? {} : { peer }),
  })
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') {
    if (value.ok === true) return Array.isArray(value.value) ? value.value : []
    if (value.ok === false) {
      const error = new Error(typeof value.error?.message === 'string' ? value.error.message : '引用发现失败')
      if (typeof value.error?.code === 'string') error.code = value.error.code
      throw error
    }
  }
  return []
}

/** Normalize file/directory candidates. */
export function normalizeFileCandidate(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null
  if (typeof row.path !== 'string' || row.path === '' || !FILE_KINDS.has(row.kind)) return null
  return { path: row.path.slice(0, 1024), kind: row.kind }
}

/** Normalize session mention candidates; `mention` must be sent verbatim. */
export function normalizeSessionCandidate(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null
  if (typeof row.sessionId !== 'string' || row.sessionId === '') return null
  if (typeof row.mention !== 'string' || row.mention === '') return null
  return {
    sessionId: row.sessionId,
    label: typeof row.label === 'string' && row.label !== '' ? row.label : row.sessionId,
    mention: row.mention,
    ...(typeof row.cwd === 'string' && row.cwd !== '' ? { cwd: row.cwd } : {}),
    createdAt: typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : 0,
  }
}

function registerOne(ctx, config, spec) {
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
      sendError(res, 403, 'scope-denied', '这台设备不能查询引用')
      return
    }
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const sessionId = (url.searchParams.get('sessionId') ?? '').trim()
    if (sessionId === '' || sessionId.length > MAX_ID) {
      sendError(res, 400, 'invalid-argument', `sessionId 必须是 1–${MAX_ID} 字符`)
      return
    }
    const query = url.searchParams.get('query') ?? ''
    if (query.length > MAX_QUERY) {
      sendError(res, 400, 'invalid-argument', `query 上限 ${MAX_QUERY} 字符`)
      return
    }
    let rows
    try {
      rows = await invokeReference(ctx, spec.namespace, spec.method, sessionId, query)
    } catch (error) {
      const unavailable = error?.code === 'reference-unavailable' || error?.code === 'host-unavailable'
        || String(error?.code ?? '').includes('service-unavailable')
        || String(error?.code ?? '').includes('method-unavailable')
      sendError(
        res,
        unavailable ? 503 : 400,
        unavailable ? 'reference-unavailable' : 'reference-error',
        unavailable ? '宿主没有组合引用发现服务' : '引用发现失败',
        unavailable ? { retryable: false } : {},
      )
      return
    }
    const items = []
    for (const row of rows) {
      const item = spec.normalize(row)
      if (item !== null) items.push(item)
      if (items.length >= MAX_ITEMS) break
    }
    reply(req, res, auth, { ok: true, items }, sendJson)
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}${spec.path}`,
    auth: 'anonymous',
    handler: route,
  }))
}

/** Register file and session reference discovery routes. */
export function registerReferenceRoutes(ctx, config) {
  registerOne(ctx, config, { path: '/file-references', namespace: 'fileReferences', method: 'list', normalize: normalizeFileCandidate })
  registerOne(ctx, config, { path: '/session-references', namespace: 'sessionReferenceResolver', method: 'candidates', normalize: normalizeSessionCandidate })
}
