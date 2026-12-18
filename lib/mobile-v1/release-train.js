/**
 * Release-train consistency and rollback primitives (M6-01/02/03).
 *
 * `releaseId` is immutable once defined; closure changes require a new
 * releaseId; triple comparison checks manifest <-> capabilities <-> engine
 * closure; skew keeps deprecated fields for at least two releaseIds; rollback
 * triggers never mint a new releaseId or CONTRACT.
 * @module dsh-mobile-v1/release-train
 */
import { createHash } from 'node:crypto'

import { compareManifestToCapabilities, validateEngineAssets, validateManifest } from './release-manifest.js'

function canonicalizeEngineAssets(value) {
  const checked = validateEngineAssets(value)
  return {
    engineAar: checked.engineAar,
    rootfsBundle: checked.rootfsBundle,
    companions: [...checked.companions].sort(),
    abis: [...checked.abis].sort(),
  }
}

/** Fields that must stay stable for one releaseId. */
export const IMMUTABLE_RELEASE_FIELDS = Object.freeze([
  'appVersion',
  'contract',
  'minApp',
  'features',
  'peerRange',
  'cookieMaxAgeDays',
  'runtimeClosureHash',
  'cliAssetsHash',
  'components',
])

/** Default automatic rollback thresholds. */
export const ROLLBACK_DEFAULTS = Object.freeze({
  generation404: 3,
  unauthorizedRateMultiplier: 2,
  cliChecksumFailRate: 0.05,
})

function canonicalize(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * Compute a deterministic releaseId from immutable manifest fields.
 * @param {object} manifest - manifest fields.
 * @returns {string} `rel-<16 hex>` identifier.
 */
export function computeReleaseId(manifest) {
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new TypeError('dsh-mobile-v1: manifest must be an object')
  }
  const core = {}
  for (const field of IMMUTABLE_RELEASE_FIELDS) {
    if (manifest[field] !== undefined) core[field] = manifest[field]
  }
  const digest = createHash('sha256').update(canonicalize(core)).digest('hex').slice(0, 16)
  return `rel-${digest}`
}

/**
 * Reject attempts to mutate immutable fields under an existing releaseId.
 * @param {object} previous - prior manifest/record.
 * @param {object} next - candidate manifest/record.
 * @returns {{ ok: boolean, mismatches: string[] }} immutability decision.
 */
export function checkReleaseImmutability(previous, next) {
  if (previous?.releaseId !== next?.releaseId) return { ok: true, mismatches: [] }
  const mismatches = []
  for (const field of IMMUTABLE_RELEASE_FIELDS) {
    if (canonicalize(previous[field]) !== canonicalize(next[field])) mismatches.push(field)
  }
  return { ok: mismatches.length === 0, mismatches }
}

/**
 * Triple comparison: manifest, live capabilities and engine closure.
 * @param {{ manifest: object, capabilities: object, engine?: { runtimeClosureHash?: string, cliAssetsHash?: string, pluginSetHash?: string } }} input - comparison inputs.
 * @returns {{ ok: boolean, mismatches: string[] }} result without secret values.
 */
export function verifyTriple(input) {
  const manifest = validateManifest(input.manifest)
  const base = compareManifestToCapabilities({
    manifest,
    capabilities: input.capabilities,
    ...(input.engine?.cliAssetsHash === undefined ? {} : { cliAssetsHash: input.engine.cliAssetsHash }),
    ...(input.engine?.runtimeClosureHash === undefined ? {} : { runtimeClosureHash: input.engine.runtimeClosureHash }),
  })
  const mismatches = [...base.mismatches]
  if (Array.isArray(input.capabilities?.features)) {
    const manifestSet = new Set(manifest.features)
    const capabilitySet = new Set(input.capabilities.features)
    if (manifestSet.size !== capabilitySet.size || [...manifestSet].some((item) => !capabilitySet.has(item))) {
      mismatches.push('features')
    }
  }
  if (input.engine?.pluginSetHash !== undefined) {
    if (typeof input.engine.pluginSetHash !== 'string' || input.engine.pluginSetHash === '' || manifest.pluginSetHash !== input.engine.pluginSetHash) {
      mismatches.push('pluginSetHash')
    }
  }
  if (input.engine?.engineAssets !== undefined) {
    const manifestAssets = manifest.engineAssets
    let matches = false
    if (manifestAssets) {
      try {
        matches = JSON.stringify(canonicalizeEngineAssets(manifestAssets))
          === JSON.stringify(canonicalizeEngineAssets(input.engine.engineAssets))
      } catch {
        matches = false
      }
    }
    if (!matches) mismatches.push('engineAssets')
  }
  return { ok: mismatches.length === 0, mismatches: [...new Set(mismatches)] }
}

/**
 * Validate a deprecated field's retention across releaseIds.
 * @param {{ releaseIds: string[], deprecatedIn: string, removedIn?: string }} input - release history (oldest first).
 * @returns {{ ok: boolean, reason?: string }} lifecycle check.
 */
export function checkDeprecatedFieldLifecycle(input) {
  const releases = input.releaseIds
  if (!Array.isArray(releases) || releases.length === 0) return { ok: false, reason: 'no-releases' }
  const depIndex = releases.indexOf(input.deprecatedIn)
  if (depIndex === -1) return { ok: false, reason: 'unknown-deprecation-release' }
  if (input.removedIn === undefined) return { ok: true }
  const remIndex = releases.indexOf(input.removedIn)
  if (remIndex === -1) return { ok: false, reason: 'unknown-removal-release' }
  if (remIndex - depIndex < 2) return { ok: false, reason: 'retention-below-two-release-ids' }
  return { ok: true }
}

/**
 * Create a rollback evaluator from failure signals.
 * @param {{ baselineUnauthorizedRate?: number, thresholds?: Partial<typeof ROLLBACK_DEFAULTS> }} [options] - thresholds.
 * @returns {{ evaluate: (signals: { generation404?: number, unauthorizedRate?: number, cliChecksumFailRate?: number }) => { rollback: boolean, reasons: string[], newReleaseId: false, contractChange: false } }} monitor.
 */
export function createRollbackMonitor(options = {}) {
  const baselineUnauthorizedRate = options.baselineUnauthorizedRate ?? 0
  const thresholds = { ...ROLLBACK_DEFAULTS, ...(options.thresholds ?? {}) }
  return {
    evaluate(signals = {}) {
      const reasons = []
      if ((signals.generation404 ?? 0) >= thresholds.generation404) reasons.push('generation-404-threshold')
      const limit = baselineUnauthorizedRate * thresholds.unauthorizedRateMultiplier
      if ((signals.unauthorizedRate ?? 0) > limit) reasons.push('unauthorized-rate-above-baseline')
      if ((signals.cliChecksumFailRate ?? 0) > thresholds.cliChecksumFailRate) reasons.push('cli-checksum-fail-rate')
      return {
        rollback: reasons.length > 0,
        reasons,
        newReleaseId: false,
        contractChange: false,
      }
    },
  }
}

/**
 * Parse a semver version (`v` prefix optional) into numeric and prerelease
 * parts. Returns null when the version is not valid semver.
 * @param {string} input - version text.
 * @returns {{ major: number, minor: number, patch: number, prerelease: Array<string|number>, raw: string } | null} parsed version.
 */
export function parseSemver(input) {
  if (typeof input !== 'string') return null
  const raw = input.trim()
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(raw)
  if (!match) return null
  const prerelease = match[4] === undefined ? [] : match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part))
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease, raw }
}

function compareIdentifiers(a, b) {
  const aNum = typeof a === 'number'
  const bNum = typeof b === 'number'
  if (aNum && bNum) return Math.sign(a - b)
  if (aNum !== bNum) return aNum ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

/** Compare two parsed semver versions: negative, zero or positive. */
export function compareSemver(a, b) {
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return Math.sign(a[key] - b[key])
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  const length = Math.max(a.prerelease.length, b.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    if (index >= a.prerelease.length) return -1
    if (index >= b.prerelease.length) return 1
    const result = compareIdentifiers(a.prerelease[index], b.prerelease[index])
    if (result !== 0) return result
  }
  return 0
}

function parseComparator(token) {
  const match = /^(\^|~|>=|<=|>|<|=)?\s*(.+)$/.exec(token)
  if (!match) return null
  const op = match[1] ?? '='
  const version = parseSemver(match[2])
  if (version === null) return null
  return { op, version }
}

function upperBoundFor(op, v) {
  if (op === '^') {
    if (v.major > 0) return { major: v.major + 1, minor: 0, patch: 0, prerelease: [] }
    if (v.minor > 0) return { major: 0, minor: v.minor + 1, patch: 0, prerelease: [] }
    return { major: 0, minor: 0, patch: v.patch + 1, prerelease: [] }
  }
  if (op === '~') return { major: v.major, minor: v.minor + 1, patch: 0, prerelease: [] }
  return null
}

function comparatorSatisfied(version, comparator) {
  const { op, version: bound } = comparator
  const cmp = compareSemver(version, bound)
  if (op === '=') return cmp === 0
  if (op === '>') return cmp > 0
  if (op === '>=') return cmp >= 0
  if (op === '<') return cmp < 0
  if (op === '<=') return cmp <= 0
  const upper = upperBoundFor(op, bound)
  return cmp >= 0 && compareSemver(version, upper) < 0
}

/**
 * Evaluate a semver range (`||` alternatives, whitespace comparator sets,
 * `^`/`~`/comparison/equality comparators). Prerelease versions match only
 * when one comparator in the same alternative carries a prerelease on the same
 * major.minor.patch tuple, or the version is explicitly exact-matched.
 */
export function satisfiesSemverRange(versionInput, rangeInput) {
  const version = typeof versionInput === 'string' ? parseSemver(versionInput) : versionInput
  if (version === null || typeof rangeInput !== 'string' || rangeInput.trim() === '') return false
  const alternatives = rangeInput.split('||').map((part) => part.trim()).filter(Boolean)
  if (alternatives.length === 0) return false
  for (const alternative of alternatives) {
    const tokens = alternative.split(/\s+/).filter(Boolean)
    const comparators = []
    let valid = true
    for (const token of tokens) {
      const comparator = parseComparator(token)
      if (comparator === null) {
        valid = false
        break
      }
      comparators.push(comparator)
    }
    if (!valid || comparators.length === 0) continue
    if (!comparators.every((comparator) => comparatorSatisfied(version, comparator))) continue
    if (version.prerelease.length > 0) {
      const allowed = comparators.some((comparator) => comparator.version.prerelease.length > 0 &&
        comparator.version.major === version.major &&
        comparator.version.minor === version.minor &&
        comparator.version.patch === version.patch)
      if (!allowed) continue
    }
    return true
  }
  return false
}

/**
 * Classify peers inside/outside skew windows using real semver range
 * evaluation. Out-of-window only warns; it never disconnects, clears
 * credentials or opens a new release train.
 * @param {{ hostPeerRange: string, appPeerVersion: string, exactPeers?: string[] }} input - peer facts.
 * @returns {{ compatible: boolean, warn: boolean, disconnect: false, clearCredentials: false, reason?: string }} skew decision.
 */
export function evaluatePeerSkew(input) {
  const exact = Array.isArray(input.exactPeers) ? input.exactPeers : []
  if (exact.includes(input.appPeerVersion)) {
    return { compatible: true, warn: false, disconnect: false, clearCredentials: false }
  }
  if (parseSemver(input.appPeerVersion) === null) {
    return { compatible: false, warn: true, disconnect: false, clearCredentials: false, reason: 'invalid-peer-version' }
  }
  if (typeof input.hostPeerRange !== 'string' || input.hostPeerRange.trim() === '') {
    return { compatible: false, warn: true, disconnect: false, clearCredentials: false, reason: 'peer-range-missing' }
  }
  if (satisfiesSemverRange(input.appPeerVersion, input.hostPeerRange)) {
    return { compatible: true, warn: false, disconnect: false, clearCredentials: false }
  }
  const validRange = input.hostPeerRange.split('||').every((part) => {
    const tokens = part.trim().split(/\s+/).filter(Boolean)
    return tokens.length > 0 && tokens.every((token) => parseComparator(token) !== null)
  })
  return {
    compatible: false,
    warn: true,
    disconnect: false,
    clearCredentials: false,
    reason: validRange ? 'peer-outside-skew-window-warn-only' : 'invalid-peer-range',
  }
}
