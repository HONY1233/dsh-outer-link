/**
 * Workspace routes: the Host's registered workspaces, one directory listing,
 * and one bounded text page of a file inside a workspace.
 *
 * Every read is rooted at a directory the Host registered, and a path that
 * resolves outside that root (through `..` or a symlink) is refused. The
 * gateway never turns a workspace id into an arbitrary filesystem browser.
 * @module dsh-mobile-gateway/workspaces
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'

import request from './vendor/e2ee-request.cjs'
import { replayableWrite, requestIdFromRequest, sharedActivationGate } from './activation-gate.js'
import { authenticate, reply } from './auth.js'
import { dshHome } from './config.js'
import { readWorkspaceGit, sendGitError } from './git.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'
import { createTargetKeyProvider, readPreview } from './workspace-transfer.js'

const { readRawBody } = request

/** Directory entries returned by one listing. */
const MAX_ENTRIES = 300
/** Largest page of text returned by one read. */
const MAX_PAGE_BYTES = 1024 * 1024
/** Largest line window one read may ask for. */
const MAX_LINES = 4000
/** Default line window. */
const DEFAULT_LINES = 1000

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} name - service name.
 * @returns {any|null} the service, or null when the profile does not compose it.
 */
function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

/** @returns {any|null} the workspace registry, when the Host composes one. */
function registryOf(ctx) {
  return serviceOf(ctx, 'workspaceRegistry')
}

/**
 * Project one registry workspace into the contract row.
 * @param {any} workspace - registry workspace.
 * @returns {object} contract row.
 */
function workspaceRow(workspace, targetProvider) {
  const workspaceId = String(workspace.id)
  return {
    workspaceId,
    title: typeof workspace.title === 'string' ? workspace.title : '',
    path: typeof workspace.path === 'string' ? workspace.path : '',
    sessionIds: Array.isArray(workspace.sessionIds) ? workspace.sessionIds.map(String) : [],
    ...(targetProvider ? { targetKey: targetProvider.encode({ workspaceId, path: '' }) } : {}),
    ...(typeof workspace.createdAt === 'string' ? { createdAt: workspace.createdAt } : {}),
    ...(typeof workspace.updatedAt === 'string' ? { updatedAt: workspace.updatedAt } : {}),
  }
}

/**
 * Load or create the persisted HMAC secret used for opaque targetKey values.
 * @returns {ReturnType<typeof createTargetKeyProvider>} targetKey provider.
 */
function loadTargetKeyProvider() {
  const dir = join(dshHome(), 'storages', 'dsh-mobile-v1')
  const file = join(dir, 'target-key.secret')
  let secret = null
  try {
    const raw = readFileSync(file, 'utf8').trim()
    if (/^[A-Za-z0-9_-]{32,}$/.test(raw)) secret = Buffer.from(raw, 'base64url')
  } catch { secret = null }
  if (!secret || secret.length < 16) {
    secret = randomBytes(32)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    try { chmodSync(dir, 0o700) } catch { /* best effort */ }
    writeFileSync(file, secret.toString('base64url'), { mode: 0o600 })
    try { chmodSync(file, 0o600) } catch { /* best effort */ }
  }
  return createTargetKeyProvider({ secret })
}

/**
 * Find one registered workspace.
 * @param {any} registry - workspace registry.
 * @param {string} workspaceId - requested id.
 * @returns {object|undefined} the workspace.
 */
function workspaceOf(registry, workspaceId) {
  return registry.list().find((workspace) => String(workspace.id) === workspaceId)
}

/**
 * Resolve `requested` under `root` and refuse anything that escapes it.
 * `root` must already be a real path.
 * @param {string} root - real workspace root.
 * @param {string} requested - absolute or workspace-relative path.
 * @returns {Promise<string>} the resolved real path.
 */
async function containPath(root, requested) {
  const candidate = requested === '' ? root : (isAbsolute(requested) ? requested : join(root, requested))
  const real = await realpath(candidate)
  const rel = relative(root, real)
  if (rel !== '' && (rel.startsWith('..') || isAbsolute(rel))) {
    const error = new Error('路径不在工作区内')
    error.code = 'outside-workspace'
    throw error
  }
  return real
}

/**
 * Resolve one registered workspace file for a host-side operation such as
 * staging it as a prompt attachment. The caller still owns size limits and
 * error mapping; this helper only enforces workspace containment.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} workspaceId - registered workspace id.
 * @param {string} requested - absolute or workspace-relative path.
 * @returns {Promise<{ workspace: object, root: string, target: string, name: string, size: number }>} resolved file.
 */
export async function resolveWorkspaceFile(ctx, workspaceId, requested) {
  const registry = registryOf(ctx)
  if (registry === null || typeof registry.list !== 'function') {
    const error = new Error('宿主没有加载工作区注册表')
    error.code = 'workspace-unavailable'
    throw error
  }
  const workspace = workspaceOf(registry, workspaceId)
  if (workspace === undefined) {
    const error = new Error('工作区不存在')
    error.code = 'workspace-not-found'
    throw error
  }
  let root
  try {
    root = await realpath(workspace.path)
  } catch {
    const error = new Error('工作区目录不存在')
    error.code = 'workspace-missing'
    throw error
  }
  const target = await containPath(root, requested)
  const info = await stat(target)
  if (!info.isFile()) {
    const error = new Error('不是普通文件')
    error.code = 'not-file'
    throw error
  }
  return {
    workspace,
    root,
    target,
    name: basename(target).slice(0, 255),
    size: info.size,
  }
}

/**
 * One listing entry.
 * @param {string} dir - containing directory.
 * @param {import('node:fs').Dirent} entry - directory entry.
 * @returns {Promise<object>} contract entry.
 */
async function listingEntry(dir, entry) {
  const path = join(dir, entry.name)
  let type = entry.isSymbolicLink() ? 'symlink' : entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other'
  let size
  let modifiedAt
  try {
    const info = await stat(path)
    if (type === 'symlink') type = info.isDirectory() ? 'directory' : info.isFile() ? 'file' : 'other'
    size = info.size
    modifiedAt = info.mtime.toISOString()
  } catch {
    // A dangling link or a file removed between readdir and stat keeps the
    // dirent's type and unknown metadata.
  }
  return {
    name: entry.name.slice(0, 255),
    type,
    ...(size === undefined ? {} : { size }),
    ...(modifiedAt === undefined ? {} : { modifiedAt }),
  }
}

/**
 * Read one bounded line window without loading the whole file.
 * @param {string} file - real file path.
 * @param {number} offset - zero-based first line.
 * @param {number} limit - line count.
 * @returns {Promise<{ text: string, lines: number, eof: boolean, bytes: number }>} page.
 */
async function readPage(file, offset, limit) {
  const info = await stat(file)
  if (!info.isFile()) {
    const error = new Error('不是普通文件')
    error.code = 'not-file'
    throw error
  }
  const lines = []
  let bytes = 0
  let lineNumber = 1
  let eof = true
  const reader = createInterface({
    input: createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  })
  try {
    for await (const line of reader) {
      if (lineNumber > offset + limit) {
        eof = false
        break
      }
      if (lineNumber >= offset + 1) {
        bytes += Buffer.byteLength(line, 'utf8') + 1
        if (bytes > MAX_PAGE_BYTES) {
          const error = new Error(`这一页超过 ${MAX_PAGE_BYTES} 字节上限`)
          error.code = 'page-too-large'
          throw error
        }
        lines.push(line)
      }
      lineNumber += 1
    }
  } finally {
    reader.close()
  }
  const text = lines.join('\n')
  if (text.includes('\u0000')) {
    const error = new Error('文件含有 NUL 字节，不是文本')
    error.code = 'binary'
    throw error
  }
  return { text, lines: lines.length, eof, bytes }
}

/**
 * Parse a bounded non-negative integer query parameter.
 * @param {URL} url - request URL.
 * @param {string} name - parameter name.
 * @param {number} fallback - default when absent.
 * @param {number} max - inclusive maximum.
 * @returns {number} parsed value.
 */
function intParam(url, name, fallback, max) {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new Error(`${name} 必须是 0–${max} 的整数`)
  }
  return value
}

/**
 * Register the workspace routes.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ basePath: string }} config - route configuration.
 * @returns {void}
 */
export function registerWorkspaceRoutes(ctx, config, options = {}) {
  const base = config.basePath
  const activationGate = options.activationGate ?? sharedActivationGate()
  const targetProvider = loadTargetKeyProvider()

  const route = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const suffix = url.pathname.slice(`${base}/workspaces`.length)
    let raw
    if (req.method === 'POST' && /\/attach$/.test(suffix)) {
      try {
        raw = await readRawBody(req, 16 * 1024)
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
    if (!scopeAllows(auth.device, 'viewer')) {
      sendError(res, 403, 'scope-denied', '这台设备不能读取工作区')
      return
    }
    const registry = registryOf(ctx)
    if (registry === null) {
      sendError(res, 503, 'host-error', '宿主没有加载工作区注册表', { retryable: false })
      return
    }

    if (suffix === '' || suffix === '/') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET, HEAD' } })
        return
      }
      reply(req, res, auth, { ok: true, items: registry.list().map((workspace) => workspaceRow(workspace, targetProvider)) }, sendJson)
      return
    }

    const match = /^\/([^/]+)(\/files|\/file|\/tree|\/preview|\/attach|\/git(?:\/(diff|log))?)?$/.exec(suffix)
    if (!match) {
      sendError(res, 404, 'not-found', '工作区不存在')
      return
    }
    const workspace = workspaceOf(registry, match[1])
    if (workspace === undefined) {
      sendError(res, 404, 'not-found', '工作区不存在')
      return
    }
    if (match[2] === '/attach') {
      if (req.method !== 'POST') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
        return
      }
      if (!scopeAllows(auth.device, 'admin')) {
        sendError(res, 403, 'scope-denied', '需要管理员设备才能绑定工作区会话')
        return
      }
      const sessionId = typeof auth.body?.sessionId === 'string' ? auth.body.sessionId.trim() : ''
      if (sessionId === '' || sessionId.length > 128) {
        sendError(res, 400, 'invalid-argument', '需要 1–128 字符的 sessionId')
        return
      }
      const attach = typeof workspace.attachSession === 'function'
        ? () => workspace.attachSession(sessionId)
        : typeof registry.attachSession === 'function'
          ? () => registry.attachSession(match[1], sessionId)
          : null
      if (attach === null) {
        sendError(res, 503, 'host-error', '宿主工作区注册表不支持 attachSession', { retryable: false })
        return
      }
      try {
        const write = await replayableWrite(activationGate, {
          kind: 'admin',
          requestId: requestIdFromRequest(req, auth.body),
          run: async () => {
            await attach()
            return { ok: true, workspaceId: match[1], sessionId }
          },
        })
        if (!write.ok) {
          sendError(res, write.status, write.code, write.message ?? '激活窗口写失败', {
            ...(write.retryable === undefined ? {} : { retryable: write.retryable }),
            ...(write.reuseRequestId === true ? { details: { reuseRequestId: true } } : {}),
          })
          return
        }
        reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
      } catch (error) {
        sendError(res, 400, 'invalid-argument', error instanceof Error ? error.message : '绑定工作区会话失败')
        return
      }
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET, HEAD' } })
      return
    }
    if (match[2]?.startsWith('/git') === true) {
      try {
        reply(req, res, auth, await readWorkspaceGit(
          workspace,
          match[2] === '/git' ? '' : `/${match[3]}`,
          url,
        ), sendJson)
      } catch (error) {
        sendGitError(res, error)
      }
      return
    }
    let root
    try {
      root = await realpath(workspace.path)
    } catch {
      sendError(res, 404, 'not-found', '工作区目录不存在', { details: { path: workspace.path } })
      return
    }

    if (match[2] === '/tree' || match[2] === '/preview') {
      const token = url.searchParams.get('targetKey') ?? ''
      let resolved
      try {
        resolved = token === ''
          ? { realPath: root, relativePath: '', displayPath: '/' }
          : await targetProvider.resolve(token, match[1], root)
      } catch (error) {
        if (error?.code === 'invalid-target-key') {
          sendError(res, 403, 'invalid-argument', error.message)
        } else if (error?.code === 'ENOENT') {
          sendError(res, 404, 'not-found', '路径不存在')
        } else {
          sendError(res, 400, 'invalid-argument', 'targetKey 无效')
        }
        return
      }
      if (match[2] === '/preview') {
        if (token === '') {
          sendError(res, 400, 'invalid-argument', '需要 targetKey')
          return
        }
        try {
          const preview = await readPreview({
            path: resolved.realPath,
            displayPath: resolved.displayPath,
            name: basename(resolved.realPath),
          })
          if (!preview.ok) {
            sendError(res, preview.status, preview.code, preview.message)
            return
          }
          reply(req, res, auth, { ok: true, targetKey: token, ...preview.preview }, sendJson)
        } catch (error) {
          sendError(res, 400, 'invalid-argument', error instanceof Error ? error.message : '预览失败')
        }
        return
      }
      let info
      try {
        info = await stat(resolved.realPath)
      } catch {
        sendError(res, 404, 'not-found', '路径不存在')
        return
      }
      if (!info.isDirectory()) {
        sendError(res, 400, 'invalid-argument', '不是目录')
        return
      }
      const children = await readdir(resolved.realPath, { withFileTypes: true })
      children.sort((left, right) => {
        const byType = Number(right.isDirectory()) - Number(left.isDirectory())
        return byType === 0 ? left.name.localeCompare(right.name) : byType
      })
      const entries = await Promise.all(children.slice(0, MAX_ENTRIES).map(async (entry) => {
        const childRelative = resolved.relativePath === '' ? entry.name : `${resolved.relativePath}/${entry.name}`
        return {
          ...(await listingEntry(resolved.realPath, entry)),
          displayPath: childRelative,
          targetKey: targetProvider.encode({ workspaceId: match[1], path: childRelative }),
        }
      }))
      const currentTargetKey = token === '' ? targetProvider.encode({ workspaceId: match[1], path: '' }) : token
      const parentPath = resolved.relativePath === '' ? null : (resolved.relativePath.split('/').slice(0, -1).join('/'))
      reply(req, res, auth, {
        ok: true,
        workspaceId: match[1],
        targetKey: currentTargetKey,
        parentTargetKey: parentPath === null ? '' : targetProvider.encode({ workspaceId: match[1], path: parentPath }),
        displayPath: resolved.displayPath,
        entries,
        truncated: children.length > MAX_ENTRIES,
      }, sendJson)
      return
    }

    const requested = url.searchParams.get('path') ?? ''
    let target
    try {
      target = await containPath(root, requested)
    } catch (error) {
      if (error?.code === 'outside-workspace' || error?.code === 'ENOENT') {
        sendError(res, 403, 'invalid-argument', error.code === 'ENOENT' ? '路径不存在' : '路径不在工作区内')
      } else {
        sendError(res, 400, 'invalid-argument', error instanceof Error ? error.message : '路径无效')
      }
      return
    }

    if (!match[2]) {
      sendError(res, 404, 'not-found', '缺少 /files 或 /file')
      return
    }

    if (match[2] === '/files') {
      let info
      try {
        info = await lstat(target)
      } catch {
        sendError(res, 404, 'not-found', '路径不存在')
        return
      }
      if (info.isSymbolicLink()) {
        try {
          info = await stat(target)
        } catch {
          sendError(res, 404, 'not-found', '链接目标不存在')
          return
        }
      }
      if (!info.isDirectory()) {
        sendError(res, 400, 'invalid-argument', '不是目录')
        return
      }
      const children = await readdir(target, { withFileTypes: true })
      children.sort((left, right) => {
        const byType = Number(right.isDirectory()) - Number(left.isDirectory())
        return byType === 0 ? left.name.localeCompare(right.name) : byType
      })
      const entries = await Promise.all(children.slice(0, MAX_ENTRIES).map((entry) => listingEntry(target, entry)))
      reply(req, res, auth, {
        ok: true,
        path: relative(root, target).split(sep).join('/'),
        entries,
        truncated: children.length > MAX_ENTRIES,
      }, sendJson)
      return
    }

    let offset
    let limit
    try {
      offset = intParam(url, 'offset', 0, Number.MAX_SAFE_INTEGER)
      limit = intParam(url, 'limit', DEFAULT_LINES, MAX_LINES)
      if (limit === 0) throw new Error('limit 必须大于 0')
    } catch (error) {
      sendError(res, 400, 'invalid-argument', error instanceof Error ? error.message : '查询参数无效')
      return
    }
    try {
      const page = await readPage(target, offset, limit)
      reply(req, res, auth, {
        ok: true,
        path: relative(root, target).split(sep).join('/'),
        offset,
        ...page,
      }, sendJson)
    } catch (error) {
      if (error?.code === 'binary') {
        sendError(res, 415, 'invalid-argument', error.message)
      } else if (error?.code === 'page-too-large') {
        sendError(res, 413, 'invalid-argument', error.message)
      } else if (error?.code === 'not-file') {
        sendError(res, 400, 'invalid-argument', error.message)
      } else if (error?.code === 'ENOENT') {
        sendError(res, 404, 'not-found', '文件不存在')
      } else if (error?.code === 'EISDIR') {
        sendError(res, 400, 'invalid-argument', '不是文件')
      } else {
        throw error
      }
    }
  }

  const workspaces = async (req, res) => {
    try {
      await route(req, res)
    } catch (error) {
      if (res.headersSent !== true) {
        sendError(res, 503, 'host-error', error instanceof Error ? error.message : '工作区请求失败', { retryable: true })
      } else {
        res.end()
      }
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: `${base}/workspaces`,
    auth: 'anonymous',
    handler: workspaces,
  }))
}
