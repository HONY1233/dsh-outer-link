import test from 'node:test'
import assert from 'node:assert/strict'

import { createManifest } from '../../lib/mobile-v1/release-manifest.js'
import {
  ROLLBACK_DEFAULTS,
  checkDeprecatedFieldLifecycle,
  checkReleaseImmutability,
  computeReleaseId,
  createRollbackMonitor,
  evaluatePeerSkew,
  parseSemver,
  satisfiesSemverRange,
  verifyTriple,
} from '../../lib/mobile-v1/release-train.js'

function manifest(extra = {}) {
  return createManifest({
    releaseId: 'rel-immutable',
    appVersion: '0.5.183',
    features: ['a', 'b'],
    peerRange: '>=0.2.0-0 || ^0.3.0-alpha.1',
    runtimeClosureHash: 'a'.repeat(64),
    cliAssetsHash: 'b'.repeat(32),
    components: { engine: '1.0.0' },
    ...extra,
  })
}

test('releaseId is deterministic and immutable under same id', () => {
  const first = computeReleaseId({ appVersion: '0.5.183', contract: 2, features: ['a'], runtimeClosureHash: 'a'.repeat(64) })
  const second = computeReleaseId({ runtimeClosureHash: 'a'.repeat(64), features: ['a'], contract: 2, appVersion: '0.5.183' })
  assert.equal(first, second)
  assert.match(first, /^rel-[0-9a-f]{16}$/)
  const m = manifest()
  assert.deepEqual(checkReleaseImmutability(m, { ...m }), { ok: true, mismatches: [] })
  const changed = checkReleaseImmutability(m, { ...m, cliAssetsHash: 'c'.repeat(32), features: ['a'] })
  assert.equal(changed.ok, false)
  assert.deepEqual(changed.mismatches.sort(), ['cliAssetsHash', 'features'])
  assert.equal(checkReleaseImmutability(m, { ...m, releaseId: 'rel-new', cliAssetsHash: 'c'.repeat(32) }).ok, true)
})

test('triple comparison covers manifest, capabilities and engine closure', () => {
  const m = manifest()
  const capabilities = { contract: 2, features: ['a', 'b'] }
  const engine = { runtimeClosureHash: 'a'.repeat(64), cliAssetsHash: 'b'.repeat(32) }
  assert.deepEqual(verifyTriple({ manifest: m, capabilities, engine }), { ok: true, mismatches: [] })
  const mismatch = verifyTriple({
    manifest: m,
    capabilities: { contract: 1, features: [] },
    engine: { runtimeClosureHash: 'd'.repeat(64), cliAssetsHash: 'e'.repeat(32) },
  })
  assert.equal(mismatch.ok, false)
  assert.deepEqual(mismatch.mismatches.sort(), ['cliAssetsHash', 'contract', 'features', 'runtimeClosureHash'])
  const withPlugin = manifest({ pluginSetHash: 'p'.repeat(32) })
  assert.deepEqual(verifyTriple({
    manifest: withPlugin,
    capabilities,
    engine: { ...engine, pluginSetHash: 'p'.repeat(32) },
  }), { ok: true, mismatches: [] })
  assert.equal(verifyTriple({
    manifest: withPlugin,
    capabilities,
    engine: { ...engine, pluginSetHash: 'q'.repeat(32) },
  }).mismatches.includes('pluginSetHash'), true)
  const engines = {
    engineAar: 'local-engine/engine.aar',
    rootfsBundle: 'local-engine/rootfs.bundle',
    companions: ['local-engine/libnode.so'],
    abis: ['arm64-v8a', 'x86_64'],
  }
  const withEngine = manifest({ edition: 'local', engineAssets: engines })
  assert.deepEqual(verifyTriple({
    manifest: withEngine,
    capabilities,
    engine: { ...engine, engineAssets: { ...engines, abis: ['x86_64', 'arm64-v8a'] } },
  }), { ok: true, mismatches: [] })
  assert.equal(verifyTriple({
    manifest: withEngine,
    capabilities,
    engine: { ...engine, engineAssets: { ...engines, rootfsBundle: 'local-engine/other.bundle' } },
  }).mismatches.includes('engineAssets'), true)
  assert.equal(verifyTriple({
    manifest: withEngine,
    capabilities,
    engine: { ...engine, engineAssets: { ...engines, engineAar: '../escape.aar' } },
  }).mismatches.includes('engineAssets'), true)
})

test('deprecated field must survive at least two releaseIds before removal', () => {
  assert.equal(checkDeprecatedFieldLifecycle({ releaseIds: ['r1', 'r2', 'r3'], deprecatedIn: 'r1' }).ok, true)
  assert.equal(checkDeprecatedFieldLifecycle({ releaseIds: ['r1', 'r2', 'r3'], deprecatedIn: 'r1', removedIn: 'r3' }).ok, true)
  assert.equal(checkDeprecatedFieldLifecycle({ releaseIds: ['r1', 'r2', 'r3'], deprecatedIn: 'r1', removedIn: 'r2' }).reason, 'retention-below-two-release-ids')
  assert.equal(checkDeprecatedFieldLifecycle({ releaseIds: [], deprecatedIn: 'r1' }).ok, false)
})

test('rollback triggers never create new releaseId or CONTRACT change', () => {
  assert.equal(ROLLBACK_DEFAULTS.generation404, 3)
  const monitor = createRollbackMonitor({ baselineUnauthorizedRate: 0.01 })
  assert.equal(monitor.evaluate({ generation404: 2, unauthorizedRate: 0.02, cliChecksumFailRate: 0.05 }).rollback, false)
  const generation = monitor.evaluate({ generation404: 3 })
  assert.equal(generation.rollback, true)
  assert.deepEqual(generation.reasons, ['generation-404-threshold'])
  assert.equal(generation.newReleaseId, false)
  assert.equal(generation.contractChange, false)
  const auth = monitor.evaluate({ unauthorizedRate: 0.03 })
  assert.equal(auth.reasons.includes('unauthorized-rate-above-baseline'), true)
  const checksum = monitor.evaluate({ cliChecksumFailRate: 0.06 })
  assert.equal(checksum.reasons.includes('cli-checksum-fail-rate'), true)
})

test('out-of-window peer skew warns without disconnect or credential deletion', () => {
  const exact = evaluatePeerSkew({ hostPeerRange: '^0.3.0', appPeerVersion: '0.3.0-rc.1', exactPeers: ['0.3.0-rc.1'] })
  assert.equal(exact.compatible, true)
  const outside = evaluatePeerSkew({ hostPeerRange: '^0.3.0', appPeerVersion: '9.9.9' })
  assert.equal(outside.compatible, false)
  assert.equal(outside.warn, true)
  assert.equal(outside.disconnect, false)
  assert.equal(outside.clearCredentials, false)
})

test('peer skew uses real semver comparison including prerelease ranges', () => {
  assert.deepEqual(parseSemver('v0.3.0-rc.1'), { major: 0, minor: 3, patch: 0, prerelease: ['rc', 1], raw: 'v0.3.0-rc.1' })
  assert.equal(parseSemver('0.3'), null)
  assert.equal(parseSemver('not-a-version'), null)
  const host = '>=0.2.0-0 || ^0.3.0-alpha.1'
  for (const ok of ['0.2.0-0', '0.2.5', '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.5', '0.4.0']) {
    assert.equal(satisfiesSemverRange(ok, host), true, ok)
    assert.equal(evaluatePeerSkew({ hostPeerRange: host, appPeerVersion: ok }).compatible, true, ok)
  }
  for (const outsideVersion of ['0.1.9']) {
    assert.equal(satisfiesSemverRange(outsideVersion, host), false, outsideVersion)
    assert.equal(evaluatePeerSkew({ hostPeerRange: host, appPeerVersion: outsideVersion }).compatible, false, outsideVersion)
  }
  for (const outsideVersion of ['0.3.0-alpha.0', '0.4.0', '9.9.9']) {
    assert.equal(satisfiesSemverRange(outsideVersion, '^0.3.0-alpha.1'), false, outsideVersion)
    assert.equal(evaluatePeerSkew({ hostPeerRange: '^0.3.0-alpha.1', appPeerVersion: outsideVersion }).compatible, false, outsideVersion)
  }
  assert.equal(satisfiesSemverRange('0.3.5', '^0.3.0'), true)
  assert.equal(satisfiesSemverRange('0.3.0-rc.1', '^0.3.0'), false)
  assert.equal(evaluatePeerSkew({ hostPeerRange: '^0.3.0', appPeerVersion: '0.3.0-rc.1', exactPeers: ['0.3.0-rc.1'] }).compatible, true)
  assert.equal(satisfiesSemverRange('1.9.9', '^1.2.3'), true)
  assert.equal(satisfiesSemverRange('2.0.0', '^1.2.3'), false)
  assert.equal(satisfiesSemverRange('1.2.9', '~1.2.3'), true)
  assert.equal(satisfiesSemverRange('1.3.0', '~1.2.3'), false)
  assert.equal(evaluatePeerSkew({ hostPeerRange: '^0.3.0', appPeerVersion: 'bad' }).reason, 'invalid-peer-version')
  assert.equal(evaluatePeerSkew({ hostPeerRange: 'not a range', appPeerVersion: '0.3.0' }).reason, 'invalid-peer-range')
  assert.equal(evaluatePeerSkew({ hostPeerRange: '', appPeerVersion: '0.3.0' }).reason, 'peer-range-missing')
})
