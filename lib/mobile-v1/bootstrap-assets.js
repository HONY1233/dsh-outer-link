/**
 * Manifest for the packaged local-Host bootstrap CLI assets.
 *
 * Targets the seven-field entry required by the supplement §10.3. The manifest
 * is data only; verification never executes a downloaded binary.
 * @module dsh-mobile-v1/bootstrap-assets
 */
import { createHash } from 'node:crypto'

/** Required fields for each CLI asset row. */
export const ASSET_FIELDS = Object.freeze([
  'name',
  'version',
  'os',
  'arch',
  'sha256',
  'executable',
  'readonly',
])

/** Supported OS identifiers (Node process.platform vocabulary). */
export const ASSET_OS = Object.freeze(['win32', 'darwin', 'linux'])

/** Supported architecture identifiers. */
export const ASSET_ARCH = Object.freeze(['x64', 'arm64'])

/** Closed bootstrap failure reasons. */
export const BOOTSTRAP_FAILURES = Object.freeze([
  'ASSET_MISSING',
  'CHECKSUM_MISMATCH',
  'PLATFORM_MISMATCH',
  'SUPERVISOR_FAILED',
  'PORT_CONFLICT',
])

/** Expected manifest envelope fields. */
export const ASSET_MANIFEST_FIELDS = Object.freeze(['schema', 'version', 'assets'])

/**
 * Validate one asset row and require exactly the seven contract fields.
 * @param {unknown} asset - candidate asset row.
 * @returns {{ name: string, version: string, os: string, arch: string, sha256: string, executable: boolean, readonly: boolean }} normalized row.
 */
export function validateAsset(asset) {
  if (asset === null || typeof asset !== 'object' || Array.isArray(asset)) {
    throw new TypeError('dsh-mobile-v1: cli asset must be an object')
  }
  const keys = Object.keys(asset)
  for (const field of ASSET_FIELDS) {
    if (!(field in asset)) throw new Error(`dsh-mobile-v1: cli asset missing ${field}`)
  }
  for (const key of keys) {
    if (!ASSET_FIELDS.includes(key)) throw new Error(`dsh-mobile-v1: cli asset has unexpected field ${key}`)
  }
  const { name, version, os, arch, sha256, executable, readonly } = asset
  if (typeof name !== 'string' || name === '') throw new Error('dsh-mobile-v1: cli asset name must be a non-empty string')
  if (typeof version !== 'string' || version === '') throw new Error('dsh-mobile-v1: cli asset version must be a non-empty string')
  if (!ASSET_OS.includes(os)) throw new Error(`dsh-mobile-v1: cli asset os must be one of ${ASSET_OS.join(', ')}`)
  if (!ASSET_ARCH.includes(arch)) throw new Error(`dsh-mobile-v1: cli asset arch must be one of ${ASSET_ARCH.join(', ')}`)
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) {
    throw new Error('dsh-mobile-v1: cli asset sha256 must be a 64-char hex digest')
  }
  if (typeof executable !== 'boolean') throw new Error('dsh-mobile-v1: cli asset executable must be boolean')
  if (typeof readonly !== 'boolean') throw new Error('dsh-mobile-v1: cli asset readonly must be boolean')
  return { name, version, os, arch, sha256: sha256.toLowerCase(), executable, readonly }
}

/**
 * Validate the manifest envelope.
 * @param {unknown} manifest - parsed `cli-assets.json`.
 * @returns {{ schema: number, version: string, assets: Array<object> }} validated manifest.
 */
export function validateCliAssets(manifest) {
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new TypeError('dsh-mobile-v1: cli-assets manifest must be an object')
  }
  if (manifest.schema !== 1) throw new Error('dsh-mobile-v1: cli-assets schema must be 1')
  if (typeof manifest.version !== 'string' || manifest.version === '') {
    throw new Error('dsh-mobile-v1: cli-assets version must be a non-empty string')
  }
  if (!Array.isArray(manifest.assets) || manifest.assets.length === 0) {
    throw new Error('dsh-mobile-v1: cli-assets assets must be a non-empty array')
  }
  const seen = new Set()
  const assets = manifest.assets.map((asset) => {
    const normalized = validateAsset(asset)
    const key = `${normalized.name}@${normalized.version}/${normalized.os}-${normalized.arch}`
    if (seen.has(key)) throw new Error(`dsh-mobile-v1: duplicate cli asset ${key}`)
    seen.add(key)
    return normalized
  })
  return { schema: 1, version: manifest.version, assets }
}

/**
 * Compute the stable hash of the byte-for-byte manifest file.
 * @param {string|Uint8Array} manifestBytes - raw manifest bytes.
 * @returns {string} full sha256 hex digest.
 */
export function computeCliAssetsHash(manifestBytes) {
  return createHash('sha256').update(manifestBytes).digest('hex')
}

/**
 * Verify downloaded bytes against a manifest row without executing them.
 * @param {Uint8Array} bytes - downloaded asset bytes.
 * @param {string} expectedSha256 - digest from the manifest.
 * @returns {{ ok: true } | { ok: false, code: 'CHECKSUM_MISMATCH' }} verification outcome.
 */
export function verifyAssetDigest(bytes, expectedSha256) {
  if (typeof expectedSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(expectedSha256)) {
    throw new Error('dsh-mobile-v1: expected sha256 must be 64-char hex')
  }
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== expectedSha256.toLowerCase()) return { ok: false, code: 'CHECKSUM_MISMATCH' }
  return { ok: true }
}

/**
 * Select the single asset row matching a platform/arch.
 * @param {Array<object>} assets - validated manifest rows.
 * @param {string} platform - Node process.platform.
 * @param {string} arch - Node process.arch.
 * @param {string} [name] - optional binary name filter.
 * @returns {{ ok: true, asset: object } | { ok: false, code: 'ASSET_MISSING' | 'PLATFORM_MISMATCH' }} selection.
 */
export function selectAsset(assets, platform, arch, name) {
  if (!Array.isArray(assets)) throw new TypeError('dsh-mobile-v1: assets must be an array')
  const named = assets.filter((asset) => name === undefined || asset.name === name)
  if (named.length === 0) return { ok: false, code: 'ASSET_MISSING' }
  const matches = named.filter((asset) => asset.os === platform && asset.arch === arch).map(validateAsset)
  if (matches.length === 0) return { ok: false, code: 'PLATFORM_MISMATCH' }
  if (matches.length > 1) {
    throw new Error(`dsh-mobile-v1: multiple cli assets for ${platform}/${arch}`)
  }
  return { ok: true, asset: matches[0] }
}

/**
 * Confirm a bootstrap failure reason is in the closed enum.
 * @param {unknown} code - failure code.
 * @returns {string} validated code.
 */
export function validateBootstrapFailure(code) {
  if (!BOOTSTRAP_FAILURES.includes(code)) {
    throw new Error(`dsh-mobile-v1: bootstrapFailure must be one of ${BOOTSTRAP_FAILURES.join(', ')}`)
  }
  return code
}
