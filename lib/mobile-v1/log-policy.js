/**
 * Diagnostic log rotation, retention and UTC+8 timestamp policy (supplement
 * §4.4/§4.10.5, M3-08).
 *
 * Records are JSON lines with a fixed UTC+8 `time` string plus level, message
 * and structured facts. Every record passes through the single redaction tap
 * before hitting disk, so credentials, tickets, paths and free-text `details`
 * never enter the diagnostic log. Rotation keeps at most `maxFiles` files
 * (default 3: active + `.1` + `.2`), each at most `maxBytes` (default 1 MiB);
 * files older than the retention window (default 7 days) are
 * pruned. The timestamp is wall-clock formatting only — expiry and
 * request-dedup windows must use their monotonic clock and never this helper.
 * @module dsh-mobile-v1/log-policy
 */
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { basename, join } from 'node:path'

import { redactValue } from './redaction.js'

/** Rotation size per diagnostic log file (1 MiB). */
export const LOG_MAX_BYTES = 1024 * 1024
/** Total diagnostic log files kept (active + two rotations). */
export const LOG_MAX_FILES = 3
/** Diagnostic log retention window (7 days). */
export const LOG_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
/** Fixed UTC+8 offset used for diagnostic log timestamps. */
export const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000

function pad(value, width = 2) {
  return String(value).padStart(width, '0')
}

/**
 * Format a wall-clock instant as ISO-8601 in UTC+8.
 * @param {number|Date} [input] - epoch milliseconds or Date.
 * @returns {string} e.g. `2026-12-17T09:08:07.006+08:00`.
 */
export function formatUtc8Timestamp(input = Date.now()) {
  const ms = input instanceof Date ? input.getTime() : input
  if (!Number.isFinite(ms)) throw new TypeError('dsh-mobile-v1: invalid log timestamp')
  const shifted = new Date(ms + UTC8_OFFSET_MS)
  const year = shifted.getUTCFullYear()
  const month = pad(shifted.getUTCMonth() + 1)
  const day = pad(shifted.getUTCDate())
  const hour = pad(shifted.getUTCHours())
  const minute = pad(shifted.getUTCMinutes())
  const second = pad(shifted.getUTCSeconds())
  const millis = pad(shifted.getUTCMilliseconds(), 3)
  return `${pad(year, 4)}-${month}-${day}T${hour}:${minute}:${second}.${millis}+08:00`
}

function ensureOwnerOnlyDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try { chmodSync(dir, 0o700) } catch { /* best effort */ }
}

function fitRecord(record, maxBytes) {
  const lineFor = (candidate) => `${JSON.stringify(candidate)}\n`
  let line = lineFor(record)
  if (Buffer.byteLength(line, 'utf8') <= maxBytes) return line
  // An oversized line is bounded by dropping structured facts and shortening
  // the message; it stays valid JSON and never exceeds one rotation file.
  const base = { time: record.time, level: record.level, message: '', truncated: true }
  if (Buffer.byteLength(lineFor(base), 'utf8') > maxBytes) {
    base.message = '[truncated]'
    return lineFor(base)
  }
  const message = typeof record.message === 'string' ? record.message : String(record.message ?? '')
  let low = 0
  let high = message.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    base.message = message.slice(0, mid)
    if (Buffer.byteLength(lineFor(base), 'utf8') <= maxBytes) low = mid
    else high = mid - 1
  }
  base.message = message.slice(0, low)
  return lineFor(base)
}

/**
 * Create a bounded diagnostic JSON-lines log.
 * @param {{
 *   dir: string,
 *   fileName?: string,
 *   maxBytes?: number,
 *   maxFiles?: number,
 *   retentionMs?: number,
 *   now?: () => number,
 *   redact?: (value: unknown) => unknown,
 * }} options - log location and policy overrides.
 * @returns {{
 *   path: string,
 *   write: (level: string, message: string, facts?: object) => object,
 *   read: (limit?: number) => object[],
 *   prune: () => number,
 * }} diagnostic log API.
 */
export function createDiagnosticLog(options) {
  if (!options || typeof options.dir !== 'string' || options.dir === '') {
    throw new TypeError('dsh-mobile-v1: diagnostic log dir required')
  }
  const fileName = typeof options.fileName === 'string' && options.fileName !== '' ? options.fileName : 'diagnostic.log'
  if (basename(fileName) !== fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    throw new Error('dsh-mobile-v1: diagnostic log fileName must be a basename')
  }
  const maxBytes = options.maxBytes === undefined ? LOG_MAX_BYTES : options.maxBytes
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 128) {
    throw new Error('dsh-mobile-v1: diagnostic log maxBytes must be an integer >= 128')
  }
  const maxFiles = options.maxFiles === undefined ? LOG_MAX_FILES : options.maxFiles
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1 || maxFiles > 32) {
    throw new Error('dsh-mobile-v1: diagnostic log maxFiles must be an integer 1..32')
  }
  const retentionMs = options.retentionMs === undefined ? LOG_RETENTION_MS : options.retentionMs
  if (!Number.isFinite(retentionMs) || retentionMs < 0) {
    throw new Error('dsh-mobile-v1: diagnostic log retentionMs must be a non-negative number')
  }
  const now = typeof options.now === 'function' ? options.now : Date.now
  const redact = typeof options.redact === 'function' ? options.redact : redactValue
  const dir = options.dir
  const target = join(dir, fileName)
  ensureOwnerOnlyDir(dir)

  const indexedName = (index) => `${fileName}.${index}`

  function prune() {
    let removed = 0
    if (!existsSync(dir)) return 0
    const current = now()
    const candidates = [fileName]
    for (let index = 1; index < 32; index += 1) candidates.push(indexedName(index))
    for (const name of candidates) {
      const path = join(dir, name)
      if (name !== fileName && Number(name.slice(fileName.length + 1)) >= maxFiles) {
        // Clean up rotations left over from a smaller retention count.
        if (!existsSync(path)) continue
        try { rmSync(path, { force: true }); removed += 1 } catch { /* ignore */ }
        continue
      }
      try {
        const info = statSync(path)
        if (current - info.mtimeMs > retentionMs) {
          rmSync(path, { force: true })
          removed += 1
        }
      } catch { /* absent or already removed */ }
    }
    return removed
  }

  function rotate() {
    const oldest = join(dir, indexedName(maxFiles - 1))
    rmSync(oldest, { force: true })
    for (let index = maxFiles - 2; index >= 1; index -= 1) {
      const from = join(dir, indexedName(index))
      if (existsSync(from)) renameSync(from, join(dir, indexedName(index + 1)))
    }
    if (maxFiles > 1 && existsSync(target)) renameSync(target, join(dir, indexedName(1)))
    else if (maxFiles === 1) rmSync(target, { force: true })
  }

  function write(level, message, facts = {}) {
    const safeFacts = facts !== null && typeof facts === 'object' && !Array.isArray(facts) ? facts : {}
    const raw = {
      level: typeof level === 'string' ? level : String(level ?? 'info'),
      message: typeof message === 'string' ? message : String(message ?? ''),
      ...safeFacts,
    }
    const redacted = redact(raw)
    const safeRecord = redacted !== null && typeof redacted === 'object' && !Array.isArray(redacted) ? redacted : { value: redacted }
    const timestamp = formatUtc8Timestamp(now())
    const record = { ...safeRecord, time: timestamp }
    const line = fitRecord(record, maxBytes)
    prune()
    try {
      if (existsSync(target) && statSync(target).size > 0 && statSync(target).size + Buffer.byteLength(line, 'utf8') > maxBytes) {
        rotate()
      }
    } catch { /* rotation failure falls through to append */ }
    const existed = existsSync(target)
    appendFileSync(target, line, { mode: 0o600 })
    if (!existed) {
      try { chmodSync(target, 0o600) } catch { /* best effort */ }
    }
    try { chmodSync(target, 0o600) } catch { /* best effort */ }
    return record
  }

  function read(limit) {
    prune()
    const max = Number.isSafeInteger(limit) && limit > 0 ? limit : 200
    const orderedFiles = []
    for (let index = maxFiles - 1; index >= 1; index -= 1) orderedFiles.push(join(dir, indexedName(index)))
    orderedFiles.push(target)
    const records = []
    for (const path of orderedFiles) {
      if (!existsSync(path)) continue
      let text
      try { text = readFileSync(path, 'utf8') } catch { continue }
      for (const line of text.split('\n')) {
        if (line.trim() === '') continue
        try {
          const parsed = JSON.parse(line)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) records.push(parsed)
        } catch { /* ignore malformed line */ }
      }
    }
    return records.slice(-max)
  }

  return { path: target, write, read, prune }
}


function fitSimpleRecord(record, maxBytes) {
  const lineFor = (candidate) => `${JSON.stringify(candidate)}\n`
  const line = lineFor(record)
  if (Buffer.byteLength(line, 'utf8') <= maxBytes) return line
  const base = { ...record }
  for (const key of Object.keys(base)) {
    if (key !== 'at' && key !== 'command' && key !== 'operation') delete base[key]
  }
  base.truncated = true
  if (Buffer.byteLength(lineFor(base), 'utf8') > maxBytes && typeof base.operation === 'string') {
    let low = 0
    let high = base.operation.length
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      base.operation = base.operation.slice(0, mid)
      if (Buffer.byteLength(lineFor(base), 'utf8') <= maxBytes) low = mid
      else high = mid - 1
    }
    base.operation = base.operation.slice(0, low)
  }
  return lineFor(base)
}

/**
 * Create a bounded audit JSON-lines log. Audit records are never sampled and
 * retention is at least as long as the diagnostic log retention window.
 * @param {{
 *   dir: string,
 *   fileName?: string,
 *   maxBytes?: number,
 *   maxFiles?: number,
 *   retentionMs?: number,
 *   now?: () => number,
 *   redact?: (value: unknown) => unknown,
 * }} options - audit log location and policy overrides.
 * @returns {{
 *   path: string,
 *   write: (record: object) => object,
 *   count: () => number,
 *   prune: () => number,
 * }} audit log API.
 */
export function createAuditLog(options = {}) {
  if (!options || typeof options.dir !== 'string' || options.dir === '') {
    throw new TypeError('dsh-mobile-v1: audit log dir required')
  }
  const fileName = typeof options.fileName === 'string' && options.fileName !== '' ? options.fileName : 'audit.jsonl'
  if (basename(fileName) !== fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    throw new Error('dsh-mobile-v1: audit log fileName must be a basename')
  }
  const maxBytes = options.maxBytes === undefined ? LOG_MAX_BYTES : options.maxBytes
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 128) {
    throw new Error('dsh-mobile-v1: audit log maxBytes must be an integer >= 128')
  }
  const maxFiles = options.maxFiles === undefined ? LOG_MAX_FILES : options.maxFiles
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1 || maxFiles > 32) {
    throw new Error('dsh-mobile-v1: audit log maxFiles must be an integer 1..32')
  }
  if (options.retentionMs !== undefined && (!Number.isFinite(options.retentionMs) || options.retentionMs < 0)) {
    throw new Error('dsh-mobile-v1: audit log retentionMs must be a non-negative number')
  }
  // Audit retention must cover at least the diagnostic window.
  const retentionMs = Math.max(LOG_RETENTION_MS, options.retentionMs ?? LOG_RETENTION_MS)
  const now = typeof options.now === 'function' ? options.now : Date.now
  const redact = typeof options.redact === 'function' ? options.redact : redactValue
  const dir = options.dir
  const target = join(dir, fileName)
  ensureOwnerOnlyDir(dir)
  const indexedName = (index) => `${fileName}.${index}`

  function prune() {
    if (!existsSync(dir)) return 0
    let removed = 0
    const current = now()
    const candidates = [fileName]
    for (let index = 1; index < 32; index += 1) candidates.push(indexedName(index))
    for (const name of candidates) {
      const path = join(dir, name)
      if (name !== fileName && Number(name.slice(fileName.length + 1)) >= maxFiles) {
        if (!existsSync(path)) continue
        try { rmSync(path, { force: true }); removed += 1 } catch { /* ignore */ }
        continue
      }
      try {
        const info = statSync(path)
        if (current - info.mtimeMs > retentionMs) {
          rmSync(path, { force: true })
          removed += 1
        }
      } catch { /* absent or already removed */ }
    }
    return removed
  }

  function rotate() {
    rmSync(join(dir, indexedName(maxFiles - 1)), { force: true })
    for (let index = maxFiles - 2; index >= 1; index -= 1) {
      const from = join(dir, indexedName(index))
      if (existsSync(from)) renameSync(from, join(dir, indexedName(index + 1)))
    }
    if (maxFiles > 1 && existsSync(target)) renameSync(target, join(dir, indexedName(1)))
    else if (maxFiles === 1) rmSync(target, { force: true })
  }

  function write(record) {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) {
      throw new TypeError('dsh-mobile-v1: audit record must be an object')
    }
    const redacted = redact(record)
    const safeRecord = redacted !== null && typeof redacted === 'object' && !Array.isArray(redacted) ? redacted : { value: redacted }
    const line = fitSimpleRecord(safeRecord, maxBytes)
    prune()
    try {
      if (existsSync(target) && statSync(target).size > 0 && statSync(target).size + Buffer.byteLength(line, 'utf8') > maxBytes) {
        rotate()
      }
    } catch { /* rotation failure falls through to append */ }
    appendFileSync(target, line, { mode: 0o600 })
    try { chmodSync(target, 0o600) } catch { /* best effort */ }
    return safeRecord
  }

  function count() {
    prune()
    let total = 0
    const files = []
    for (let index = maxFiles - 1; index >= 1; index -= 1) files.push(join(dir, indexedName(index)))
    files.push(target)
    for (const path of files) {
      if (!existsSync(path)) continue
      let text
      try { text = readFileSync(path, 'utf8') } catch { continue }
      for (const line of text.split('\n')) {
        if (line.trim() === '') continue
        try {
          const parsed = JSON.parse(line)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) total += 1
        } catch { /* ignore malformed line */ }
      }
    }
    return total
  }

  return { path: target, write, count, prune }
}
