/**
 * Read-only diagnostics and capability metadata for the mobile BFF.
 *
 * All values here are diagnostic projections only. They never participate in
 * capability-bit derivation, `ConnectionLine` derivation, or CONTRACT bumps.
 * @module dsh-mobile-v1/diagnostics
 */
import { diagnosticDigest } from './redaction.js'

/** The 13 closed `surfaceStates` keys. */
export const SURFACE_STATE_KEYS = Object.freeze([
  'commands',
  'fileReferences',
  'askUser',
  'permissionPresets',
  'workspaceAttach',
  'sessionTitle',
  'feedback',
  'goalsJobsTodosSkills',
  'runtimePanels',
  'settingsSubsurfaces',
  'nativeNotifications',
  'clipboardTheme',
  'privilegedSurfaces',
])

/** Closed state values shared by surface and privileged diagnostics. */
export const AVAILABILITY_STATES = Object.freeze(['available', 'locked', 'absent'])

/** Closed line channel values. */
export const LINE_CHANNELS = Object.freeze([
  'lan',
  'cloudflared',
  'tailnet',
  'zeronews',
  'iepose-map',
  'iepose-mesh',
])

/** Closed channel access-layer enum values. */
export const ACCESS_LAYERS = Object.freeze([
  'basic-auth',
  'ip-allowlist',
  'geo-fence',
  'access-password',
  'source-limit',
])

/** Closed diagnostic enums from the supplement §9.1. */
export const DIAGNOSTIC_ENUMS = Object.freeze({
  sandboxProviderState: Object.freeze(['absent', 'policy-only', 'poc']),
  answererState: Object.freeze(['stub', 'available']),
  edition: Object.freeze(['remote', 'local']),
  bootstrapState: Object.freeze(['absent', 'deploying', 'ready', 'failed']),
  bootstrapFailure: Object.freeze([
    'ASSET_MISSING',
    'CHECKSUM_MISMATCH',
    'PLATFORM_MISMATCH',
    'SUPERVISOR_FAILED',
    'PORT_CONFLICT',
  ]),
})

/**
 * Three-tier privileged method whitelist; keys are the official method anchors.
 * `settings.read` is the BFF read projection key pending official method freeze.
 */
export const PRIVILEGED_METHODS = Object.freeze({
  readonly: Object.freeze([
    'llm.listProviders',
    'llm.listConfigurableProviders',
    'llm.discoverModels',
    'agentPreset.read',
    'settings.read',
  ]),
  interactive: Object.freeze([
    'host.pickDirectory',
    'host.openPath',
    'agentPreset.copy',
    'agentPreset.openDocument',
    'agentPreset.remove',
  ]),
  protected: Object.freeze(['credentials.*', 'settings.*']),
})

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function assertClosedEnum(name, value, allowed) {
  if (!allowed.includes(value)) {
    throw new Error(`dsh-mobile-v1: ${name} must be one of ${allowed.join(', ')}`)
  }
  return value
}

/**
 * Build a default surface-state map (all absent).
 * @returns {Record<string, 'absent'>} 13-key read-only map.
 */
export function defaultSurfaceStates() {
  return Object.fromEntries(SURFACE_STATE_KEYS.map((key) => [key, 'absent']))
}

/**
 * Build a default privileged-state map (all absent, three tiers).
 * @returns {{readonly: Record<string, string>, interactive: Record<string, string>, protected: Record<string, string>}} read-only tier maps.
 */
export function defaultPrivilegedStates() {
  return Object.fromEntries(Object.entries(PRIVILEGED_METHODS).map(([tier, methods]) => [
    tier,
    Object.fromEntries(methods.map((method) => [method, 'absent'])),
  ]))
}

/**
 * Validate and copy a surface-state map.
 * @param {Record<string, unknown>} [input] - optional overrides.
 * @returns {Record<string, string>} complete 13-key map.
 */
export function normalizeSurfaceStates(input = {}) {
  if (!isPlainObject(input)) throw new Error('dsh-mobile-v1: surfaceStates must be an object')
  const output = defaultSurfaceStates()
  for (const [key, value] of Object.entries(input)) {
    if (!SURFACE_STATE_KEYS.includes(key)) {
      throw new Error(`dsh-mobile-v1: unknown surfaceStates key ${key}`)
    }
    output[key] = assertClosedEnum(`surfaceStates.${key}`, value, AVAILABILITY_STATES)
  }
  return output
}

/**
 * Validate and copy a privileged-state map.
 * @param {Record<string, Record<string, unknown>>} [input] - optional tier overrides.
 * @returns {{readonly: Record<string, string>, interactive: Record<string, string>, protected: Record<string, string>}} complete map.
 */
export function normalizePrivilegedStates(input = {}) {
  if (!isPlainObject(input)) throw new Error('dsh-mobile-v1: privilegedStates must be an object')
  const output = defaultPrivilegedStates()
  for (const [tier, map] of Object.entries(input)) {
    if (!(tier in output)) throw new Error(`dsh-mobile-v1: unknown privilegedStates tier ${tier}`)
    if (!isPlainObject(map)) throw new Error(`dsh-mobile-v1: privilegedStates.${tier} must be an object`)
    for (const [method, value] of Object.entries(map)) {
      if (!(method in output[tier])) {
        throw new Error(`dsh-mobile-v1: unknown privilegedStates.${tier} method ${method}`)
      }
      output[tier][method] = assertClosedEnum(`privilegedStates.${tier}.${method}`, value, AVAILABILITY_STATES)
    }
  }
  return output
}

/**
 * Build the read-only diagnostic fields added to the unified v1 capabilities payload.
 * @param {object} [state] - optional runtime state overrides.
 * @param {number} [state.linesRevision] - monotonic line revision counter.
 * @param {string} [state.sandboxProviderState] - closed enum.
 * @param {string} [state.answererState] - closed enum.
 * @param {string} [state.edition] - remote or local.
 * @param {string} [state.bootstrapState] - closed enum.
 * @param {string} [state.bootstrapFailure] - closed enum (omitted when empty).
 * @param {string} [state.cliAssetsHash] - short digest identifier (omitted when empty).
 * @param {Record<string, string>} [state.surfaceStates] - partial overrides.
 * @param {Record<string, Record<string, string>>} [state.privilegedStates] - partial overrides.
 * @returns {object} capability diagnostic fields.
 */
export function buildCapabilitiesDiagnostics(state = {}) {
  if (!isPlainObject(state)) throw new Error('dsh-mobile-v1: diagnostics state must be an object')
  const linesRevision = state.linesRevision === undefined ? 0 : state.linesRevision
  if (!Number.isSafeInteger(linesRevision) || linesRevision < 0) {
    throw new Error('dsh-mobile-v1: linesRevision must be a non-negative safe integer')
  }
  const fields = {
    linesRevision,
    surfaceStates: normalizeSurfaceStates(state.surfaceStates),
    privilegedStates: normalizePrivilegedStates(state.privilegedStates),
    sandboxProviderState: assertClosedEnum(
      'sandboxProviderState',
      state.sandboxProviderState === undefined ? 'absent' : state.sandboxProviderState,
      DIAGNOSTIC_ENUMS.sandboxProviderState,
    ),
    answererState: assertClosedEnum(
      'answererState',
      state.answererState === undefined ? 'stub' : state.answererState,
      DIAGNOSTIC_ENUMS.answererState,
    ),
    edition: assertClosedEnum(
      'edition',
      state.edition === undefined ? 'remote' : state.edition,
      DIAGNOSTIC_ENUMS.edition,
    ),
    bootstrapState: assertClosedEnum(
      'bootstrapState',
      state.bootstrapState === undefined ? 'absent' : state.bootstrapState,
      DIAGNOSTIC_ENUMS.bootstrapState,
    ),
  }
  if (state.bootstrapFailure !== undefined && state.bootstrapFailure !== null && state.bootstrapFailure !== '') {
    fields.bootstrapFailure = assertClosedEnum('bootstrapFailure', state.bootstrapFailure, DIAGNOSTIC_ENUMS.bootstrapFailure)
  }
  if (typeof state.cliAssetsHash === 'string' && state.cliAssetsHash !== '') {
    fields.cliAssetsHash = state.cliAssetsHash.slice(0, 32)
  }
  return fields
}

/** Maximum serialized bytes of a structured diagnostic package. */
export const DIAGNOSTIC_PACKAGE_MAX_BYTES = 64 * 1024

/**
 * Build the bounded structured diagnostic package shared by `doctor`, the
 * stability panel, and exports (supplement §4.10.5, X53/X59/A30).
 *
 * Only read-only diagnostic bits, failure class, short asset hash, line
 * summary and the audit *count* are retained. Audit entries/free text,
 * binaries, manifests, tickets, identity/device files and credentials never
 * enter the package.
 * @param {object} [input] - raw host diagnostic facts.
 * @returns {{ schema: 1, generatedAt: number, bootstrapState?: string, bootstrapFailure?: string, cliAssetsHash?: string, lines: Array<{ channel: string, name: string }>, auditCount?: number }} package.
 */
export function buildDiagnosticPackage(input = {}) {
  if (!isPlainObject(input)) throw new Error('dsh-mobile-v1: diagnostic package input must be an object')
  const generatedAt = Number.isSafeInteger(input.generatedAt) ? input.generatedAt : Date.now()
  const output = {
    schema: 1,
    generatedAt,
    ...diagnosticDigest(input),
  }
  if (Buffer.byteLength(JSON.stringify(output), 'utf8') > DIAGNOSTIC_PACKAGE_MAX_BYTES) {
    throw new Error('dsh-mobile-v1: diagnostic package exceeds size limit')
  }
  return output
}

/**
 * Normalize one host line's read-only metadata; defaults preserve legacy rows.
 * @param {object} line - raw line row.
 * @returns {object} normalized line row.
 */
export function normalizeLineMetadata(line) {
  if (!isPlainObject(line)) throw new Error('dsh-mobile-v1: line must be an object')
  const channel = line.channel === undefined ? 'lan' : assertClosedEnum('lines[].channel', line.channel, LINE_CHANNELS)
  const layers = line.accessLayer === undefined ? [] : line.accessLayer
  if (!Array.isArray(layers) || layers.some((item) => !ACCESS_LAYERS.includes(item))) {
    throw new Error(`dsh-mobile-v1: lines[].accessLayer must contain only ${ACCESS_LAYERS.join(', ')}`)
  }
  const row = { ...line, channel, accessLayer: [...layers] }
  if (isPlainObject(line.quota)) row.quota = { ...line.quota }
  return row
}

/**
 * Validate a manifest closure hash (hex digest) without exposing it in diagnostics.
 * @param {unknown} value - hash value.
 * @returns {string} unchanged validated hash.
 */
export function validateClosureHash(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{16,128}$/i.test(value)) {
    throw new Error('dsh-mobile-v1: runtimeClosureHash must be a hex digest (16..128 chars)')
  }
  return value
}
