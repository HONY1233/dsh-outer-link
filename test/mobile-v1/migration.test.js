import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { DeviceStore, devicePartitionFileName } from '../../lib/mobile-v1/store.js'
import {
  inspectLegacyInstall,
  listMigrationBackups,
  migrateLegacyConfig,
  migrateLegacyInstall,
  restoreMigrationBackup,
} from '../../lib/mobile-v1/migration.js'

function makeHome() {
  return mkdtempSync(join(tmpdir(), 'dsh-migration-'))
}

function writeLegacy(home, { devices = [], instanceId = 'legacy01', pairing = true } = {}) {
  const legacyDir = join(home, 'storages', 'dsh-mobile-gateway')
  mkdirSync(legacyDir, { recursive: true, mode: 0o700 })
  writeFileSync(join(legacyDir, 'devices.json'), `${JSON.stringify({ version: 1, devices }, null, 2)}\n`, { mode: 0o600 })
  if (instanceId !== null) {
    writeFileSync(join(legacyDir, 'instance.json'), `${JSON.stringify({ version: 1, instanceId, createdAt: 1 }, null, 2)}\n`, { mode: 0o600 })
  }
  if (pairing) {
    writeFileSync(join(legacyDir, 'pairing.json'), JSON.stringify({ instanceId, ticket: 'legacy-secret-ticket', expiresAt: Date.now() + 60_000 }), { mode: 0o600 })
  }
  writeFileSync(join(legacyDir, 'audit.jsonl'), '{"action":"legacy"}\n', { mode: 0o600 })
  return legacyDir
}

function v1DevicesPath(home, instanceId = 'legacy01') {
  return join(home, 'storages', 'dsh-mobile-v1', devicePartitionFileName({ edition: 'remote', instanceId }))
}

function device(deviceId, keyId, name = 'Legacy Phone') {
  return {
    deviceId,
    name,
    scope: 'operator',
    keyId,
    deviceKey: 'legacy-device-key-value',
    credentialHash: 'c'.repeat(64),
    expiresAt: Date.now() + 86_400_000,
    pairedAt: 1,
    lastSeenAt: 2,
  }
}

test('legacy inspection returns only summaries without names, credentials or ticket values', () => {
  const home = makeHome()
  writeLegacy(home, { devices: [device('dev_aaaaaaaaaaaaaaaa', 'key-a', 'Private Name')] })
  const inspected = inspectLegacyInstall({ home })
  assert.equal(inspected.ok, true)
  assert.equal(inspected.summary.legacyPresent, true)
  assert.equal(inspected.summary.deviceCount, 1)
  assert.equal(inspected.summary.hasInstanceId, true)
  assert.equal(inspected.summary.hasPairingTicket, true)
  assert.equal(inspected.summary.hasAudit, true)
  const text = JSON.stringify(inspected)
  assert.ok(!text.includes('Private Name'))
  assert.ok(!text.includes('legacy-device-key-value'))
  assert.ok(!text.includes('legacy-secret-ticket'))
})

test('migrate copies legacy devices and identity without touching legacy state, and skips pairing tickets', () => {
  const home = makeHome()
  const legacyDir = writeLegacy(home, { devices: [device('dev_aaaaaaaaaaaaaaaa', 'key-a'), device('dev_bbbbbbbbbbbbbbbb', 'key-b')] })
  const legacyBefore = readFileSync(join(legacyDir, 'devices.json'), 'utf8')

  const dry = migrateLegacyInstall({ home, dryRun: true, legacyConfig: { instanceName: 'My Host' } })
  assert.equal(dry.ok, true)
  assert.equal(dry.dryRun, true)
  assert.equal(dry.plan.devicesToAdd, 2)
  assert.equal(dry.plan.identityMigrated, true)
  assert.equal(dry.plan.configMigrated, true)
  assert.equal(existsSync(join(home, 'storages', 'dsh-mobile-v1')), false, 'dry-run writes nothing')

  const migrated = migrateLegacyInstall({ home, legacyConfig: { instanceName: 'My Host', cloudflare: { enabled: false, tokenFile: '/private/token.txt' }, features: ['old'] } })
  assert.equal(migrated.ok, true)
  assert.equal(migrated.plan.devicesToAdd, 2)
  assert.ok(migrated.warnings.includes('pairing-ticket-not-migrated'))
  assert.ok(migrated.warnings.includes('cloudflare.tokenFile-not-copied'))
  assert.ok(migrated.warnings.includes('legacy-features-replaced-by-unified-defaults'))

  const v1Dir = join(home, 'storages', 'dsh-mobile-v1')
  assert.equal(statSync(v1Dir).mode & 0o777, 0o700)
  const devicesFile = v1DevicesPath(home, 'legacy01')
  assert.equal(statSync(devicesFile).mode & 0o777, 0o600)
  assert.equal(statSync(join(v1Dir, 'identity.json')).mode & 0o777, 0o600)
  assert.equal(statSync(join(home, 'mobile-v1.json')).mode & 0o777, 0o600)
  const devices = JSON.parse(readFileSync(devicesFile, 'utf8'))
  assert.equal(devices.schema, 1)
  assert.equal(devices.edition, 'remote')
  assert.equal(devices.instanceId, 'legacy01')
  assert.equal(devices.devices.length, 2)
  assert.deepEqual(devices.devices.map((row) => row.deviceId), ['dev_aaaaaaaaaaaaaaaa', 'dev_bbbbbbbbbbbbbbbb'])
  assert.equal(devices.devices[0].credentialHash, 'c'.repeat(64))
  assert.equal(devices.devices[0].deviceKey, undefined)
  assert.equal(typeof devices.devices[0].deviceKeyEnc, 'string')
  assert.ok(!readFileSync(devicesFile, 'utf8').includes('legacy-device-key-value'))
  assert.equal(statSync(join(v1Dir, 'device-store.key')).mode & 0o777, 0o600)
  const migratedStore = new DeviceStore({ edition: 'remote', instanceId: 'legacy01', path: devicesFile })
  assert.equal(migratedStore.findByKeyId('key-a').deviceKey, 'legacy-device-key-value')
  const identity = JSON.parse(readFileSync(join(v1Dir, 'identity.json'), 'utf8'))
  assert.equal(identity.instanceId, 'legacy01')
  const config = JSON.parse(readFileSync(join(home, 'mobile-v1.json'), 'utf8'))
  assert.equal(config.enabled, true)
  assert.equal(config.instanceName, 'My Host')
  assert.equal(config.instanceId, 'legacy01')
  assert.ok(!JSON.stringify(config).includes('tokenFile'))
  assert.ok(!JSON.stringify(config).includes('/private/token.txt'))
  assert.ok(!JSON.stringify(config).includes('legacy-secret-ticket'))

  assert.equal(readFileSync(join(legacyDir, 'devices.json'), 'utf8'), legacyBefore, 'legacy files stay untouched')
  assert.equal(listMigrationBackups({ home }).backups.length, 0)
})

test('migration refuses device conflicts and supports backup/restore snapshots', () => {
  const home = makeHome()
  const v1Dir = join(home, 'storages', 'dsh-mobile-v1')
  mkdirSync(v1Dir, { recursive: true, mode: 0o700 })
  writeFileSync(v1DevicesPath(home), `${JSON.stringify({ schema: 1, edition: 'remote', instanceId: 'legacy01', devices: [device('dev_aaaaaaaaaaaaaaaa', 'key-new')] }, null, 2)}\n`, { mode: 0o600 })
  writeLegacy(home, { devices: [device('dev_aaaaaaaaaaaaaaaa', 'key-old')], pairing: false })
  const before = readFileSync(v1DevicesPath(home), 'utf8')
  const conflict = migrateLegacyInstall({ home })
  assert.equal(conflict.ok, false)
  assert.equal(conflict.code, 'device-conflict')
  assert.equal(readFileSync(v1DevicesPath(home), 'utf8'), before)

  // Replace legacy conflict with a distinct device and migrate with backup.
  const legacyDir = join(home, 'storages', 'dsh-mobile-gateway')
  writeFileSync(join(legacyDir, 'devices.json'), `${JSON.stringify({ version: 1, devices: [device('dev_cccccccccccccccc', 'key-c')] }, null, 2)}\n`, { mode: 0o600 })
  const migrated = migrateLegacyInstall({ home, backup: true, now: () => 1_700_000_000_000 })
  assert.equal(migrated.ok, true)
  assert.equal(migrated.plan.devicesToAdd, 1)
  assert.match(migrated.backupId, /^snapshot-1700000000000-[0-9a-f]{6}$/)
  const merged = JSON.parse(readFileSync(v1DevicesPath(home), 'utf8'))
  assert.equal(merged.devices.length, 2)
  assert.ok(!readFileSync(v1DevicesPath(home), 'utf8').includes('legacy-device-key-value'))

  const backups = listMigrationBackups({ home }).backups
  assert.equal(backups.length, 1)
  assert.equal(backups[0].id, migrated.backupId)
  assert.deepEqual(backups[0].files, ['devices.json'])

  const restored = restoreMigrationBackup({ home, backupId: migrated.backupId })
  assert.equal(restored.ok, true)
  assert.deepEqual(restored.restored, ['devices.json'])
  const afterRestore = JSON.parse(readFileSync(v1DevicesPath(home), 'utf8'))
  assert.deepEqual(afterRestore.devices.map((row) => row.deviceId), ['dev_aaaaaaaaaaaaaaaa'])
  assert.equal(restoreMigrationBackup({ home, backupId: '../escape' }).code, 'backup-invalid')
})

test('legacy config mapping drops credential-file references and validates via normalizeConfig', () => {
  const mapped = migrateLegacyConfig({
    instanceId: 'cfg1',
    instanceName: 'Desk',
    basePath: '/api/mobile/v1',
    cloudflare: { enabled: true, mode: 'named', token: 'cf-value', hostname: 'dsh.example.com', tokenFile: '/private/cf', edgeIpVersion: '4', protocol: 'quic' },
    trustedHosts: ['192.168.1.2:51887'],
    features: ['sessions'],
  })
  assert.equal(mapped.ok, true)
  assert.equal(mapped.config.enabled, true)
  assert.equal(mapped.config.instanceName, 'Desk')
  assert.equal(mapped.config.cloudflare.token, 'cf-value')
  assert.ok(!('tokenFile' in mapped.config.cloudflare))
  assert.ok(mapped.warnings.includes('cloudflare.tokenFile-not-copied'))
  assert.ok(mapped.warnings.includes('cloudflare.protocol-not-copied'))
  assert.deepEqual(mapped.config.trustedHosts, ['192.168.1.2:51887'])
  assert.equal(mapped.config.features.includes('sessions'), true)

  const invalid = migrateLegacyConfig({ cloudflare: { mode: 'bad' } })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.code, 'config-invalid')
})

test('migration CLI supports plan/migrate/backups/rollback with explicit home', () => {
  const home = makeHome()
  writeLegacy(home, { devices: [device('dev_dddddddddddddddd', 'key-d')], pairing: false })
  const plan = spawnSync(process.execPath, ['scripts/migrate-mobile-v1.mjs', 'plan', '--home', home], { encoding: 'utf8' })
  assert.equal(plan.status, 0, plan.stderr)
  assert.equal(JSON.parse(plan.stdout).summary.deviceCount, 1)

  const run = spawnSync(process.execPath, ['scripts/migrate-mobile-v1.mjs', 'migrate', '--home', home], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(JSON.parse(run.stdout).ok, true)

  const backups = spawnSync(process.execPath, ['scripts/migrate-mobile-v1.mjs', 'backups', '--home', home], { encoding: 'utf8' })
  assert.equal(backups.status, 0)
  assert.deepEqual(JSON.parse(backups.stdout).backups, [])

  const missingHome = spawnSync(process.execPath, ['scripts/migrate-mobile-v1.mjs', 'plan'], { encoding: 'utf8', env: { ...process.env, DSH_HOME: '' } })
  assert.equal(missingHome.status, 2)
})

test('migration CLI backup and rollback preserve prior v1 state without leaking secrets', () => {
  const home = makeHome()
  const legacyDir = writeLegacy(home, { devices: [device('dev_eeeeeeeeeeeeeeee', 'key-e', 'Secret Phone')] })
  const v1Dir = join(home, 'storages', 'dsh-mobile-v1')
  mkdirSync(v1Dir, { recursive: true, mode: 0o700 })
  writeFileSync(v1DevicesPath(home, 'legacy01'), `${JSON.stringify({ schema: 1, edition: 'remote', instanceId: 'legacy01', devices: [device('dev_ffffffffffffffff', 'key-f')] }, null, 2)}\n`, { mode: 0o600 })
  writeFileSync(join(v1Dir, 'identity.json'), `${JSON.stringify({ version: 1, instanceId: 'legacy01' })}\n`, { mode: 0o600 })
  const configPath = join(home, 'legacy-config.json')
  writeFileSync(configPath, JSON.stringify({
    instanceName: 'Desk',
    cloudflare: { enabled: false, tokenFile: '/private/token-file' },
  }), { mode: 0o600 })

  const migrated = spawnSync(process.execPath, [
    'scripts/migrate-mobile-v1.mjs', 'migrate', '--home', home, '--backup', '--legacy-config', configPath,
  ], { encoding: 'utf8' })
  assert.equal(migrated.status, 0, migrated.stderr)
  const migratedJson = JSON.parse(migrated.stdout)
  assert.equal(migratedJson.ok, true)
  assert.match(migratedJson.backupId, /^snapshot-[0-9]+-[0-9a-f]{6}$/)
  assert.ok(migratedJson.warnings.includes('cloudflare.tokenFile-not-copied'))
  for (const text of [migrated.stdout, migrated.stderr]) {
    assert.ok(!text.includes('Secret Phone'))
    assert.ok(!text.includes('legacy-device-key-value'))
    assert.ok(!text.includes('legacy-secret-ticket'))
    assert.ok(!text.includes('/private/token-file'))
  }
  const after = JSON.parse(readFileSync(v1DevicesPath(home), 'utf8'))
  assert.deepEqual(after.devices.map((row) => row.deviceId).sort(), ['dev_eeeeeeeeeeeeeeee', 'dev_ffffffffffffffff'])

  const backups = spawnSync(process.execPath, ['scripts/migrate-mobile-v1.mjs', 'backups', '--home', home], { encoding: 'utf8' })
  assert.equal(backups.status, 0)
  const listed = JSON.parse(backups.stdout).backups
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, migratedJson.backupId)

  const backupDir = join(home, 'storages', 'dsh-mobile-v1', 'migration-backups', migratedJson.backupId)
  assert.equal(statSync(backupDir).mode & 0o777, 0o700)
  assert.equal(statSync(join(backupDir, 'devices.json')).mode & 0o777, 0o600)

  const rolled = spawnSync(process.execPath, [
    'scripts/migrate-mobile-v1.mjs', 'rollback', '--home', home, '--backup-id', migratedJson.backupId,
  ], { encoding: 'utf8' })
  assert.equal(rolled.status, 0, rolled.stderr)
  assert.deepEqual(JSON.parse(rolled.stdout).restored.sort(), ['devices.json', 'identity.json'])
  const restored = JSON.parse(readFileSync(v1DevicesPath(home), 'utf8'))
  assert.deepEqual(restored.devices.map((row) => row.deviceId), ['dev_ffffffffffffffff'])
  assert.equal(existsSync(join(home, 'mobile-v1.json')), true)
  assert.equal(readFileSync(join(legacyDir, 'devices.json'), 'utf8').includes('Secret Phone'), true)
})
