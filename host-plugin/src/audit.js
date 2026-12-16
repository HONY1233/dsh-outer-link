/**
 * Local, redacted plugin-toggle audit trail.
 *
 * Only opaque ids and stable actions are written; module names, package paths,
 * tokens and host diagnostics never reach this file. The log lives under
 * `$DSH_HOME/storages/dsh-mobile-gateway/audit.jsonl` with mode 0600 and rolls
 * at 5 MiB.
 * @module dsh-mobile-gateway/audit
 */
import { existsSync, mkdirSync, renameSync, statSync, appendFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const MAX_BYTES = 5 * 1024 * 1024

function auditFile() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'storages', 'dsh-mobile-gateway', 'audit.jsonl')
}

/**
 * Append one redacted audit record; failures never break the toggle itself.
 * @param {{ deviceId?: string, action: string, targetId: string, enabled: boolean, result: string }} entry - audit fields.
 * @returns {void}
 */
export function appendPluginAudit(entry) {
  try {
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
      deviceId: typeof entry.deviceId === 'string' ? entry.deviceId : '',
      action: entry.action,
      targetId: entry.targetId,
      enabled: entry.enabled === true,
      result: entry.result,
    }
    appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 })
    try {
      chmodSync(file, 0o600)
    } catch {
      // Best-effort permission tightening.
    }
  } catch {
    // Audit is best-effort and must not turn a valid toggle into a failure.
  }
}
