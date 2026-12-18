/**
 * Local Host edition lifecycle primitives (M4-06, supplement §6.4).
 *
 * Covers the parts of the local edition that do not require an embedded Node
 * engine: durable session JSONL under an explicit `DSH_SESSION_ROOT`, a
 * versioned `(edition, instanceId)`-keyed install cache that never touches the
 * session root, explicit redacted export, low-battery policy (pauses chunk
 * uploads/probes only; never stops the engine or changes `phase`), and the
 * loopback-only plus optional outbound local line set.
 * @module dsh-mobile-v1/local-lifecycle
 */
import { createHash, randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

import { EDITIONS } from './local-edition.js'
import { LINE_CHANNELS } from './diagnostics.js'
import { redactValue } from './redaction.js'

/** Schema version stamped into every durable session log line. */
export const LOCAL_SESSION_LOG_SCHEMA = 1
/** Schema version stored in the overwrite-install cache. */
export const LOCAL_INSTALL_CACHE_SCHEMA = 1
/** Schema version of the explicit user export bundle. */
export const LOCAL_EXPORT_SCHEMA = 1

/** Maximum bytes for one serialized session log line. */
export const MAX_SESSION_LOG_LINE_BYTES = 1024 * 1024

/** Ephemeral live-only event types that are never written to the durable log. */
export const EPHEMERAL_EVENT_TYPES = Object.freeze(new Set([
  'assistant/chunk',
  'approval/requested',
  'approval/resolved',
  'approval/expired',
  'question/requested',
  'question/resolved',
  'session/heartbeat',
  'stale-cursor',
]))

const SESSION_ID = /^[A-Za-z0-9_.-]{1,128}$/

function fail(code, extra = {}) {
  return { ok: false, code, ...extra }
}

function checkSessionId(sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId) || sessionId === '.' || sessionId === '..') {
    throw new Error('dsh-mobile-v1: invalid local session id')
  }
  return sessionId
}

function checkRoot(root, label) {
  if (typeof root !== 'string' || root === '' || !isAbsolute(root)) {
    throw new Error(`dsh-mobile-v1: ${label} must be an absolute path`)
  }
  return root
}

/**
 * Resolve one session log path under the explicit root and reject escapes.
 * @param {string} sessionRoot - explicit `DSH_SESSION_ROOT`.
 * @param {string} sessionId - session identifier.
 * @returns {string} absolute JSONL path inside `sessionRoot`.
 */
export function sessionLogPath(sessionRoot, sessionId) {
  const root = checkRoot(sessionRoot, 'DSH_SESSION_ROOT')
  const id = checkSessionId(sessionId)
  const target = resolve(root, `${id}.jsonl`)
  const rel = relative(resolve(root), target)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('dsh-mobile-v1: session log escapes DSH_SESSION_ROOT')
  }
  return target
}

/**
 * Whether an event type is durable and allowed in the session JSONL log.
 * @param {string} type - event type.
 * @returns {boolean} false for live-only frames.
 */
export function isDurableEventType(type) {
  return typeof type === 'string' && type !== '' && !EPHEMERAL_EVENT_TYPES.has(type)
}

function atomicWriteOwnerOnly(path, text) {
  const dir = dirname(path)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, text, { mode: 0o600 })
  renameSync(tmp, path)
  chmodSync(path, 0o600)
}

/**
 * Durable session JSONL store rooted at an explicit `DSH_SESSION_ROOT`.
 * Ephemeral SSE frames are skipped; malformed logs fail closed instead of
 * silently dropping events. Rebuild exposes durable events only and never
 * resurrects jobs.
 * @param {{ sessionRoot: string }} input - explicit session root.
 * @returns {{
 *   append: (sessionId: string, event: object) => { ok: boolean, written: boolean, code?: string },
 *   read: (sessionId: string) => { ok: true, events: object[] } | { ok: false, code: string },
 *   rebuild: (sessionId: string) => { ok: true, events: object[], jobs: object[], jobsResurrected: false, interruptedTurns: number[] } | { ok: false, code: string },
 *   listSessions: () => string[],
 *   pathFor: (sessionId: string) => string,
 * }} session log store.
 */
export function createSessionLog(input = {}) {
  const root = checkRoot(input.sessionRoot, 'DSH_SESSION_ROOT')

  const read = (sessionId) => {
    const file = sessionLogPath(root, sessionId)
    if (!existsSync(file)) return { ok: true, events: [] }
    const lines = readFileSync(file, 'utf8').split('\n')
    const events = []
    for (const line of lines) {
      if (line.trim() === '') continue
      let parsed
      try {
        parsed = JSON.parse(line)
      } catch {
        return fail('session-log-corrupt')
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
        || parsed.schema !== LOCAL_SESSION_LOG_SCHEMA
        || parsed.sessionId !== sessionId
        || !parsed.event || typeof parsed.event !== 'object' || Array.isArray(parsed.event)
        || typeof parsed.event.type !== 'string') {
        return fail('session-log-corrupt')
      }
      events.push(parsed.event)
    }
    return { ok: true, events }
  }

  const append = (sessionId, event) => {
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string' || event.type === '') {
      return fail('session-event-invalid')
    }
    if (!isDurableEventType(event.type)) return { ok: true, written: false }
    const line = `${JSON.stringify({
      schema: LOCAL_SESSION_LOG_SCHEMA,
      sessionId,
      event,
    })}\n`
    if (Buffer.byteLength(line, 'utf8') > MAX_SESSION_LOG_LINE_BYTES) {
      return fail('session-event-too-large')
    }
    const file = sessionLogPath(root, sessionId)
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    chmodSync(dirname(file), 0o700)
    writeFileSync(file, line, { mode: 0o600, flag: 'a' })
    chmodSync(file, 0o600)
    return { ok: true, written: true }
  }

  const rebuild = (sessionId) => {
    const loaded = read(sessionId)
    if (!loaded.ok) return loaded
    const started = new Set()
    const ended = new Set()
    for (const event of loaded.events) {
      if (typeof event.data?.turn !== 'number') continue
      if (event.type === 'turn/start') started.add(event.data.turn)
      if (event.type === 'turn/end') ended.add(event.data.turn)
    }
    const interruptedTurns = [...started].filter((turn) => !ended.has(turn)).sort((a, b) => a - b)
    return {
      ok: true,
      events: loaded.events,
      jobs: [],
      jobsResurrected: false,
      interruptedTurns,
    }
  }

  const listSessions = () => {
    if (!existsSync(root)) return []
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl'))
      .map((entry) => entry.name.slice(0, -'.jsonl'.length))
      .filter((id) => SESSION_ID.test(id))
      .sort()
  }

  return {
    append,
    read,
    rebuild,
    listSessions,
    pathFor: (sessionId) => sessionLogPath(root, sessionId),
  }
}

function cacheFileName(edition, instanceId) {
  if (!EDITIONS.includes(edition)) throw new Error('dsh-mobile-v1: invalid edition')
  if (typeof instanceId !== 'string' || instanceId === '') throw new Error('dsh-mobile-v1: instanceId required')
  const digest = createHash('sha256').update(instanceId).digest('hex').slice(0, 32)
  return `cache-${edition}-${digest}.json`
}

/**
 * Versioned overwrite-install cache keyed by `(edition, instanceId)`.
 * Schema or key mismatches reset only that cache entry; the session root is
 * never cleared, moved or rewritten by cache reconciliation.
 * @param {{ root: string }} input - cache directory.
 * @returns {{
 *   key: (edition: string, instanceId: string) => string,
 *   load: (input: { edition: string, instanceId: string }) => { ok: true, hit: boolean, data?: unknown, reset: boolean },
 *   save: (input: { edition: string, instanceId: string, data?: unknown }) => { ok: true, path: string },
 *   clear: (input: { edition: string, instanceId: string }) => { ok: true },
 *   reconcile: (input: { edition: string, instanceId: string, sessionRoot: string }) => { ok: true, cacheReset: boolean, sessionRootPreserved: true },
 * }} install cache.
 */
export function createInstallCache(input = {}) {
  const root = checkRoot(input.root, 'cache root')

  const pathFor = (edition, instanceId) => join(root, cacheFileName(edition, instanceId))
  const clear = ({ edition, instanceId }) => {
    const path = pathFor(edition, instanceId)
    if (existsSync(path)) {
      try { writeFileSync(path, '', { mode: 0o600 }) } catch { /* ignore */ }
      // Truncating is enough for tests; real callers replace via save.
      const fresh = JSON.stringify({ schema: LOCAL_INSTALL_CACHE_SCHEMA, edition, instanceId, data: null })
      atomicWriteOwnerOnly(path, `${fresh}\n`)
    }
    return { ok: true }
  }

  return {
    key: (edition, instanceId) => cacheFileName(edition, instanceId),
    load({ edition, instanceId }) {
      const path = pathFor(edition, instanceId)
      if (!existsSync(path)) return { ok: true, hit: false, reset: false }
      let parsed
      try {
        parsed = JSON.parse(readFileSync(path, 'utf8'))
      } catch {
        atomicWriteOwnerOnly(path, `${JSON.stringify({
          schema: LOCAL_INSTALL_CACHE_SCHEMA,
          edition,
          instanceId,
          data: null,
        })}\n`)
        return { ok: true, hit: false, reset: true }
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
        || parsed.schema !== LOCAL_INSTALL_CACHE_SCHEMA
        || parsed.edition !== edition
        || parsed.instanceId !== instanceId
        || parsed.data === undefined) {
        atomicWriteOwnerOnly(path, `${JSON.stringify({
          schema: LOCAL_INSTALL_CACHE_SCHEMA,
          edition,
          instanceId,
          data: null,
        })}\n`)
        return { ok: true, hit: false, reset: true }
      }
      return { ok: true, hit: true, data: parsed.data, reset: false }
    },
    save({ edition, instanceId, data }) {
      const path = pathFor(edition, instanceId)
      atomicWriteOwnerOnly(path, `${JSON.stringify({
        schema: LOCAL_INSTALL_CACHE_SCHEMA,
        edition,
        instanceId,
        data: data ?? null,
      })}\n`)
      return { ok: true, path }
    },
    clear,
    reconcile({ edition, instanceId, sessionRoot }) {
      if (typeof sessionRoot !== 'string' || sessionRoot === '' || !isAbsolute(sessionRoot)) {
        return fail('local-config-invalid')
      }
      const sessionDir = sessionRoot
      const before = existsSync(sessionDir)
      const entry = pathFor(edition, instanceId)
      let cacheReset = false
      if (existsSync(entry)) {
        let valid = false
        try {
          const parsed = JSON.parse(readFileSync(entry, 'utf8'))
          valid = Boolean(parsed && parsed.schema === LOCAL_INSTALL_CACHE_SCHEMA
            && parsed.edition === edition && parsed.instanceId === instanceId)
        } catch {
          valid = false
        }
        if (!valid) {
          atomicWriteOwnerOnly(entry, `${JSON.stringify({
            schema: LOCAL_INSTALL_CACHE_SCHEMA,
            edition,
            instanceId,
            data: null,
          })}\n`)
          cacheReset = true
        }
      }
      if (before !== existsSync(sessionDir)) {
        return { ok: false, code: 'session-root-mutated' }
      }
      return { ok: true, cacheReset, sessionRootPreserved: true }
    },
  }
}

/**
 * Low-battery policy: pauses background chunk transfers and probes only.
 * It never stops the engine and never changes `phase`.
 * @param {{ threshold?: number }} [options] - low-battery threshold (0..1).
 * @returns {{
 *   evaluate: (input: { level: number, charging?: boolean }) => { low: boolean, allowChunks: boolean, allowProbes: boolean, allowInteractive: boolean, engineKeepRunning: true, phaseUnchanged: true },
 *   budgetBytes: (baseBytes: number, battery: { level: number, charging?: boolean }) => number,
 * }} policy.
 */
export function createLowBatteryPolicy(options = {}) {
  const threshold = typeof options.threshold === 'number' && options.threshold >= 0 && options.threshold <= 1
    ? options.threshold
    : 0.15
  const evaluate = (input = {}) => {
    const level = typeof input.level === 'number' && Number.isFinite(input.level) ? input.level : 1
    const charging = input.charging === true
    const low = !charging && level <= threshold
    return {
      low,
      allowChunks: !low,
      allowProbes: !low,
      allowInteractive: true,
      engineKeepRunning: true,
      phaseUnchanged: true,
    }
  }
  return {
    evaluate,
    budgetBytes(baseBytes, battery) {
      if (!Number.isSafeInteger(baseBytes) || baseBytes < 0) throw new Error('dsh-mobile-v1: base budget must be a non-negative integer')
      return evaluate(battery).allowChunks ? baseBytes : 0
    },
  }
}

/**
 * Explicit user export bundle. Contains durable session events only, with
 * secrets redacted; credentials/devices are never included. Clearing app data
 * or uninstalling loses the local store, so callers must invoke this before
 * destructive actions.
 * @param {{ sessionRoot: string }} input - explicit session root.
 * @returns {{
 *   build: (input: { edition: string, instanceId: string, sessionIds?: string[], now?: number }) => { ok: true, bundle: object } | { ok: false, code: string },
 *   write: (input: { edition: string, instanceId: string, sessionIds?: string[], outputPath: string, now?: number }) => { ok: true, path: string, sessionCount: number } | { ok: false, code: string },
 * }} exporter.
 */
export function createLocalExporter(input = {}) {
  const log = createSessionLog({ sessionRoot: input.sessionRoot })
  const build = ({ edition, instanceId, sessionIds, now } = {}) => {
    if (!EDITIONS.includes(edition)) return fail('export-invalid')
    if (typeof instanceId !== 'string' || instanceId === '') return fail('export-invalid')
    const ids = Array.isArray(sessionIds) ? sessionIds.map((id) => checkSessionId(id)) : log.listSessions()
    const sessions = []
    for (const id of ids) {
      const rebuilt = log.rebuild(id)
      if (!rebuilt.ok) return fail(rebuilt.code)
      sessions.push({ id, events: redactValue(rebuilt.events) })
    }
    return {
      ok: true,
      bundle: {
        schema: LOCAL_EXPORT_SCHEMA,
        exportedAt: Number.isFinite(now) ? now : Date.now(),
        edition,
        instanceId,
        sessions,
        jobs: [],
        warnings: ['export-excludes-credentials-and-jobs'],
      },
    }
  }
  return {
    build,
    write(input) {
      const outputPath = checkRoot(input?.outputPath, 'export outputPath')
      const built = build(input)
      if (!built.ok) return built
      atomicWriteOwnerOnly(outputPath, `${JSON.stringify(built.bundle, null, 2)}\n`)
      return { ok: true, path: outputPath, sessionCount: built.bundle.sessions.length }
    },
  }
}

/**
 * Build the local edition line set: exactly one loopback line plus optional
 * validated outbound host lines. Local edition never advertises a public
 * tunnel by default.
 * @param {{ port: number, outboundLines?: object[] }} input - local listen port and optional outbound lines.
 * @returns {Array<{ url: string, name: string, transport: 'http', source: 'host', channel: string }>} lines (max 16).
 */
export function buildLocalEditionLines(input = {}) {
  const port = input.port
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error('dsh-mobile-v1: local port must be 1..65535')
  }
  const lines = [{
    url: `http://127.0.0.1:${port}`,
    name: '本机',
    transport: 'http',
    source: 'host',
    channel: 'lan',
  }]
  const seen = new Set([`http://127.0.0.1:${port}`])
  for (const row of Array.isArray(input.outboundLines) ? input.outboundLines : []) {
    if (lines.length >= 16) break
    if (!row || typeof row !== 'object' || typeof row.url !== 'string' || row.url === '') continue
    if (!LINE_CHANNELS.includes(row.channel)) continue
    let url
    try { url = new URL(row.url) } catch { continue }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && row.channel === 'lan')) continue
    const normalized = row.url.replace(/\/+$/, '')
    if (seen.has(normalized)) continue
    seen.add(normalized)
    lines.push({
      url: row.url,
      name: typeof row.name === 'string' && row.name !== '' ? row.name : row.channel,
      transport: 'http',
      source: 'host',
      channel: row.channel,
    })
  }
  return lines
}
