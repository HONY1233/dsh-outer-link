import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createManifest } from '../../lib/mobile-v1/release-manifest.js'
import { computeReleaseId } from '../../lib/mobile-v1/release-train.js'

const CLI = 'scripts/release-manifest.mjs'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'dsh-release-manifest-'))
}

function writeJson(dir, name, value) {
  const path = join(dir, name)
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
  return path
}

function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' })
}

function baseManifest(extra = {}) {
  return createManifest({
    releaseId: 'rel-test-manifest',
    appVersion: '0.5.183',
    features: ['sessions', 'stream'],
    peerRange: '>=0.2.0-0 || ^0.3.0-alpha.1',
    runtimeClosureHash: 'a'.repeat(64),
    cliAssetsHash: 'b'.repeat(32),
    components: { engine: '1.0.0' },
    ...extra,
  })
}

test('release manifest CLI computes and verifies deterministic releaseId', () => {
  const dir = tempDir()
  const manifest = baseManifest()
  const computed = computeReleaseId(manifest)
  const path = writeJson(dir, 'manifest.json', { ...manifest, releaseId: computed })
  const computedRun = run(['compute-release-id', '--file', path, '--require-computed-id'])
  assert.equal(computedRun.status, 0, computedRun.stderr)
  const computedJson = JSON.parse(computedRun.stdout)
  assert.equal(computedJson.ok, true)
  assert.equal(computedJson.releaseId, computed)
  assert.equal(computedJson.computedReleaseId, computed)
  assert.equal(computedJson.matchesComputedId, true)

  const verified = run(['verify-manifest', '--file', path, '--apk-version', '0.5.183', '--require-computed-id'])
  assert.equal(verified.status, 0, verified.stderr)
  const verifiedJson = JSON.parse(verified.stdout)
  assert.equal(verifiedJson.ok, true)
  assert.equal(verifiedJson.releaseId, computed)
  assert.equal(verifiedJson.appVersion, '0.5.183')
  assert.equal(verifiedJson.edition, 'remote')

  const mismatchVersion = run(['verify-manifest', '--file', path, '--apk-version', '0.5.184'])
  assert.equal(mismatchVersion.status, 1)
  assert.equal(JSON.parse(mismatchVersion.stdout).error.code, 'apk-version-mismatch')

  const manual = writeJson(dir, 'manual-id.json', { ...manifest, releaseId: 'rel-manual-id' })
  const manualRun = run(['verify-manifest', '--file', manual, '--require-computed-id'])
  assert.equal(manualRun.status, 1)
  assert.equal(JSON.parse(manualRun.stdout).error.code, 'release-id-mismatch')
})

test('release manifest CLI rejects immutable changes and invalid manifests', () => {
  const dir = tempDir()
  const first = baseManifest()
  const previous = writeJson(dir, 'previous.json', first)
  const unchanged = writeJson(dir, 'unchanged.json', { ...first })
  const ok = run(['verify-manifest', '--file', unchanged, '--previous', previous])
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(JSON.parse(ok.stdout).immutableWithPrevious, true)

  const changed = writeJson(dir, 'changed.json', { ...first, features: ['sessions'], cliAssetsHash: 'c'.repeat(32) })
  const rejected = run(['verify-manifest', '--file', changed, '--previous', previous])
  assert.equal(rejected.status, 1)
  const rejectedJson = JSON.parse(rejected.stdout)
  assert.equal(rejectedJson.ok, false)
  assert.equal(rejectedJson.error.code, 'immutable-field-changed')
  assert.deepEqual(rejectedJson.error.mismatches.sort(), ['cliAssetsHash', 'features'])

  const newTrain = writeJson(dir, 'new-train.json', { ...first, releaseId: 'rel-next-train', features: ['sessions'] })
  const allowed = run(['verify-manifest', '--file', newTrain, '--previous', previous])
  assert.equal(allowed.status, 0, allowed.stderr)
  assert.equal(JSON.parse(allowed.stdout).immutableWithPrevious, true)

  const invalid = writeJson(dir, 'invalid.json', { schema: 1 })
  const failed = run(['verify-manifest', '--file', invalid])
  assert.equal(failed.status, 1)
  assert.equal(JSON.parse(failed.stdout).ok, false)
})

test('release manifest CLI supports triple comparison without echoing payloads', () => {
  const dir = tempDir()
  const manifest = writeJson(dir, 'manifest.json', baseManifest({ marker: 'manifest-secret-marker' }))
  const capabilities = writeJson(dir, 'capabilities.json', {
    contract: 2,
    features: ['sessions', 'stream'],
    marker: 'capabilities-secret-marker',
  })
  const engine = writeJson(dir, 'engine.json', {
    runtimeClosureHash: 'a'.repeat(64),
    cliAssetsHash: 'b'.repeat(32),
    marker: 'engine-secret-marker',
  })
  const passed = run(['verify-triple', '--file', manifest, '--capabilities', capabilities, '--engine', engine])
  assert.equal(passed.status, 0, passed.stderr)
  assert.deepEqual(JSON.parse(passed.stdout), { ok: true, mismatches: [] })
  for (const marker of ['manifest-secret-marker', 'capabilities-secret-marker', 'engine-secret-marker']) {
    assert.equal(passed.stdout.includes(marker), false)
  }

  const badCapabilities = writeJson(dir, 'bad-capabilities.json', { contract: 1, features: ['sessions'] })
  const badEngine = writeJson(dir, 'bad-engine.json', {
    runtimeClosureHash: 'd'.repeat(64),
    cliAssetsHash: 'e'.repeat(32),
  })
  const rejected = run(['verify-triple', '--file', manifest, '--capabilities', badCapabilities, '--engine', badEngine])
  assert.equal(rejected.status, 1)
  const rejectedJson = JSON.parse(rejected.stdout)
  assert.equal(rejectedJson.ok, false)
  assert.deepEqual(rejectedJson.mismatches.sort(), ['cliAssetsHash', 'contract', 'features', 'runtimeClosureHash'])
})

test('release manifest CLI enforces deprecated field lifecycle and emits rollback decisions', () => {
  const dir = tempDir()
  const kept = run(['lifecycle', '--release-ids', 'r1,r2,r3', '--deprecated-in', 'r1', '--removed-in', 'r3'])
  assert.equal(kept.status, 0, kept.stderr)
  assert.equal(JSON.parse(kept.stdout).ok, true)
  const short = run(['lifecycle', '--release-ids', 'r1,r2,r3', '--deprecated-in', 'r1', '--removed-in', 'r2'])
  assert.equal(short.status, 1)
  assert.equal(JSON.parse(short.stdout).reason, 'retention-below-two-release-ids')

  const signals = writeJson(dir, 'signals.json', { generation404: 3, unauthorizedRate: 0.03, cliChecksumFailRate: 0.06 })
  const rollback = run(['rollback', '--signals', signals, '--baseline-unauthorized-rate', '0.01'])
  assert.equal(rollback.status, 0, rollback.stderr)
  const rollbackJson = JSON.parse(rollback.stdout)
  assert.equal(rollbackJson.ok, true)
  assert.equal(rollbackJson.rollback, true)
  assert.equal(rollbackJson.newReleaseId, false)
  assert.equal(rollbackJson.contractChange, false)
  assert.deepEqual(rollbackJson.reasons.sort(), [
    'cli-checksum-fail-rate',
    'generation-404-threshold',
    'unauthorized-rate-above-baseline',
  ])

  const healthy = writeJson(dir, 'healthy.json', { generation404: 1, unauthorizedRate: 0.01, cliChecksumFailRate: 0.01 })
  const noRollback = run(['rollback', '--signals', healthy, '--baseline-unauthorized-rate', '0.01'])
  assert.equal(noRollback.status, 0)
  assert.equal(JSON.parse(noRollback.stdout).rollback, false)
})

test('release manifest CLI evaluates skew warnings and rejects bad usage', () => {
  const inside = run(['skew', '--app-peer-version', '0.3.5', '--host-peer-range', '^0.3.0'])
  assert.equal(inside.status, 0, inside.stderr)
  assert.equal(JSON.parse(inside.stdout).compatible, true)

  const outside = run(['skew', '--app-peer-version', '9.9.9', '--host-peer-range', '^0.3.0'])
  assert.equal(outside.status, 0, outside.stderr)
  const outsideJson = JSON.parse(outside.stdout)
  assert.equal(outsideJson.ok, true)
  assert.equal(outsideJson.compatible, false)
  assert.equal(outsideJson.warn, true)
  assert.equal(outsideJson.disconnect, false)
  assert.equal(outsideJson.clearCredentials, false)

  const exact = run([
    'skew', '--app-peer-version', '0.3.0-rc.1', '--host-peer-range', '^0.3.0',
    '--exact-peers', '0.3.0-rc.1',
  ])
  assert.equal(exact.status, 0, exact.stderr)
  assert.equal(JSON.parse(exact.stdout).compatible, true)

  const invalid = run(['skew', '--unknown', 'value'])
  assert.equal(invalid.status, 2)
  assert.equal(JSON.parse(invalid.stderr).ok, false)
  const missing = run(['verify-manifest'])
  assert.equal(missing.status, 2)
})
