#!/usr/bin/env node
/**
 * 0.5.6 legacy gateway state -> unified v1 state migration CLI.
 *   node scripts/migrate-mobile-v1.mjs plan --home /path/to/dsh-home
 *   node scripts/migrate-mobile-v1.mjs migrate --home /path/to/dsh-home [--dry-run] [--backup] [--legacy-config FILE]
 *   node scripts/migrate-mobile-v1.mjs backups --home /path/to/dsh-home
 *   node scripts/migrate-mobile-v1.mjs rollback --home /path/to/dsh-home --backup-id ID
 * Prints JSON without secret values. `--home` (or DSH_HOME) is required; no
 * implicit home fallback is used.
 */
import { readFileSync } from 'node:fs'

import {
  inspectLegacyInstall,
  listMigrationBackups,
  migrateLegacyInstall,
  restoreMigrationBackup,
} from '../lib/mobile-v1/migration.js'

function usage() {
  process.stderr.write('{"ok":false,"error":{"code":"usage"}}\n')
  process.exitCode = 2
}

const argv = process.argv.slice(2)
const command = argv[0]
let home = process.env.DSH_HOME ?? ''
let dryRun = false
let backup = false
let legacyConfigPath = ''
let backupId = ''
for (let i = 1; i < argv.length; i += 1) {
  const arg = argv[i]
  if (arg === '--home') { home = argv[++i] ?? '' }
  else if (arg === '--dry-run') dryRun = true
  else if (arg === '--backup') backup = true
  else if (arg === '--legacy-config') legacyConfigPath = argv[++i] ?? ''
  else if (arg === '--backup-id') backupId = argv[++i] ?? ''
  else { usage(); process.exit(0) }
}
if (!command || !home) {
  usage()
} else if (command === 'plan') {
  const inspected = inspectLegacyInstall({ home })
  process.stdout.write(`${JSON.stringify(inspected, null, 2)}\n`)
  if (!inspected.ok) process.exitCode = 1
} else if (command === 'migrate') {
  let legacyConfig
  if (legacyConfigPath !== '') {
    try { legacyConfig = JSON.parse(readFileSync(legacyConfigPath, 'utf8')) } catch {
      process.stdout.write(`${JSON.stringify({ ok: false, code: 'legacy-config-invalid' })}\n`)
      process.exit(1)
    }
  }
  const result = migrateLegacyInstall({
    home,
    dryRun,
    backup,
    ...(legacyConfig === undefined ? {} : { legacyConfig }),
  })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  if (!result.ok) process.exitCode = 1
} else if (command === 'backups') {
  process.stdout.write(`${JSON.stringify(listMigrationBackups({ home }), null, 2)}\n`)
} else if (command === 'rollback') {
  const result = restoreMigrationBackup({ home, backupId })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  if (!result.ok) process.exitCode = 1
} else {
  usage()
}
