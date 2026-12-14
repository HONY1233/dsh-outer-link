/**
 * Read-only Git facts for one registered workspace.
 *
 * Every command runs with `git -C <workspace root>` so an option-looking path
 * cannot move the repository, and the diff path is confined to the workspace
 * root before it reaches argv. Output is bounded; a huge diff or history page
 * reports `truncated` instead of holding the phone's request open.
 * @module dsh-mobile-gateway/git
 */
import { execFile } from 'node:child_process'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

import { sendError, sendJson } from './http.js'

const run = promisify(execFile)

/** Status and log reads share this bound. */
const READ_TIMEOUT_MS = 8000
/** Largest status/index output accepted from git. */
const MAX_STATUS_BYTES = 8 * 1024 * 1024
/** One diff page. */
const MAX_DIFF_BYTES = 200 * 1024
/** One history page. */
const DEFAULT_LOG = 20
const MAX_LOG = 100

/**
 * @param {string} root - real workspace root.
 * @param {string[]} args - git arguments (after `-C root`).
 * @param {{ timeoutMs?: number, maxBuffer?: number }} [limits] - command bounds.
 * @returns {Promise<string>} stdout.
 */
async function git(root, args, limits = {}) {
  const { stdout } = await run('git', ['-C', root, '-c', 'color.ui=false', ...args], {
    cwd: root,
    timeout: limits.timeoutMs ?? READ_TIMEOUT_MS,
    maxBuffer: limits.maxBuffer ?? MAX_STATUS_BYTES,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
  })
  return stdout
}

/**
 * Whether the workspace root itself is a repository (directory or gitfile).
 * @param {string} root - real workspace root.
 * @returns {Promise<boolean>} true when `.git` exists.
 */
async function isRepoRoot(root) {
  try {
    const info = await lstat(resolve(root, '.git'))
    return info.isDirectory() || info.isFile()
  } catch {
    return false
  }
}

/**
 * Parse `git status --porcelain=v2 --branch -z`.
 * @param {string} raw - NUL-separated output.
 * @returns {{ branch: string|null, detached: boolean, head: string|null, upstream: string|null, ahead: number|null, behind: number|null, counts: object, truncated: boolean }} status facts.
 */
function parseStatus(raw) {
  const records = raw.split('\0')
  const result = {
    branch: null,
    detached: false,
    head: null,
    upstream: null,
    ahead: null,
    behind: null,
    counts: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 },
    truncated: false,
  }
  for (const record of records) {
    if (record === '') continue
    if (record.startsWith('# branch.oid ')) {
      const oid = record.slice('# branch.oid '.length)
      result.head = oid !== '(initial)' ? oid.slice(0, 7) : null
      continue
    }
    if (record.startsWith('# branch.head ')) {
      const head = record.slice('# branch.head '.length)
      result.detached = head === '(detached)'
      result.branch = result.detached ? null : head
      continue
    }
    if (record.startsWith('# branch.upstream ')) {
      result.upstream = record.slice('# branch.upstream '.length)
      continue
    }
    if (record.startsWith('# branch.ab ')) {
      const match = /^\+(\d+) -(\d+)$/.exec(record.slice('# branch.ab '.length))
      if (match) {
        result.ahead = Number(match[1])
        result.behind = Number(match[2])
      }
      continue
    }
    if (record.startsWith('? ')) {
      result.counts.untracked += 1
      continue
    }
    if (record.startsWith('u ')) {
      result.counts.conflicted += 1
      continue
    }
    if (record.startsWith('1 ') || record.startsWith('2 ')) {
      // The XY field follows the record type: `1 XY ...`, `2 XY ...`.
      const xy = record.slice(2, 4)
      if (xy[0] !== '.' && xy[0] !== '?') result.counts.staged += 1
      if (xy[1] !== '.' && xy[1] !== '?') result.counts.unstaged += 1
      continue
    }
  }
  return result
}

/** @returns {string} `git status --porcelain=v2` output. */
async function statusOf(root) {
  return git(root, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'])
}

/**
 * Repository summary plus change counts.
 * @param {string} root - real workspace root.
 * @returns {Promise<object>} contract git row.
 */
export async function readGitSummary(root) {
  if (!(await isRepoRoot(root))) return { ok: true, isRepo: false }
  const status = parseStatus(await statusOf(root))
  return { ok: true, isRepo: true, root, name: root.split(sep).filter(Boolean).at(-1) ?? root, ...status }
}

/**
 * Confine a workspace-relative path and return it in git's `/` form.
 * @param {string} root - real workspace root.
 * @param {string} requested - relative path from the client.
 * @returns {Promise<string>} safe relative path.
 */
async function containPath(root, requested) {
  if (requested.includes('\0')) throw Object.assign(new Error('路径无效'), { code: 'invalid-path' })
  const candidate = requested === '' ? root : resolve(root, requested)
  const real = await realpath(candidate)
  const rel = relative(root, real)
  if (rel !== '' && (rel.startsWith('..') || isAbsolute(rel))) {
    throw Object.assign(new Error('路径不在工作区内'), { code: 'outside-workspace' })
  }
  return rel.split(sep).join('/')
}

/**
 * Unified diff for one path (or the whole tree), bounded.
 * @param {string} root - real workspace root.
 * @param {{ path: string, staged: boolean }} request - diff selection.
 * @returns {Promise<object>} contract diff page.
 */
export async function readGitDiff(root, { path: requested, staged }) {
  if (!(await isRepoRoot(root))) return { ok: true, isRepo: false }
  const selected = await containPath(root, requested)
  const args = ['diff', '--no-color', '--unified=3']
  if (staged) args.push('--cached')
  if (selected !== '') args.push('--', selected)
  const text = await git(root, args, { maxBuffer: MAX_DIFF_BYTES * 2 })
  const bytes = Buffer.byteLength(text, 'utf8')
  const truncated = bytes > MAX_DIFF_BYTES
  const body = truncated ? text.slice(0, MAX_DIFF_BYTES) : text
  return {
    ok: true,
    isRepo: true,
    path: selected,
    staged,
    text: body,
    bytes,
    truncated,
  }
}

/**
 * Recent commits, newest first.
 * @param {string} root - real workspace root.
 * @param {number} limit - requested page size.
 * @returns {Promise<object>} contract log page.
 */
export async function readGitLog(root, limit) {
  if (!(await isRepoRoot(root))) return { ok: true, isRepo: false, items: [] }
  let raw
  try {
    raw = await git(root, [
      'log',
      `-n${limit}`,
      '--pretty=format:%H%x1f%h%x1f%an%x1f%at%x1f%s%x1e',
    ])
  } catch (error) {
    // An initialized repository with no commits has no HEAD to walk.
    if (/does not have any commits|unknown revision|bad revision/i.test(String(error?.stderr ?? error?.message ?? ''))) {
      return { ok: true, isRepo: true, items: [], truncated: false }
    }
    throw error
  }
  const items = raw
    .split('\x1e')
    .map((record) => record.trim())
    .filter((record) => record !== '')
    .map((record) => {
      const [hash, shortHash, author, seconds, subject] = record.split('\x1f')
      return {
        hash,
        shortHash,
        author,
        time: Number(seconds) * 1000,
        subject,
      }
    })
  return { ok: true, isRepo: true, items, truncated: items.length >= limit }
}

/**
 * Read one Git query for a workspace.
 * @param {object} workspace - registry workspace.
 * @param {string} action - '' for summary, '/diff', or '/log'.
 * @param {URL} url - request URL.
 * @returns {Promise<object>} contract body.
 */
export async function readWorkspaceGit(workspace, action, url) {
  let root
  try {
    root = await realpath(workspace.path)
  } catch {
    throw Object.assign(new Error('工作区目录不存在'), { status: 404, code: 'not-found' })
  }
  if (action === '') return readGitSummary(root)
  if (action === '/diff') {
    return readGitDiff(root, {
      path: url.searchParams.get('path') ?? '',
      staged: url.searchParams.get('staged') === '1',
    })
  }
  const parsed = Number(url.searchParams.get('limit') ?? DEFAULT_LOG)
  const limit = Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, MAX_LOG) : DEFAULT_LOG
  return readGitLog(root, limit)
}

/**
 * Map a Git failure onto a contract error.
 * @param {object} res - response.
 * @param {unknown} error - thrown value.
 * @returns {void}
 */
export function sendGitError(res, error) {
  if (error?.code === 'ENOENT') {
    sendError(res, 503, 'host-error', '宿主没有安装 git', { retryable: false })
    return
  }
  if (error?.code === 'outside-workspace' || error?.code === 'invalid-path') {
    sendError(res, 403, 'invalid-argument', error.message)
    return
  }
  if (error?.status === 404) {
    sendError(res, 404, 'not-found', error.message)
    return
  }
  const timedOut = error?.killed === true || error?.signal === 'SIGTERM'
  sendError(res, timedOut ? 504 : 503, 'host-error', timedOut ? 'git 命令超时' : 'git 命令失败', {
    retryable: !timedOut,
    ...(timedOut ? {} : { details: { stderr: String(error?.stderr ?? '').slice(0, 500) } }),
  })
}
