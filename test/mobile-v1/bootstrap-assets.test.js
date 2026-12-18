import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

import {
  ASSET_FIELDS,
  BOOTSTRAP_FAILURES,
  computeCliAssetsHash,
  selectAsset,
  validateAsset,
  validateBootstrapFailure,
  validateCliAssets,
  verifyAssetDigest,
} from '../../lib/mobile-v1/bootstrap-assets.js'

const digest = (data) => createHash('sha256').update(data).digest('hex')
const linuxBytes = Buffer.from('cli-linux')
const darwinBytes = Buffer.from('cli-darwin')

const manifest = {
  schema: 1,
  version: '1.0.0',
  assets: [
    { name: 'dsh', version: '1.0.0', os: 'linux', arch: 'x64', sha256: digest(linuxBytes), executable: true, readonly: true },
    { name: 'dsh', version: '1.0.0', os: 'darwin', arch: 'arm64', sha256: digest(darwinBytes), executable: true, readonly: true },
  ],
}

test('cli asset rows require exactly the seven contract fields', () => {
  assert.deepEqual([...ASSET_FIELDS], ['name', 'version', 'os', 'arch', 'sha256', 'executable', 'readonly'])
  const row = validateAsset(manifest.assets[0])
  assert.deepEqual(Object.keys(row).sort(), [...ASSET_FIELDS].sort())
  assert.throws(() => validateAsset({ ...manifest.assets[0], extra: true }), /unexpected field/)
  assert.throws(() => validateAsset({ ...manifest.assets[0], os: 'freebsd' }), /os must be/)
  assert.throws(() => validateAsset({ ...manifest.assets[0], sha256: 'abc' }), /64-char hex/)
  assert.throws(() => validateAsset({ ...manifest.assets[0], executable: 'yes' }), /executable/)
})

test('manifest validation rejects duplicates and bad schema', () => {
  const validated = validateCliAssets(manifest)
  assert.equal(validated.assets.length, 2)
  assert.throws(() => validateCliAssets({ ...manifest, schema: 2 }), /schema/)
  assert.throws(() => validateCliAssets({ ...manifest, assets: [manifest.assets[0], manifest.assets[0]] }), /duplicate/)
  assert.throws(() => validateCliAssets({ ...manifest, assets: [] }), /non-empty/)
})

test('digest verification and platform selection never execute binaries', () => {
  assert.equal(verifyAssetDigest(linuxBytes, digest(linuxBytes)).ok, true)
  assert.deepEqual(verifyAssetDigest(linuxBytes, digest(Buffer.from('other'))), { ok: false, code: 'CHECKSUM_MISMATCH' })
  const selected = selectAsset(validateCliAssets(manifest).assets, 'linux', 'x64')
  assert.equal(selected.ok, true)
  assert.equal(selected.asset.os, 'linux')
  assert.deepEqual(selectAsset(validateCliAssets(manifest).assets, 'win32', 'x64'), { ok: false, code: 'PLATFORM_MISMATCH' })
  assert.deepEqual(selectAsset(validateCliAssets(manifest).assets, 'linux', 'x64', 'other'), { ok: false, code: 'ASSET_MISSING' })
})

test('manifest hash is stable and failures are a closed set', () => {
  const raw = JSON.stringify(manifest)
  assert.equal(computeCliAssetsHash(raw), digest(raw))
  assert.equal(computeCliAssetsHash(Buffer.from(raw)), digest(raw))
  assert.equal(BOOTSTRAP_FAILURES.length, 5)
  for (const code of BOOTSTRAP_FAILURES) assert.equal(validateBootstrapFailure(code), code)
  assert.throws(() => validateBootstrapFailure('NETWORK_DOWN'), /bootstrapFailure/)
})
