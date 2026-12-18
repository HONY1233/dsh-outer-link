import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_COOKIE_MAX_AGE_DAYS,
  MANIFEST_REQUIRED_FIELDS,
  compareManifestToCapabilities,
  cookiePolicy,
  createManifest,
  sameEditionInstance,
  validateEngineAssets,
  validateManifest,
} from '../../lib/mobile-v1/release-manifest.js'

const base = {
  releaseId: 'rel-1',
  appVersion: '0.5.183',
  features: ['sessions', 'stream'],
  peerRange: '>=0.2.0-0 || ^0.3.0-alpha.1',
  runtimeClosureHash: 'a'.repeat(64),
  cliAssetsHash: 'b'.repeat(32),
}

test('release manifest defaults cookie lifetime to 30 days and validates closures', () => {
  const manifest = createManifest(base)
  assert.equal(manifest.schema, 1)
  assert.equal(manifest.contract, 2)
  assert.equal(manifest.minApp, 0)
  assert.equal(manifest.cookieMaxAgeDays, 30)
  assert.equal(DEFAULT_COOKIE_MAX_AGE_DAYS, 30)
  assert.ok(MANIFEST_REQUIRED_FIELDS.includes('runtimeClosureHash'))
  assert.throws(() => createManifest({ ...base, runtimeClosureHash: 'small' }), /runtimeClosureHash/)
  assert.throws(() => createManifest({ ...base, cliAssetsHash: 'xyz' }), /cliAssetsHash/)
  assert.throws(() => createManifest({ ...base, cookieMaxAgeDays: 0 }), /cookieMaxAgeDays/)
  assert.throws(() => validateManifest({ ...base, schema: 1 }), /missing/)
})

test('manifest comparison reports mismatches without secret material', () => {
  const manifest = createManifest(base)
  const capabilities = { contract: 2, features: ['sessions'] }
  assert.deepEqual(compareManifestToCapabilities({ manifest, capabilities }), { ok: true, mismatches: [] })
  const mismatch = compareManifestToCapabilities({
    manifest,
    capabilities: { contract: 1, features: [] },
    cliAssetsHash: 'c'.repeat(32),
    runtimeClosureHash: 'd'.repeat(64),
  })
  assert.equal(mismatch.ok, false)
  assert.deepEqual(mismatch.mismatches.sort(), ['cliAssetsHash', 'contract', 'runtimeClosureHash'])
})

test('edition identity is a double key and cookie policy reads manifest', () => {
  assert.equal(sameEditionInstance({ edition: 'remote', instanceId: 'a' }, { edition: 'remote', instanceId: 'a' }), true)
  assert.equal(sameEditionInstance({ edition: 'remote', instanceId: 'a' }, { edition: 'local', instanceId: 'a' }), false)
  assert.equal(sameEditionInstance({ edition: 'remote', instanceId: 'a' }, { edition: 'remote', instanceId: 'b' }), false)
  assert.deepEqual(cookiePolicy(createManifest(base)), { cookieMaxAgeDays: 30 })
})

test('engine asset closure is optional and rejects unsafe or unsupported declarations', () => {
  const assets = {
    engineAar: 'local-engine/engine.aar',
    rootfsBundle: 'local-engine/rootfs.bundle',
    companions: ['local-engine/libnode.so'],
    abis: ['arm64-v8a', 'x86_64'],
  }
  const manifest = createManifest({ ...base, edition: 'local', engineAssets: assets })
  assert.deepEqual(manifest.engineAssets, assets)
  assert.deepEqual(validateEngineAssets(assets), assets)
  assert.throws(() => createManifest({ ...base, engineAssets: { ...assets, engineAar: '../engine.aar' } }), /safe relative path/)
  assert.throws(() => createManifest({ ...base, engineAssets: { ...assets, engineAar: '/abs/engine.aar' } }), /safe relative path/)
  assert.throws(() => createManifest({ ...base, engineAssets: { ...assets, companions: [] } }), /companions/)
  assert.throws(() => createManifest({ ...base, engineAssets: { ...assets, abis: ['riscv64'] } }), /unsupported abi/)
  assert.throws(() => createManifest({ ...base, engineAssets: null }), /engineAssets/)
})
