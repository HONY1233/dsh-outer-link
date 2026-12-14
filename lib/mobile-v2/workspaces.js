/**
 * Workspace routes: the Host's registered workspaces, one directory listing,
 * and one bounded text page of a file inside a workspace.
 *
 * Every read is rooted at a directory the Host registered, and a path that
 * resolves outside that root (through `..` or a symlink) is refused. The
 * gateway never turns a workspace id into an arbitrary filesystem browser.
 * @module dsh-mobile-gateway/workspaces
 */
import { createReadStream } from 'node:fs'
import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'

import { authenticate, reply } from './auth.js'
import { readWorkspaceGit, sendGitError } from './git.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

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
function workspaceRow(workspace) {
  return {
    workspaceId: String(workspace.id),
    title: typeof workspace.title === 'string' ? workspace.title : '',
    path: typeof workspace.path === 'string' ? workspace.path : '',
    sessionIds: Array.isArray(workspace.sessionIds) ? workspace.sessionIds.map(String) : [],
    ...(typeof workspace.createdAt === 'string' ? { createdAt: workspace.createdAt } : {}),
    ...(typeof workspace.updatedAt === 'string' ? { updatedAt: workspace.updatedAt } : {}),
  }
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
export function registerWorkspaceRoutes(ctx, config) {
  const base = config.basePath

  const route = async (req, res) => {
    const auth = authenticate(req)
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
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const suffix = url.pathname.slice(`${base}/workspaces`.length)

    if (suffix === '' || suffix === '/') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET, HEAD' } })
        return
      }
      reply(req, res, auth, { ok: true, items: registry.list().map(workspaceRow) }, sendJson)
      return
    }

    const match = /^\/([A-Za-z0-9_-]+)(\/files|\/file|\/git(?:\/(diff|log))?)?$/.exec(suffix)
    if (!match) {
      sendError(res, 404, 'not-found', '工作区不存在')
      return
    }
    if (req.method !== 'GET') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
      return
    }
    const workspace = workspaceOf(registry, match[1])
    if (workspace === undefined) {
      sendError(res, 404, 'not-found', '工作区不存在')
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
