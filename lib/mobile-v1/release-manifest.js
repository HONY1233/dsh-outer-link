/**
 * Release manifest and runtime closure checks.
 *
 * `runtimeClosureHash` and `cliAssetsHash` are manifest fields; they gate
 * compatibility but are not added to `features[7]`.
 * @module dsh-mobile-v1/release-manifest
 */
import { validateClosureHash } from './diagnostics.js'

/** Default cookie lifetime (days) owned by the manifest. */
export const DEFAULT_COOKIE_MAX_AGE_DAYS = 30

/** Required manifest fields for unified v1 releases. */
export const MANIFEST_REQUIRED_FIELDS = Object.freeze([
  'schema',
  'releaseId',
  'appVersion',
  'contract',
  'minApp',
  'features',
  'peerRange',
  'cookieMaxAgeDays',
  'runtimeClosureHash',
  'cliAssetsHash',
])

/**
 * Validate a release manifest's identity and policy fields.
 * @param {unknown} value - candidate manifest.
 * @returns {object} normalized manifest copy.
 */
export function validateManifest(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('dsh-mobile-v1: release manifest must be an object')
  }
  for (const field of MANIFEST_REQUIRED_FIELDS) {
    if (!(field in value)) throw new Error(`dsh-mobile-v1: release manifest missing ${field}`)
  }
  if (value.schema !== 1) throw new Error('dsh-mobile-v1: release manifest schema must be 1')
  if (typeof value.releaseId !== 'string' || value.releaseId === '') {
    throw new Error('dsh-mobile-v1: release manifest releaseId must be a non-empty string')
  }
  if (typeof value.appVersion !== 'string' || value.appVersion === '') {
    throw new Error('dsh-mobile-v1: release manifest appVersion must be a non-empty string')
  }
  if (!Number.isSafeInteger(value.contract) || value.contract < 2) {
    throw new Error('dsh-mobile-v1: release manifest contract must be an integer >= 2')
  }
  if (!Number.isSafeInteger(value.minApp) || value.minApp < 0) {
    throw new Error('dsh-mobile-v1: release manifest minApp must be a non-negative integer')
  }
  if (!Array.isArray(value.features) || value.features.some((item) => typeof item !== 'string')) {
    throw new Error('dsh-mobile-v1: release manifest features must be a string array')
  }
  if (typeof value.peerRange !== 'string' || value.peerRange === '') {
    throw new Error('dsh-mobile-v1: release manifest peerRange must be a non-empty string')
  }
  if (!Number.isSafeInteger(value.cookieMaxAgeDays) || value.cookieMaxAgeDays <= 0) {
    throw new Error('dsh-mobile-v1: release manifest cookieMaxAgeDays must be a positive integer')
  }
  validateClosureHash(value.runtimeClosureHash)
  if (typeof value.cliAssetsHash !== 'string' || !/^[0-9a-f]{16,64}$/i.test(value.cliAssetsHash)) {
    throw new Error('dsh-mobile-v1: release manifest cliAssetsHash must be a hex digest')
  }
  if (value.edition !== undefined && value.edition !== 'remote' && value.edition !== 'local') {
    throw new Error('dsh-mobile-v1: release manifest edition must be remote or local')
  }
  if (value.engineAssets !== undefined) validateEngineAssets(value.engineAssets)
  return { ...value, features: [...value.features] }
}

const ENGINE_ABIS = new Set(['arm64-v8a', 'x86_64', 'armeabi-v7a'])

function checkAssetPath(name, path) {
  if (typeof path !== 'string' || path === '' || path.startsWith('/') || path.includes('..') || path.includes('\\')) {
    throw new Error(`dsh-mobile-v1: release manifest engineAssets.${name} must be a safe relative path`)
  }
  return path
}

/**
 * Validate the optional local-edition engine asset declaration.
 * The paths mirror `assets/local-engine/closure.json` and stay relative so
 * the manifest never reveals host filesystem layout.
 * @param {unknown} assets - candidate engineAssets object.
 * @returns {{ engineAar: string, rootfsBundle: string, companions: string[], abis: string[] }} normalized copy.
 */
export function validateEngineAssets(assets) {
  if (assets === null || typeof assets !== 'object' || Array.isArray(assets)) {
    throw new Error('dsh-mobile-v1: release manifest engineAssets must be an object')
  }
  const engineAar = checkAssetPath('engineAar', assets.engineAar)
  const rootfsBundle = checkAssetPath('rootfsBundle', assets.rootfsBundle)
  if (!Array.isArray(assets.companions) || assets.companions.length === 0) {
    throw new Error('dsh-mobile-v1: release manifest engineAssets.companions must be non-empty')
  }
  const companions = assets.companions.map((item, index) => checkAssetPath(`companions[${index}]`, item))
  if (!Array.isArray(assets.abis) || assets.abis.length === 0) {
    throw new Error('dsh-mobile-v1: release manifest engineAssets.abis must be non-empty')
  }
  const abis = assets.abis.map((abi) => {
    if (typeof abi !== 'string' || !ENGINE_ABIS.has(abi)) {
      throw new Error('dsh-mobile-v1: release manifest engineAssets.abis contains unsupported abi')
    }
    return abi
  })
  return { engineAar, rootfsBundle, companions: [...companions], abis: [...abis] }
}

/**
 * Create a manifest with the default 30-day cookie lifetime.
 * @param {Partial<object> & { releaseId: string, appVersion: string, features: string[], peerRange: string, runtimeClosureHash: string, cliAssetsHash: string }} fields - manifest fields.
 * @returns {object} validated manifest.
 */
export function createManifest(fields) {
  return validateManifest({
    schema: 1,
    contract: 2,
    minApp: 0,
    cookieMaxAgeDays: DEFAULT_COOKIE_MAX_AGE_DAYS,
    edition: 'remote',
    ...fields,
  })
}

/**
 * Compare a live capabilities payload against a manifest.
 * @param {{ manifest: object, capabilities: object, cliAssetsHash?: string, runtimeClosureHash?: string }} input - comparison inputs.
 * @returns {{ ok: boolean, mismatches: string[] }} comparison outcome; never includes secret material.
 */
export function compareManifestToCapabilities(input) {
  const manifest = validateManifest(input.manifest)
  const capabilities = input.capabilities
  if (capabilities === null || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
    throw new TypeError('dsh-mobile-v1: capabilities must be an object')
  }
  const mismatches = []
  if (capabilities.contract !== manifest.contract) mismatches.push('contract')
  if (!Array.isArray(capabilities.features)) mismatches.push('features')
  if (input.cliAssetsHash !== undefined && input.cliAssetsHash !== manifest.cliAssetsHash) {
    mismatches.push('cliAssetsHash')
  }
  if (input.runtimeClosureHash !== undefined) {
    validateClosureHash(input.runtimeClosureHash)
    if (input.runtimeClosureHash !== manifest.runtimeClosureHash) mismatches.push('runtimeClosureHash')
  }
  return { ok: mismatches.length === 0, mismatches }
}

/**
 * True when both peers belong to the same `(edition, instanceId)` namespace.
 * @param {{ edition: string, instanceId: string }} left - first peer identity.
 * @param {{ edition: string, instanceId: string }} right - second peer identity.
 * @returns {boolean} whether the pair addresses the same host.
 */
export function sameEditionInstance(left, right) {
  return left.edition === right.edition && left.instanceId === right.instanceId
}

/**
 * Normalize a manifest's cookie lifetime for the authorization cookie layer.
 * @param {object} manifest - validated manifest.
 * @returns {{ cookieMaxAgeDays: number }} lifetime configuration.
 */
export function cookiePolicy(manifest) {
  const checked = validateManifest(manifest)
  return { cookieMaxAgeDays: checked.cookieMaxAgeDays }
}
