/**
 * 0.5.6 -> unified v1 migration helpers (M6-04).
 *
 * Moves legacy `storages/dsh-mobile-gateway/{devices.json,instance.json}` into
 * the v1 `(remote, instanceId)` device partition file plus `identity.json`
 * without deleting the legacy directory, so rolling back to the old host-plugin
 * keeps working.
 * Migration never migrates one-shot pairing tickets (they must be reissued),
 * never logs secret values, merges device rows by identity, refuses conflicts,
 * writes owner-only files atomically, and supports backup/restore snapshots.
 * @module dsh-mobile-v1/migration
 */
import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { normalizeConfig } from './config.js'
import { decodeDeviceRowsFromRead, encodeDeviceRowsForWrite } from './device-crypto.js'
import { DEFAULT_DEVICE_INSTANCE_ID, devicePartitionFileName } from './store.js'

/** Legacy state directory relative to DSH_HOME. */
export const LEGACY_GATEWAY_REL = join('storages', 'dsh-mobile-gateway')

/** Unified v1 state directory relative to DSH_HOME. */
export const V1_STATE_REL = join('storages', 'dsh-mobile-v1')

const LEGACY_CONFIG_FIELDS = Object.freeze([
  'basePath',
  'instanceId',
  'instanceName',
  'limits',
  'discovery',
  'rtc',
  'ingress',
])

function dirOf(home) {
  if (typeof home !== 'string' || home === '') throw new Error('dsh-mobile-v1: home directory required')
  return home
}

function pathsOf(home) {
  const root = dirOf(home)
  const legacyDir = join(root, LEGACY_GATEWAY_REL)
  const v1Dir = join(root, V1_STATE_REL)
  return {
    legacyDir,
    v1Dir,
    legacyDevices: join(legacyDir, 'devices.json'),
    legacyInstance: join(legacyDir, 'instance.json'),
    legacyPairing: join(legacyDir, 'pairing.json'),
    legacyAudit: join(legacyDir, 'audit.jsonl'),
    v1LegacyDevices: join(v1Dir, 'devices.json'),
    v1Identity: join(v1Dir, 'identity.json'),
    v1Config: join(root, 'mobile-v1.json'),
    backupsDir: join(v1Dir, 'migration-backups'),
  }
}

function partitionDevicesPath(paths, instanceId) {
  return join(paths.v1Dir, devicePartitionFileName({ edition: 'remote', instanceId }))
}

function hasV1DevicesState(paths) {
  if (existsSync(paths.v1LegacyDevices)) return true
  if (!existsSync(paths.v1Dir)) return false
  try {
    return readdirSync(paths.v1Dir).some((name) => /^devices-[0-9a-f]{32}\.json$/.test(name))
  } catch {
    return false
  }
}

function hasV1State(paths) {
  return hasV1DevicesState(paths) || existsSync(paths.v1Identity) || existsSync(paths.v1Config)
}

function configInstanceIdOf(paths) {
  if (!existsSync(paths.v1Config)) return null
  try {
    const parsed = JSON.parse(readFileSync(paths.v1Config, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.instanceId === 'string' && parsed.instanceId !== ''
      ? parsed.instanceId
      : null
  } catch {
    return null
  }
}

function restoreDevicesPath(paths, snapshotDir) {
  const snapshotIdentity = readJsonFile(join(snapshotDir, 'identity.json'), 'identity')
  if (snapshotIdentity.ok && !snapshotIdentity.missing) {
    const checked = validateIdentity(snapshotIdentity.value, 'identity')
    if (checked.ok) return partitionDevicesPath(paths, checked.instanceId)
  }
  const current = readJsonFile(paths.v1Identity, 'identity')
  if (current.ok && !current.missing) {
    const checked = validateIdentity(current.value, 'identity')
    if (checked.ok) return partitionDevicesPath(paths, checked.instanceId)
  }
  return partitionDevicesPath(paths, configInstanceIdOf(paths) ?? DEFAULT_DEVICE_INSTANCE_ID)
}

function writeAtomicOwnerOnly(path, text) {
  const dir = dirname(path)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, text, { mode: 0o600 })
  renameSync(tmp, path)
  chmodSync(path, 0o600)
}

function readJsonFile(path, kind) {
  if (!existsSync(path)) return { ok: true, missing: true }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return { ok: false, code: `${kind}-invalid` }
  }
  return { ok: true, missing: false, value: parsed }
}

function validateDevicesState(value, kind) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.devices)) {
    return { ok: false, code: `${kind}-invalid` }
  }
  const seenIds = new Set()
  const seenKeys = new Set()
  for (const row of value.devices) {
    if (!row || typeof row !== 'object' || typeof row.deviceId !== 'string' || row.deviceId === '' || typeof row.keyId !== 'string' || row.keyId === '') {
      return { ok: false, code: `${kind}-invalid` }
    }
    if (seenIds.has(row.deviceId) || seenKeys.has(row.keyId)) return { ok: false, code: `${kind}-invalid` }
    seenIds.add(row.deviceId)
    seenKeys.add(row.keyId)
  }
  return { ok: true, devices: value.devices }
}

function validateIdentity(value, kind) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.instanceId !== 'string' || value.instanceId === '') {
    return { ok: false, code: `${kind}-invalid` }
  }
  if (!/^[A-Za-z0-9_.-]{1,32}$/.test(value.instanceId)) return { ok: false, code: `${kind}-invalid` }
  return { ok: true, instanceId: value.instanceId }
}

/**
 * Inspect legacy state without returning names, credentials or raw contents.
 * @param {{ home: string }} input - inspection facts.
 * @returns {{ ok: boolean, code?: string, summary?: object }} diagnostic summary.
 */
export function inspectLegacyInstall(input) {
  const paths = pathsOf(input?.home)
  if (!existsSync(paths.legacyDir)) {
    return { ok: true, summary: { legacyPresent: false, deviceCount: 0, hasInstanceId: false, hasPairingTicket: false, hasAudit: false, hasV1State: hasV1State(paths) } }
  }
  const devicesFile = readJsonFile(paths.legacyDevices, 'legacy-devices')
  if (!devicesFile.ok) return { ok: false, code: devicesFile.code }
  let deviceCount = 0
  if (!devicesFile.missing) {
    const checked = validateDevicesState(devicesFile.value, 'legacy-devices')
    if (!checked.ok) return { ok: false, code: checked.code }
    deviceCount = checked.devices.length
  }
  let hasInstanceId = false
  const instanceFile = readJsonFile(paths.legacyInstance, 'legacy-instance')
  if (!instanceFile.ok) return { ok: false, code: instanceFile.code }
  if (!instanceFile.missing) {
    const checked = validateIdentity(instanceFile.value, 'legacy-instance')
    if (!checked.ok) return { ok: false, code: checked.code }
    hasInstanceId = true
  }
  return {
    ok: true,
    summary: {
      legacyPresent: true,
      deviceCount,
      hasInstanceId,
      hasPairingTicket: existsSync(paths.legacyPairing),
      hasAudit: existsSync(paths.legacyAudit),
      hasV1State: hasV1State(paths),
    },
  }
}

/**
 * Map legacy plugin configuration to the new `mobile-v1.json` shape.
 * Credential files (`cloudflare.tokenFile`) are intentionally not copied; the
 * caller must rebind them through the host panel/config.
 * @param {object} legacyConfig - legacy plugin config object.
 * @returns {{ ok: true, config: object, warnings: string[] } | { ok: false, code: string, warnings: string[] }} mapping result.
 */
export function migrateLegacyConfig(legacyConfig) {
  if (!legacyConfig || typeof legacyConfig !== 'object' || Array.isArray(legacyConfig)) {
    return { ok: false, code: 'config-invalid', warnings: [] }
  }
  const warnings = []
  const mapped = { enabled: true, cloudflare: {} }
  for (const field of LEGACY_CONFIG_FIELDS) {
    if (legacyConfig[field] !== undefined) mapped[field] = legacyConfig[field]
  }
  if (legacyConfig.cloudflare && typeof legacyConfig.cloudflare === 'object' && !Array.isArray(legacyConfig.cloudflare)) {
    for (const field of ['enabled', 'mode', 'binary', 'token', 'hostname', 'name', 'edgeIpVersion']) {
      if (legacyConfig.cloudflare[field] !== undefined) mapped.cloudflare[field] = legacyConfig.cloudflare[field]
    }
    for (const field of ['tokenFile', 'protocol']) {
      if (legacyConfig.cloudflare[field] !== undefined) warnings.push(`cloudflare.${field}-not-copied`)
    }
  }
  if (Object.keys(mapped.cloudflare).length === 0) delete mapped.cloudflare
  if (legacyConfig.features !== undefined) warnings.push('legacy-features-replaced-by-unified-defaults')
  if (legacyConfig.trustedHosts !== undefined) mapped.trustedHosts = legacyConfig.trustedHosts
  try {
    const normalized = normalizeConfig(mapped)
    return { ok: true, config: sanitizeConfigForWrite(normalized), warnings }
  } catch {
    return { ok: false, code: 'config-invalid', warnings }
  }
}

function sanitizeConfigForWrite(config) {
  const { contract: _contract, bffVersion: _bffVersion, ...rest } = config
  return rest
}

function backupSnapshot(paths, now, devicesPath) {
  const fileName = `snapshot-${now}-${randomBytes(3).toString('hex')}`
  const dir = join(paths.backupsDir, fileName)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  const saved = []
  for (const [name, path] of [['devices.json', devicesPath], ['identity.json', paths.v1Identity], ['mobile-v1.json', paths.v1Config]]) {
    if (!existsSync(path)) continue
    const dest = join(dir, name)
    copyFileSync(path, dest)
    chmodSync(dest, 0o600)
    saved.push(name)
  }
  writeAtomicOwnerOnly(join(dir, 'backup.json'), `${JSON.stringify({ schema: 1, createdAt: now, files: saved }, null, 2)}\n`)
  return fileName
}

/**
 * Plan or execute migration from legacy gateway state to unified v1 state.
 * Dry-run returns the same plan without writing. Legacy files are never
 * deleted or modified; a backup snapshot of existing v1 files is captured when
 * `backup` is true and any v1 file would be changed.
 * @param {{
 *   home: string,
 *   dryRun?: boolean,
 *   backup?: boolean,
 *   legacyConfig?: object,
 *   now?: () => number,
 * }} input - migration options.
 * @returns {{ ok: boolean, code?: string, dryRun: boolean, plan: object, warnings: string[], backupId?: string }} result.
 */
export function migrateLegacyInstall(input = {}) {
  const home = dirOf(input.home)
  const paths = pathsOf(home)
  const dryRun = input.dryRun === true
  const now = input.now ?? Date.now
  const warnings = []
  const plan = { devicesToAdd: 0, identityMigrated: false, configMigrated: false, legacyPreserved: true, backups: [] }

  const inspected = inspectLegacyInstall({ home })
  if (!inspected.ok) return { ok: false, code: inspected.code, dryRun, plan, warnings }
  if (!inspected.summary.legacyPresent) {
    return { ok: true, dryRun, plan, warnings: ['legacy-not-found'] }
  }
  if (inspected.summary.hasPairingTicket) warnings.push('pairing-ticket-not-migrated')

  let legacyDevices = []
  const legacyDevicesFile = readJsonFile(paths.legacyDevices, 'legacy-devices')
  if (!legacyDevicesFile.ok) return { ok: false, code: legacyDevicesFile.code, dryRun, plan, warnings }
  if (!legacyDevicesFile.missing) {
    const checked = validateDevicesState(legacyDevicesFile.value, 'legacy-devices')
    if (!checked.ok) return { ok: false, code: checked.code, dryRun, plan, warnings }
    legacyDevices = checked.devices
  }

  let legacyIdentity = null
  const legacyInstanceFile = readJsonFile(paths.legacyInstance, 'legacy-instance')
  if (!legacyInstanceFile.ok) return { ok: false, code: legacyInstanceFile.code, dryRun, plan, warnings }
  if (!legacyInstanceFile.missing) {
    const checked = validateIdentity(legacyInstanceFile.value, 'legacy-instance')
    if (!checked.ok) return { ok: false, code: checked.code, dryRun, plan, warnings }
    legacyIdentity = checked.instanceId
  }
  let targetIdentity = null
  const targetIdentityFile = readJsonFile(paths.v1Identity, 'target-identity')
  if (!targetIdentityFile.ok) return { ok: false, code: targetIdentityFile.code, dryRun, plan, warnings }
  if (!targetIdentityFile.missing) {
    const checked = validateIdentity(targetIdentityFile.value, 'target-identity')
    if (!checked.ok) return { ok: false, code: checked.code, dryRun, plan, warnings }
    targetIdentity = checked.instanceId
  }
  let identity = legacyIdentity
  if (identity !== null) {
    if (targetIdentity === null) plan.identityMigrated = true
    else if (targetIdentity !== identity) {
      warnings.push('identity-kept-target-differs')
      identity = null
    } else {
      identity = null
    }
  }
  const effectiveInstanceId = targetIdentity
    ?? identity
    ?? (typeof input.legacyConfig?.instanceId === 'string' && input.legacyConfig.instanceId !== ''
      ? input.legacyConfig.instanceId
      : configInstanceIdOf(paths) ?? DEFAULT_DEVICE_INSTANCE_ID)
  const targetDevicesPath = partitionDevicesPath(paths, effectiveInstanceId)
  const targetPartitionMissing = !existsSync(targetDevicesPath)

  let targetDevices = []
  let targetSourcePath = targetDevicesPath
  let targetDecodeContext = `remote:${effectiveInstanceId}`
  let targetDevicesFile = readJsonFile(targetDevicesPath, 'target-devices')
  if (!targetDevicesFile.ok) return { ok: false, code: targetDevicesFile.code, dryRun, plan, warnings }
  if (targetDevicesFile.missing) {
    const legacyTarget = readJsonFile(paths.v1LegacyDevices, 'target-devices')
    if (!legacyTarget.ok) return { ok: false, code: legacyTarget.code, dryRun, plan, warnings }
    if (!legacyTarget.missing) {
      targetDevicesFile = legacyTarget
      targetSourcePath = paths.v1LegacyDevices
      targetDecodeContext = 'legacy-raw'
    }
  }
  if (!targetDevicesFile.missing) {
    const checked = validateDevicesState(targetDevicesFile.value, 'target-devices')
    if (!checked.ok) return { ok: false, code: checked.code, dryRun, plan, warnings }
    try {
      targetDevices = decodeDeviceRowsFromRead(checked.devices, targetSourcePath, targetDecodeContext)
    } catch {
      return { ok: false, code: 'target-devices-locked', dryRun, plan, warnings }
    }
  }
  const byId = new Map(targetDevices.map((row) => [row.deviceId, row]))
  const keyOwners = new Map(targetDevices.map((row) => [row.keyId, row.deviceId]))
  const merged = [...targetDevices]
  for (const row of legacyDevices) {
    const existing = byId.get(row.deviceId)
    if (existing) {
      if (existing.keyId !== row.keyId) return { ok: false, code: 'device-conflict', dryRun, plan, warnings }
      continue
    }
    if (keyOwners.has(row.keyId) && keyOwners.get(row.keyId) !== row.deviceId) {
      return { ok: false, code: 'device-conflict', dryRun, plan, warnings }
    }
    // Credential/device-key rows are already hashed/keyed in the same shape as v1.
    const normalized = { ...row }
    if (typeof normalized.scope !== 'string' || !['viewer', 'operator', 'admin'].includes(normalized.scope)) normalized.scope = 'operator'
    merged.push(normalized)
    byId.set(row.deviceId, normalized)
    keyOwners.set(row.keyId, row.deviceId)
    plan.devicesToAdd += 1
  }
  if (merged.length > 16) return { ok: false, code: 'device-limit', dryRun, plan, warnings }

  let mappedConfig = null
  if (input.legacyConfig !== undefined) {
    if (existsSync(paths.v1Config)) {
      warnings.push('v1-config-already-exists-not-overwritten')
    } else {
      const mapped = migrateLegacyConfig(input.legacyConfig)
      warnings.push(...mapped.warnings)
      if (!mapped.ok) return { ok: false, code: mapped.code, dryRun, plan, warnings }
      mappedConfig = mapped.config
      // When the legacy config had no pinned instanceId, keep the effective
      // migrated identity instead of normalizing a fresh random id into config.
      if (input.legacyConfig.instanceId === undefined) mappedConfig.instanceId = effectiveInstanceId
      plan.configMigrated = true
    }
  }

  if (dryRun) {
    return { ok: true, dryRun, plan, warnings }
  }

  let backupId
  const willChangeDevices = plan.devicesToAdd > 0 || (merged.length > 0 && targetPartitionMissing)
  const willChangeIdentity = plan.identityMigrated
  const willChangeConfig = plan.configMigrated
  if (input.backup === true && (willChangeDevices || willChangeIdentity || willChangeConfig)
      && (existsSync(targetDevicesPath) || existsSync(paths.v1Identity) || existsSync(paths.v1Config))) {
    backupId = backupSnapshot(paths, now(), targetDevicesPath)
    plan.backups.push(backupId)
  }

  if (willChangeDevices) {
    let encodedDevices
    try {
      encodedDevices = encodeDeviceRowsForWrite(merged, targetDevicesPath, `remote:${effectiveInstanceId}`)
    } catch {
      return { ok: false, code: 'target-devices-locked', dryRun, plan, warnings }
    }
    writeAtomicOwnerOnly(targetDevicesPath, `${JSON.stringify({
      schema: 1,
      edition: 'remote',
      instanceId: effectiveInstanceId,
      devices: encodedDevices,
    }, null, 2)}\n`)
  }
  if (willChangeIdentity && identity !== null) {
    writeAtomicOwnerOnly(paths.v1Identity, `${JSON.stringify({ version: 1, instanceId: identity }, null, 2)}\n`)
  }
  if (willChangeConfig && mappedConfig !== null) {
    writeAtomicOwnerOnly(paths.v1Config, `${JSON.stringify(mappedConfig, null, 2)}\n`)
  }
  return { ok: true, dryRun: false, plan, warnings, ...(backupId === undefined ? {} : { backupId }) }
}

/**
 * List migration backup snapshots (ids only; no file contents).
 * @param {{ home: string }} input - home facts.
 * @returns {{ ok: true, backups: Array<{ id: string, createdAt: number, files: string[] }> }} list.
 */
export function listMigrationBackups(input) {
  const paths = pathsOf(input?.home)
  if (!existsSync(paths.backupsDir)) return { ok: true, backups: [] }
  const backups = []
  for (const entry of readdirSync(paths.backupsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const meta = readJsonFile(join(paths.backupsDir, entry.name, 'backup.json'), 'backup')
    if (!meta.ok || meta.missing || !Array.isArray(meta.value.files)) continue
    backups.push({
      id: entry.name,
      createdAt: Number.isFinite(meta.value.createdAt) ? meta.value.createdAt : 0,
      files: meta.value.files.filter((name) => ['devices.json', 'identity.json', 'mobile-v1.json'].includes(name)),
    })
  }
  return { ok: true, backups }
}

/**
 * Restore a migration backup into the v1 state paths. Legacy files remain
 * untouched; the current v1 files are replaced by the snapshot atomically.
 * @param {{ home: string, backupId: string }} input - restore facts.
 * @returns {{ ok: true, restored: string[] } | { ok: false, code: string }} result.
 */
export function restoreMigrationBackup(input) {
  const paths = pathsOf(input?.home)
  const id = typeof input?.backupId === 'string' ? input.backupId : ''
  if (!/^snapshot-[0-9]+-[0-9a-f]{6}$/.test(id)) return { ok: false, code: 'backup-invalid' }
  const dir = join(paths.backupsDir, id)
  const meta = readJsonFile(join(dir, 'backup.json'), 'backup')
  if (!meta.ok || meta.missing) return { ok: false, code: 'backup-missing' }
  const restored = []
  for (const name of ['devices.json', 'identity.json', 'mobile-v1.json']) {
    const source = join(dir, name)
    if (!existsSync(source)) continue
    const dest = name === 'devices.json'
      ? restoreDevicesPath(paths, dir)
      : name === 'identity.json' ? paths.v1Identity : paths.v1Config
    writeAtomicOwnerOnly(dest, readFileSync(source, 'utf8'))
    restored.push(name)
  }
  return { ok: true, restored }
}
