/**
 * Session terminals for the mobile client.
 *
 * A terminal is a persistent interactive shell started through the Host's
 * subprocess provider in the Session's working directory. Output is kept as a
 * bounded rolling window of ANSI-stripped text, so the phone polls increments
 * instead of holding a duplex socket open. Terminals are per paired device and
 * session; nothing on the wire chooses a shell, directory, or environment.
 *
 * This is an admin capability: the shell runs with the Host user's own
 * permissions, exactly like the Web sidebar's user terminals.
 * @module dsh-mobile-gateway/terminals
 */
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'

import { replayableWrite, requestIdFromRequest, sharedActivationGate } from './activation-gate.js'
import { sendError } from './http.js'

/** Terminals one session may keep at once. */
const MAX_PER_SESSION = 4
/** Terminals one paired device may keep across sessions. */
const MAX_PER_DEVICE = 12
/** Retained output per terminal. */
const MAX_BUFFER_BYTES = 256 * 1024
/** One output chunk; the phone receives several per poll. */
const MAX_CHUNK_CHARS = 4096
/** One output response. */
const MAX_RESPONSE_BYTES = 64 * 1024
/** One input line. */
const MAX_INPUT_BYTES = 8192
/** Killed after this long without a send or output read. */
const IDLE_MS = 30 * 60 * 1000
/** Grace for provider termination. */
const GRACE_MS = 1500

/** `${deviceId}\u0000${sessionId}` → Map<terminalId, terminal>. */
const sessions = new Map()

/**
 * Strip terminal control sequences so the phone can render a shell transcript
 * as plain text. Line structure survives; colors, cursor moves and bracketed
 * paste toggles do not.
 * @param {string} raw - decoded terminal output.
 * @returns {string} display text.
 */
function clean(raw) {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
}

/**
 * Push cleaned text into the rolling window, splitting oversized writes.
 * @param {object} terminal - live terminal record.
 * @param {string} text - already cleaned text.
 * @returns {void}
 */
function append(terminal, text) {
  if (text === '') return
  for (let offset = 0; offset < text.length; offset += MAX_CHUNK_CHARS) {
    const chunk = text.slice(offset, offset + MAX_CHUNK_CHARS)
    terminal.seq += 1
    terminal.chunks.push({ seq: terminal.seq, text: chunk })
    terminal.bytes += Buffer.byteLength(chunk, 'utf8')
  }
  while (terminal.bytes > MAX_BUFFER_BYTES && terminal.chunks.length > 1) {
    const removed = terminal.chunks.shift()
    terminal.bytes -= Buffer.byteLength(removed.text, 'utf8')
    terminal.droppedBefore = removed.seq
  }
  terminal.lastOutputAt = Date.now()
  terminal.lastUsedAt = Date.now()
}

/**
 * Move one terminal's idle deadline.
 * @param {object} terminal - live terminal record.
 * @returns {void}
 */
function touch(terminal) {
  terminal.lastUsedAt = Date.now()
  if (terminal.idleTimer !== undefined) clearTimeout(terminal.idleTimer)
  terminal.idleTimer = setTimeout(() => {
    void closeTerminal(terminal)
  }, IDLE_MS)
  terminal.idleTimer.unref?.()
}

/**
 * Select the interactive shell. Only host-owned choices reach argv.
 * @returns {{ argv: string[], shell: string }} shell invocation.
 */
function shellFor() {
  const configured = typeof process.env.SHELL === 'string' ? process.env.SHELL : ''
  if (configured.startsWith('/')) {
    const name = basename(configured)
    if (['bash', 'zsh', 'fish', 'sh'].includes(name)) {
      return { argv: [configured, '-i'], shell: configured }
    }
    if (['pwsh', 'powershell'].includes(name)) {
      return { argv: [configured, '-NoLogo'], shell: configured }
    }
  }
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec ?? 'cmd.exe'
    return { argv: [comspec], shell: comspec }
  }
  return { argv: ['/bin/bash', '-i'], shell: '/bin/bash' }
}

/**
 * Find one session summary.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @returns {Promise<any|undefined>} summary.
 */
async function sessionSummary(controller, sessionId) {
  const value = await controller.list({}, AbortSignal.timeout(15_000))
  const items = Array.isArray(value?.items) ? value.items : []
  return items.find((item) => item.sessionId === sessionId)
}

/**
 * Create one shell in the session working directory.
 * @param {object} ctx - plugin context.
 * @param {object} auth - authenticated device.
 * @param {any} controller - session controller.
 * @param {string} sessionId - owning session.
 * @param {{ cols?: number, rows?: number }} body - dimensions.
 * @returns {Promise<object>} contract terminal row.
 */
async function createTerminal(ctx, auth, controller, sessionId, body) {
  const subprocess = (() => {
    try {
      return ctx.get('subprocess') ?? null
    } catch {
      return null
    }
  })()
  if (subprocess === null || typeof subprocess.spawnTerminal !== 'function') {
    throw Object.assign(new Error('宿主没有提供终端服务'), { status: 503, code: 'terminal-unavailable' })
  }
  const summary = await sessionSummary(controller, sessionId)
  if (summary === undefined) throw Object.assign(new Error('会话不存在'), { status: 404, code: 'not-found' })
  const cwd = typeof summary.cwd === 'string' && summary.cwd !== '' ? summary.cwd : ''
  if (cwd === '') throw Object.assign(new Error('会话没有工作目录，无法打开终端'), { status: 400, code: 'invalid-argument' })
  let info
  try {
    info = await stat(cwd)
  } catch {
    throw Object.assign(new Error('会话工作目录不存在'), { status: 400, code: 'invalid-argument' })
  }
  if (!info.isDirectory()) throw Object.assign(new Error('会话工作目录不是目录'), { status: 400, code: 'invalid-argument' })

  const key = `${auth.device.deviceId}\u0000${sessionId}`
  let owned = sessions.get(key)
  if (owned === undefined) {
    owned = new Map()
    sessions.set(key, owned)
  }
  if (owned.size >= MAX_PER_SESSION) {
    throw Object.assign(new Error(`每个会话最多保留 ${MAX_PER_SESSION} 个终端`), { status: 409, code: 'terminal-limit' })
  }
  let deviceCount = 0
  for (const [mapKey, map] of sessions) {
    if (mapKey.startsWith(`${auth.device.deviceId}\u0000`)) deviceCount += map.size
  }
  if (deviceCount >= MAX_PER_DEVICE) {
    throw Object.assign(new Error(`这台设备最多保留 ${MAX_PER_DEVICE} 个终端`), { status: 409, code: 'terminal-limit' })
  }

  const cols = clampDimension(body?.cols, 100, 20, 300)
  const rows = clampDimension(body?.rows, 30, 8, 120)
  const { argv, shell } = shellFor()
  let handle
  try {
    handle = await subprocess.spawnTerminal({
      argv,
      cwd,
      env: {
        TERM: 'xterm-256color',
        PS1: '\\w $ ',
        HISTFILE: '/dev/null',
        HISTCONTROL: 'ignoredups',
      },
      rows,
      cols,
      terminalType: 'xterm-256color',
      shellActivity: true,
      graceMs: GRACE_MS,
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : '终端启动失败'), {
      status: 503,
      code: 'terminal-unavailable',
    })
  }

  const terminal = {
    id: randomUUID(),
    deviceId: auth.device.deviceId,
    sessionId,
    handle,
    shell,
    cwd,
    cols,
    rows,
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
    lastOutputAt: Date.now(),
    running: true,
    exitCode: null,
    signal: null,
    chunks: [],
    seq: 0,
    bytes: 0,
    droppedBefore: 0,
    idleTimer: undefined,
  }
  owned.set(terminal.id, terminal)

  handle.output.setEncoding('utf8')
  handle.output.on('data', (data) => {
    append(terminal, clean(String(data)))
  })
  handle.done.then((outcome) => {
    terminal.running = false
    terminal.exitCode = outcome?.exitCode ?? null
    terminal.signal = outcome?.signal ?? null
    append(terminal, `\n[进程已退出 code=${terminal.exitCode ?? 'signal'}]\n`)
    touch(terminal)
  }).catch((error) => {
    terminal.running = false
    append(terminal, `\n[终端已断开: ${error instanceof Error ? error.message : String(error)}]\n`)
    touch(terminal)
  })
  touch(terminal)
  return rowOf(terminal)
}

/**
 * @param {unknown} value - requested dimension.
 * @param {number} fallback - default.
 * @param {number} min - lower bound.
 * @param {number} max - upper bound.
 * @returns {number} integer dimension.
 */
function clampDimension(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

/** @param {object} terminal - live terminal. @returns {object} contract row. */
function rowOf(terminal) {
  return {
    terminalId: terminal.id,
    shell: terminal.shell,
    cwd: terminal.cwd,
    running: terminal.running,
    ...(terminal.exitCode === null ? {} : { exitCode: terminal.exitCode }),
    ...(terminal.signal === null ? {} : { signal: terminal.signal }),
    cols: terminal.cols,
    rows: terminal.rows,
    createdAt: terminal.createdAt,
  }
}

/**
 * Terminate one terminal and drop it from the registry.
 * @param {object} terminal - live terminal.
 * @returns {Promise<void>} after cleanup attempt.
 */
async function closeTerminal(terminal) {
  if (terminal.idleTimer !== undefined) clearTimeout(terminal.idleTimer)
  terminal.idleTimer = undefined
  const map = sessions.get(`${terminal.deviceId}\u0000${terminal.sessionId}`)
  map?.delete(terminal.id)
  if (map !== undefined && map.size === 0) sessions.delete(`${terminal.deviceId}\u0000${terminal.sessionId}`)
  try {
    await terminal.handle.terminate()
  } catch {
    // The provider retains cleanup responsibility; the registry entry is gone.
  }
}

/**
 * Resolve one terminal owned by this device and session.
 * @param {object} auth - authenticated device.
 * @param {string} sessionId - session id.
 * @param {string} terminalId - terminal id.
 * @returns {object|undefined} live terminal.
 */
function terminalOf(auth, sessionId, terminalId) {
  return sessions.get(`${auth.device.deviceId}\u0000${sessionId}`)?.get(terminalId)
}

/**
 * Dispatch one terminal request.
 * @param {object} ctx - plugin context.
 * @param {any} controller - session controller.
 * @param {object} auth - authenticated device.
 * @param {string} sessionId - session id.
 * @param {string} terminalId - terminal id, or '' for the collection.
 * @param {'input'|'output'|null} action - sub-action.
 * @param {import('node:http').IncomingMessage} req - request.
 * @param {import('node:http').ServerResponse} res - response.
 * @param {(req: any, res: any, auth: any, body: object, send: any) => void} reply - sealed reply helper.
 * @param {any} sendJson - JSON writer.
 * @param {URL} url - request URL.
 * @param {{ activationGate?: ReturnType<typeof sharedActivationGate> }} [options] - replay gate.
 * @returns {Promise<void>}
 */
export async function handleTerminalRequest(ctx, controller, auth, sessionId, terminalId, action, req, res, reply, sendJson, url, options = {}) {
  const activationGate = options.activationGate ?? sharedActivationGate()
  const sendWriteFailure = (write) => {
    sendError(res, write.status, write.code, write.message ?? '激活窗口写失败', {
      ...(write.retryable === undefined ? {} : { retryable: write.retryable }),
      ...(write.reuseRequestId === true ? { details: { reuseRequestId: true } } : {}),
    })
  }
  if (terminalId === '') {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const owned = sessions.get(`${auth.device.deviceId}\u0000${sessionId}`)
      const items = owned === undefined ? [] : [...owned.values()].map(rowOf)
      reply(req, res, auth, { ok: true, items }, sendJson)
      return
    }
    if (req.method === 'POST') {
      const write = await replayableWrite(activationGate, {
        kind: 'management',
        requestId: requestIdFromRequest(req, auth.body),
        run: async () => ({ ok: true, terminal: await createTerminal(ctx, auth, controller, sessionId, auth.body ?? {}) }),
      })
      if (!write.ok) {
        sendWriteFailure(write)
        return
      }
      reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
      return
    }
    sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET, POST' } })
    return
  }

  if (action === 'input') {
    if (req.method !== 'POST') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
      return
    }
    const write = await replayableWrite(activationGate, {
      kind: 'management',
      requestId: requestIdFromRequest(req, auth.body),
      run: async () => {
        const terminal = terminalOf(auth, sessionId, terminalId)
        if (terminal === undefined) {
          throw Object.assign(new Error('终端不存在'), { status: 404, code: 'not-found' })
        }
        if (!terminal.running) {
          throw Object.assign(new Error('终端进程已退出'), { status: 409, code: 'terminal-exited' })
        }
        const text = typeof auth.body?.text === 'string' ? auth.body.text : ''
        if (Buffer.byteLength(text, 'utf8') > MAX_INPUT_BYTES) {
          throw Object.assign(new Error(`单次输入最多 ${MAX_INPUT_BYTES} 字节`), { status: 413, code: 'invalid-argument' })
        }
        if (text.includes('\0')) {
          throw Object.assign(new Error('输入包含 NUL'), { status: 400, code: 'invalid-argument' })
        }
        const submit = auth.body?.submit !== false
        const data = submit && !text.endsWith('\n') ? `${text}\n` : text
        await terminal.handle.write(data)
        touch(terminal)
        return { ok: true }
      },
    })
    if (!write.ok) {
      sendWriteFailure(write)
      return
    }
    reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
    return
  }

  if (action === 'output') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
      return
    }
    const terminal = terminalOf(auth, sessionId, terminalId)
    if (terminal === undefined) {
      sendError(res, 404, 'not-found', '终端不存在')
      return
    }
    const parsed = Number(url.searchParams.get('after') ?? 0)
    const after = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0
    const first = terminal.chunks[0]?.seq ?? terminal.seq + 1
    const chunks = []
    let bytes = 0
    let hasMore = false
    for (const chunk of terminal.chunks) {
      if (chunk.seq <= after) continue
      const size = Buffer.byteLength(chunk.text, 'utf8')
      if (bytes + size > MAX_RESPONSE_BYTES) {
        hasMore = true
        break
      }
      chunks.push(chunk)
      bytes += size
    }
    touch(terminal)
    reply(req, res, auth, {
      ok: true,
      chunks,
      next: chunks.length === 0 ? after : chunks.at(-1).seq,
      running: terminal.running,
      ...(terminal.exitCode === null ? {} : { exitCode: terminal.exitCode }),
      ...(terminal.signal === null ? {} : { signal: terminal.signal }),
      truncated: after < terminal.droppedBefore || (after > 0 && after < first - 1),
      hasMore,
    }, sendJson)
    return
  }

  if (req.method === 'DELETE') {
    const write = await replayableWrite(activationGate, {
      kind: 'management',
      requestId: requestIdFromRequest(req, auth.body),
      run: async () => {
        const terminal = terminalOf(auth, sessionId, terminalId)
        if (terminal === undefined) {
          throw Object.assign(new Error('终端不存在'), { status: 404, code: 'not-found' })
        }
        await closeTerminal(terminal)
        return { ok: true }
      },
    })
    if (!write.ok) {
      sendWriteFailure(write)
      return
    }
    reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
    return
  }
  sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET, POST, DELETE' } })
}

/**
 * Stop every terminal when the plugin unloads.
 * @param {object} ctx - plugin context.
 * @returns {void}
 */
export function installTerminalCleanup(ctx) {
  ctx.effect(() => () => {
    for (const owned of sessions.values()) {
      for (const terminal of owned.values()) {
        if (terminal.idleTimer !== undefined) clearTimeout(terminal.idleTimer)
        void terminal.handle.terminate().catch(() => {})
      }
    }
    sessions.clear()
  })
}
