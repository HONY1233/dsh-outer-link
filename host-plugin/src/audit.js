/**
 * Local, redacted administrative audit trail.
 *
 * Only opaque ids, stable action names and coarse results are written; module
 * names, package paths, device names, terminal input, tokens and host
 * diagnostics never reach this file. Toggle actions carry `enabled`; device,
 * pairing, terminal and plugin actions share the same log. The log lives under
 * `$DSH_HOME/storages/dsh-mobile-gateway/audit.jsonl` with mode 0600 and rolls
 * at 5 MiB.
 * @module dsh-mobile-gateway/audit
 */
import { existsSync, mkdirSync, renameSync, statSync, appendFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const MAX_BYTES = 5 * 1024 * 1024
const MAX_ID_LENGTH = 128
const ACTION_RE = /^[a-z][a-z0-9-]{0,31}$/
const RESULT_RE = /^[a-z0-9-]{1,32}$/

function auditFile() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'storages', 'dsh-mobile-gateway', 'audit.jsonl')
}

/**
 * Keep opaque ids bounded and single-line.
 * @param {unknown} value - candidate id.
 * @returns {string} sanitized id, or '' when absent.
 */
function cleanId(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, MAX_ID_LENGTH)
}

/**
 * Append one redacted audit record; failures never break the operation itself.
 * @param {{ deviceId?: string, action: string, targetId?: string, enabled?: boolean, result?: string }} entry - audit fields.
 * @returns {void}
 */
export function appendAudit(entry) {
  try {
    if (entry === null || typeof entry !== 'object') return
    const action = typeof entry.action === 'string' && ACTION_RE.test(entry.action) ? entry.action : ''
    if (action === '') return
    const result = typeof entry.result === 'string' && RESULT_RE.test(entry.result)
      ? entry.result
      : 'unknown'
    const file = auditFile()
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    if (existsSync(file) && statSync(file).size >= MAX_BYTES) {
      try {
        renameSync(file, `${file}.1`)
      } catch {
        // Keep appending if rotation is not possible.
      }
    }
    const record = {
      time: new Date().toISOString(),
      deviceId: cleanId(entry.deviceId),
      action,
      targetId: cleanId(entry.targetId),
      ...(typeof entry.enabled === 'boolean' ? { enabled: entry.enabled } : {}),
      result,
    }
    appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 })
    try {
      chmodSync(file, 0o600)
    } catch {
      // Best-effort permission tightening.
    }
  } catch {
    // Audit is best-effort and must not turn a valid operation into a failure.
  }
}

/**
 * Append a plugin/bundle toggle record.
 * @param {{ deviceId?: string, action: string, targetId: string, enabled: boolean, result: string }} entry - audit fields.
 * @returns {void}
 */
export function appendPluginAudit(entry) {
  appendAudit({
    deviceId: entry?.deviceId,
    action: entry?.action,
    targetId: entry?.targetId,
    enabled: entry?.enabled === true,
    result: entry?.result,
  })
}
