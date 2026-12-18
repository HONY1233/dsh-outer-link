import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import {
  createFileBootstrapRuntime,
  deployBootstrapAssets,
  loadBootstrapState,
  restoreBootstrapAssets,
  snapshotBootstrapAssets,
  verifyBootstrapDeployment,
} from '../../lib/mobile-v1/bootstrap-runtime.js'
import { runCli } from '../../lib/mobile-v1/cli-runner.js'
import { DeviceStore, devicesPath, readTicket } from '../../lib/mobile-v1/store.js'

const home = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-cli-'))
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = home

function makeFixture({ tamper = false, platform = 'linux', arch = 'x64' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-bootstrap-'))
  const assetsDir = join(dir, 'assets')
  const bytes = Buffer.from('#!/bin/sh\necho verified\n', 'utf8')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const manifest = {
    schema: 1,
    version: '1.0.0',
    assets: [{
      name: 'dsh-mobile-cli',
      version: '1.0.0',
      os: platform,
      arch,
      sha256,
      executable: true,
      readonly: true,
    }],
  }
  const manifestPath = join(dir, 'cli-assets.json')
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  // assetsDir is derived from manifest dir by default; place asset alongside.
  writeFileSync(join(dir, 'dsh-mobile-cli'), tamper ? Buffer.from('tampered') : bytes)
  return { dir, assetsDir: dir, manifestPath, bytes, sha256 }
}

test('bootstrap runtime verifies platform/digest and fails closed with closed codes', () => {
  const fixture = makeFixture()
  const ok = verifyBootstrapDeployment({ manifestPath: fixture.manifestPath, assetsDir: fixture.assetsDir, platform: 'linux', arch: 'x64' })
  assert.equal(ok.ok, true)
  assert.match(ok.cliAssetsHash, /^[0-9a-f]{64}$/)
  assert.equal(ok.checks[0].sha256Match, true)
  assert.equal(ok.asset.name, 'dsh-mobile-cli')

  const wrongPlatform = verifyBootstrapDeployment({ manifestPath: fixture.manifestPath, assetsDir: fixture.assetsDir, platform: 'darwin', arch: 'x64' })
  assert.equal(wrongPlatform.ok, false)
  assert.equal(wrongPlatform.code, 'PLATFORM_MISMATCH')

  const tampered = makeFixture({ tamper: true })
  const mismatch = verifyBootstrapDeployment({ manifestPath: tampered.manifestPath, assetsDir: tampered.assetsDir, platform: 'linux', arch: 'x64' })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.code, 'CHECKSUM_MISMATCH')

  const missing = verifyBootstrapDeployment({ manifestPath: join(fixture.dir, 'missing.json'), assetsDir: fixture.assetsDir, platform: 'linux', arch: 'x64' })
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'ASSET_MISSING')
})

test('bootstrap deploy writes owner-only tree and runtime persists state', async () => {
  const fixture = makeFixture()
  const targetDir = join(fixture.dir, 'bootstrap-root')
  const result = deployBootstrapAssets({ manifestPath: fixture.manifestPath, assetsDir: fixture.assetsDir, targetDir, platform: 'linux', arch: 'x64' })
  assert.equal(result.ok, true)
  assert.equal(statSync(targetDir).mode & 0o777, 0o700)
  assert.equal(statSync(join(targetDir, 'bin')).mode & 0o777, 0o700)
  // readonly + executable => 0500
  assert.equal(statSync(join(targetDir, 'bin', 'dsh-mobile-cli')).mode & 0o777, 0o500)
  assert.equal(statSync(join(targetDir, 'deployed.json')).mode & 0o777, 0o600)

  const deployed = makeFixture()
  chmodSync(join(deployed.dir, 'dsh-mobile-cli'), 0o644)
  const statePath = join(deployed.dir, 'state', 'bootstrap-state.json')
  const runtime = createFileBootstrapRuntime({
    manifestPath: deployed.manifestPath,
    assetsDir: deployed.assetsDir,
    targetDir: join(deployed.dir, 'root'),
    statePath,
    platform: 'linux',
    arch: 'x64',
    startSupervisor: async () => {},
  })
  const state = await runtime.run()
  assert.equal(state.bootstrapState, 'ready')
  assert.match(state.cliAssetsHash, /^[0-9a-f]{64}$/)
  assert.equal(statSync(statePath).mode & 0o777, 0o600)
  const loaded = loadBootstrapState(statePath)
  assert.equal(loaded.bootstrapState, 'ready')
  const again = await runtime.run()
  assert.equal(again.bootstrapState, 'ready')
  assert.equal(again.attempts, state.attempts, 'ready re-entry is idempotent')

  const noSupervisor = makeFixture()
  const failing = createFileBootstrapRuntime({
    manifestPath: noSupervisor.manifestPath,
    assetsDir: noSupervisor.assetsDir,
    targetDir: join(noSupervisor.dir, 'root'),
    statePath: join(noSupervisor.dir, 'state.json'),
    platform: 'linux',
    arch: 'x64',
  })
  const failed = await failing.run()
  assert.equal(failed.bootstrapState, 'failed')
  assert.equal(failed.bootstrapFailure, 'SUPERVISOR_FAILED')

  const portConflict = makeFixture()
  const conflicted = createFileBootstrapRuntime({
    manifestPath: portConflict.manifestPath,
    assetsDir: portConflict.assetsDir,
    targetDir: join(portConflict.dir, 'root'),
    statePath: join(portConflict.dir, 'state.json'),
    platform: 'linux',
    arch: 'x64',
    startSupervisor: async () => {},
    probePort: async () => { const error = new Error('port busy'); error.code = 'PORT_CONFLICT'; throw error },
  })
  const conflictedState = await conflicted.run()
  assert.equal(conflictedState.bootstrapState, 'failed')
  assert.equal(conflictedState.bootstrapFailure, 'PORT_CONFLICT')
})

test('bootstrap retry recovers after checksum and port failures without fake ready', async () => {
  const fixture = makeFixture({ tamper: true })
  const targetDir = join(fixture.dir, 'root')
  const statePath = join(fixture.dir, 'state.json')
  const runtime = createFileBootstrapRuntime({
    manifestPath: fixture.manifestPath,
    assetsDir: fixture.assetsDir,
    targetDir,
    statePath,
    platform: 'linux',
    arch: 'x64',
    startSupervisor: async () => {},
  })
  const failed = await runtime.run()
  assert.equal(failed.bootstrapState, 'failed')
  assert.equal(failed.bootstrapFailure, 'CHECKSUM_MISMATCH')
  assert.equal(failed.attempts, 1)
  assert.equal(loadBootstrapState(statePath).bootstrapFailure, 'CHECKSUM_MISMATCH')

  writeFileSync(join(fixture.dir, 'dsh-mobile-cli'), fixture.bytes)
  const recovered = await runtime.retry()
  assert.equal(recovered.bootstrapState, 'ready')
  assert.equal(recovered.bootstrapFailure, undefined)
  assert.equal(recovered.attempts, 2)
  assert.equal(statSync(join(targetDir, 'bin', 'dsh-mobile-cli')).mode & 0o777, 0o500)
  assert.equal(loadBootstrapState(statePath).bootstrapState, 'ready')

  const portFixture = makeFixture()
  let busy = true
  const portRuntime = createFileBootstrapRuntime({
    manifestPath: portFixture.manifestPath,
    assetsDir: portFixture.assetsDir,
    targetDir: join(portFixture.dir, 'root'),
    statePath: join(portFixture.dir, 'state.json'),
    platform: 'linux',
    arch: 'x64',
    startSupervisor: async () => {},
    probePort: async () => {
      if (busy) { const error = new Error('port busy'); error.code = 'PORT_CONFLICT'; throw error }
    },
  })
  const conflicted = await portRuntime.run()
  assert.equal(conflicted.bootstrapState, 'failed')
  assert.equal(conflicted.bootstrapFailure, 'PORT_CONFLICT')
  assert.equal(conflicted.attempts, 1)
  busy = false
  const retried = await portRuntime.retry()
  assert.equal(retried.bootstrapState, 'ready')
  assert.equal(retried.attempts, 2)
  assert.equal((await portRuntime.run()).attempts, 2, 'ready remains idempotent')
})

test('bootstrap snapshot and wholesale restore keep owner-only permissions and fail closed', () => {
  const first = makeFixture()
  const targetDir = join(first.dir, 'bootstrap-root')
  const snapshotDir = join(first.dir, 'snapshot')
  assert.equal(deployBootstrapAssets({
    manifestPath: first.manifestPath,
    assetsDir: first.assetsDir,
    targetDir,
    platform: 'linux',
    arch: 'x64',
  }).ok, true)
  const firstHash = JSON.parse(readFileSync(join(targetDir, 'deployed.json'), 'utf8')).cliAssetsHash
  const snap = snapshotBootstrapAssets({ targetDir, snapshotDir })
  assert.equal(snap.ok, true)
  assert.equal(snap.cliAssetsHash, firstHash)
  assert.deepEqual(snap.files, ['dsh-mobile-cli'])
  assert.equal(statSync(snapshotDir).mode & 0o777, 0o700)
  assert.equal(statSync(join(snapshotDir, 'bin')).mode & 0o777, 0o700)
  assert.equal(statSync(join(snapshotDir, 'bin', 'dsh-mobile-cli')).mode & 0o777, 0o500)
  assert.equal(statSync(join(snapshotDir, 'deployed.json')).mode & 0o777, 0o600)

  const secondBytes = Buffer.from('#!/bin/sh\necho second\n', 'utf8')
  const secondSha = createHash('sha256').update(secondBytes).digest('hex')
  const secondDir = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-bootstrap-v2-'))
  writeFileSync(join(secondDir, 'dsh-mobile-cli'), secondBytes)
  writeFileSync(join(secondDir, 'cli-assets.json'), `${JSON.stringify({
    schema: 1,
    version: '2.0.0',
    assets: [{ name: 'dsh-mobile-cli', version: '2.0.0', os: 'linux', arch: 'x64', sha256: secondSha, executable: true, readonly: true }],
  }, null, 2)}\n`)
  assert.equal(deployBootstrapAssets({
    manifestPath: join(secondDir, 'cli-assets.json'),
    assetsDir: secondDir,
    targetDir,
    platform: 'linux',
    arch: 'x64',
  }).ok, true)
  assert.equal(readFileSync(join(targetDir, 'bin', 'dsh-mobile-cli'), 'utf8'), secondBytes.toString('utf8'))

  const restored = restoreBootstrapAssets({ snapshotDir, targetDir })
  assert.equal(restored.ok, true)
  assert.equal(restored.cliAssetsHash, firstHash)
  assert.equal(readFileSync(join(targetDir, 'bin', 'dsh-mobile-cli'), 'utf8'), first.bytes.toString('utf8'))
  assert.equal(statSync(targetDir).mode & 0o777, 0o700)
  assert.equal(statSync(join(targetDir, 'bin')).mode & 0o777, 0o700)
  assert.equal(statSync(join(targetDir, 'bin', 'dsh-mobile-cli')).mode & 0o777, 0o500)
  assert.equal(statSync(join(targetDir, 'deployed.json')).mode & 0o777, 0o600)

  const tamperedDir = join(first.dir, 'snapshot-tampered')
  chmodSync(snapshotDir, 0o700)
  chmodSync(join(snapshotDir, 'bin'), 0o700)
  chmodSync(join(snapshotDir, 'bin', 'dsh-mobile-cli'), 0o600)
  assert.equal(snapshotBootstrapAssets({ targetDir, snapshotDir: tamperedDir }).ok, true)
  chmodSync(join(tamperedDir, 'bin', 'dsh-mobile-cli'), 0o600)
  writeFileSync(join(tamperedDir, 'bin', 'dsh-mobile-cli'), 'tampered')
  const failed = restoreBootstrapAssets({ snapshotDir: tamperedDir, targetDir })
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'CHECKSUM_MISMATCH')
  assert.equal(readFileSync(join(targetDir, 'bin', 'dsh-mobile-cli'), 'utf8'), first.bytes.toString('utf8'))
})

function parseOutput(result) {
  assert.equal(result.stderr, '')
  return JSON.parse(result.stdout)
}

test('CLI status, doctor and bootstrap verify are read-only viewer commands with redacted output', async () => {
  const fixture = makeFixture()
  const status = await runCli(['status'], { home, env: {}, instanceId: 'abcdef1234567890zz', bootstrapState: { bootstrapState: 'absent', attempts: 0 } })
  assert.equal(status.exitCode, 0)
  const statusJson = parseOutput(status)
  assert.equal(statusJson.command, 'status')
  assert.equal(statusJson.result.instanceIdShort, 'abcdef1234567890')
  assert.equal(statusJson.result.bootstrapState, 'absent')

  const doctor = await runCli(['doctor'], { home, env: {}, bootstrapState: { bootstrapState: 'absent', attempts: 0 }, auditCount: 3 })
  assert.equal(doctor.exitCode, 0)
  const doctorJson = parseOutput(doctor)
  assert.equal(doctorJson.command, 'doctor')
  assert.equal(doctorJson.doctor.auditCount, 3)
  assert.equal('details' in doctorJson.doctor, false)

  const verified = await runCli(['bootstrap', 'verify'], {
    home,
    env: {},
    manifestPath: fixture.manifestPath,
    assetsDir: fixture.assetsDir,
    platform: 'linux',
    arch: 'x64',
  })
  assert.equal(verified.exitCode, 0)
  const verifiedJson = parseOutput(verified)
  assert.equal(verifiedJson.result.ok, true)
  assert.equal(verifiedJson.result.checks[0].sha256Match, true)
  assert.equal(verifiedJson.result.cliAssetsHash.length, 32)

  const tampered = makeFixture({ tamper: true })
  const failed = await runCli(['bootstrap', 'verify'], {
    home,
    env: {},
    manifestPath: tampered.manifestPath,
    assetsDir: tampered.assetsDir,
    platform: 'linux',
    arch: 'x64',
  })
  assert.equal(failed.exitCode, 2)
  assert.equal(parseOutput(failed).result.code, 'CHECKSUM_MISMATCH')
})

test('CLI mutating commands enforce admin+six-step+confirmation+requestId and audit without values', async () => {
  const audits = []
  const store = new DeviceStore()
  mkdirSync(dirname(devicesPath()), { recursive: true, mode: 0o700 })
  writeFileSync(devicesPath(), JSON.stringify({ version: 1, devices: [] }), { mode: 0o600 })
  const viewerPair = await runCli(['pair', '--yes', '--request-id', 'p1'], { home, env: {}, actor: { scope: 'viewer', sixStepVerified: true }, audit: (r) => audits.push(r) })
  assert.equal(viewerPair.exitCode, 2)
  assert.match(viewerPair.stderr, /SCOPE_DENIED/)

  const unverified = await runCli(['pair', '--yes', '--request-id', 'p1'], { home, env: {}, actor: { scope: 'admin', sixStepVerified: false }, audit: (r) => audits.push(r) })
  assert.equal(unverified.exitCode, 2)
  assert.match(unverified.stderr, /UNAUTHORIZED/)

  const admin = { scope: 'admin', sixStepVerified: true }
  const noConfirm = await runCli(['pair', '--request-id', 'p1'], { home, env: {}, actor: admin, audit: (r) => audits.push(r) })
  assert.equal(noConfirm.exitCode, 2)
  assert.match(noConfirm.stderr, /confirmation-required/)

  const noRequestId = await runCli(['pair', '--yes'], { home, env: {}, actor: admin, audit: (r) => audits.push(r) })
  assert.equal(noRequestId.exitCode, 2)
  assert.match(noRequestId.stderr, /requestId-required/)

  const paired = await runCli(['pair', '--yes', '--request-id', 'p2'], {
    home,
    env: {},
    actor: admin,
    instanceId: 'host-1',
    urls: ['http://127.0.0.1:3090'],
    audit: (r) => audits.push(r),
  })
  assert.equal(paired.exitCode, 0)
  const pairing = parseOutput(paired)
  assert.equal(pairing.command, 'pair')
  assert.match(pairing.uri, /^dshpair:\/\//)
  assert.ok(!paired.stdout.includes('credential'))
  const again = await runCli(['pair', '--yes', '--request-id', 'p3'], {
    home,
    env: {},
    actor: admin,
    instanceId: 'host-1',
    urls: ['http://127.0.0.1:3090'],
    audit: (r) => audits.push(r),
  })
  assert.equal(parseOutput(again).uri, pairing.uri, 'panel and CLI share the active ticket')
  assert.equal(readTicket()?.ticket !== undefined, true)

  const created = store.create({
    name: 'Test Phone',
    keyId: 'key-1',
    deviceKey: 'device-key-secret',
    credential: 'credential-secret-value',
    scope: 'operator',
  })
  const revoked = await runCli(['revoke', '--device', created.deviceId, '--yes', '--request-id', 'r1'], {
    home,
    env: {},
    actor: admin,
    audit: (r) => audits.push(r),
  })
  assert.equal(revoked.exitCode, 0)
  assert.equal(parseOutput(revoked).result.revoked, true)
  assert.equal(store.findByKeyId('key-1'), null)
  assert.equal(readTicket(), null, 'revocation invalidates the unused pairing ticket')
  assert.deepEqual(audits.map((record) => record.command), ['pair', 'pair', 'revoke'])
  const auditText = JSON.stringify(audits)
  assert.ok(!auditText.includes('credential-secret-value'))
  assert.ok(!auditText.includes('device-key-secret'))
  assert.ok(!auditText.includes(pairing.uri))

  const retryFailed = await runCli(['bootstrap', 'retry', '--yes', '--request-id', 'b1'], {
    home,
    env: {},
    actor: admin,
    audit: (r) => audits.push(r),
  })
  assert.equal(retryFailed.exitCode, 2)
  assert.match(retryFailed.stderr, /bootstrap-unavailable/)

  const fixture = makeFixture()
  const runtime = createFileBootstrapRuntime({
    manifestPath: fixture.manifestPath,
    assetsDir: fixture.assetsDir,
    targetDir: join(fixture.dir, 'root'),
    statePath: join(fixture.dir, 'state.json'),
    platform: 'linux',
    arch: 'x64',
    startSupervisor: async () => {},
  })
  const retried = await runCli(['bootstrap', 'retry', '--yes', '--request-id', 'b2'], {
    home,
    env: {},
    actor: admin,
    bootstrap: runtime,
    audit: (r) => audits.push(r),
  })
  assert.equal(retried.exitCode, 0)
  assert.equal(parseOutput(retried).result.bootstrapState, 'ready')
})

test('executable CLI entry runs status and exits without leaking state', () => {
  const result = spawnSync(process.execPath, ['lib/cli/mobile-v1.cjs', 'status'], {
    cwd: process.cwd(),
    env: { ...process.env, DSH_HOME: home },
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  const parsed = JSON.parse(result.stdout)
  assert.equal(parsed.command, 'status')
  assert.equal(parsed.result.bootstrapState, 'absent')
  assert.ok(!result.stdout.includes('credential'))
})

test.after(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
})
