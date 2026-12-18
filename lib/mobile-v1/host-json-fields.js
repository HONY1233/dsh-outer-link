/**
 * Host JSON optional-field contract (M6-05, supplement §10.4).
 *
 * Missing optional fields stay missing and degrade conservatively; they are
 * never silently defaulted to `true` or to a more capable enum. Known fields
 * are closed-enum/type checked so gate evidence cannot be forged by typos.
 * @module dsh-mobile-v1/host-json-fields
 */
import {
  ACCESS_LAYERS,
  AVAILABILITY_STATES,
  DIAGNOSTIC_ENUMS,
  LINE_CHANNELS,
  PRIVILEGED_METHODS,
  SURFACE_STATE_KEYS,
} from './diagnostics.js'

const BOOLEAN_FIELDS = [
  'chunkSha256Ok',
  'credentialRenewed',
  'auditRetained',
  'executionIntact',
  'cacheConverged',
  'vectorMatch',
]

const STRING_FIELDS = [
  'pendingOwner',
  'instanceId',
  'officialMethod',
  'panelProvider',
  'onboardingState',
  'cliCommand',
]

const NUMBER_FIELDS = ['expiredApprovals']

/** Closed field set with validators; values are validated, never defaulted. */
export const HOST_JSON_OPTIONAL_FIELDS = Object.freeze({
  ...Object.fromEntries(BOOLEAN_FIELDS.map((name) => [name, Object.freeze({ type: 'boolean' })])),
  ...Object.fromEntries(NUMBER_FIELDS.map((name) => [name, Object.freeze({ type: 'number', integer: true, minimum: 0 })])),
  ...Object.fromEntries(STRING_FIELDS.map((name) => [name, Object.freeze({ type: 'string', minLength: 1 })])),
  interactions: Object.freeze({ type: 'enum', values: Object.freeze(['answer', 'none']) }),
  edition: Object.freeze({ type: 'enum', values: DIAGNOSTIC_ENUMS.edition }),
  sandboxProviderState: Object.freeze({ type: 'enum', values: DIAGNOSTIC_ENUMS.sandboxProviderState }),
  answererState: Object.freeze({ type: 'enum', values: DIAGNOSTIC_ENUMS.answererState }),
  bootstrapState: Object.freeze({ type: 'enum', values: DIAGNOSTIC_ENUMS.bootstrapState }),
  bootstrapFailure: Object.freeze({ type: 'enum', values: DIAGNOSTIC_ENUMS.bootstrapFailure }),
  lineChannel: Object.freeze({ type: 'enum', values: LINE_CHANNELS }),
  accessLayer: Object.freeze({ type: 'enum', values: ACCESS_LAYERS, allowEmptyArray: true }),
  panelState: Object.freeze({ type: 'string', minLength: 1 }),
  runtimeClosureHash: Object.freeze({ type: 'string', pattern: /^[A-Za-z0-9:_-]{16,128}$/ }),
  cliAssetsHash: Object.freeze({ type: 'string', pattern: /^[A-Za-z0-9:_-]{16,128}$/ }),
  lineQuota: Object.freeze({ type: 'object' }),
  deviceStore: Object.freeze({ type: 'object' }),
  bootMetrics: Object.freeze({ type: 'object' }),
  surfaceStates: Object.freeze({ type: 'surfaceStates' }),
  privilegedStates: Object.freeze({ type: 'privilegedStates' }),
})

/** All optional field names in a stable order (documentation/evidence use). */
export const HOST_JSON_OPTIONAL_FIELD_NAMES = Object.freeze(Object.keys(HOST_JSON_OPTIONAL_FIELDS))

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validateValue(name, spec, value) {
  if (spec.type === 'boolean') return typeof value === 'boolean' ? null : `${name} must be boolean`
  if (spec.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return `${name} must be a finite number`
    if (spec.integer && !Number.isInteger(value)) return `${name} must be an integer`
    if (spec.minimum !== undefined && value < spec.minimum) return `${name} must be >= ${spec.minimum}`
    return null
  }
  if (spec.type === 'enum') {
    if (spec.allowEmptyArray && Array.isArray(value)) {
      return value.every((item) => spec.values.includes(item))
        ? null
        : `${name} values must be one of ${spec.values.join(', ')}`
    }
    return spec.values.includes(value) ? null : `${name} must be one of ${spec.values.join(', ')}`
  }
  if (spec.type === 'string') {
    if (typeof value !== 'string') return `${name} must be a string`
    if (spec.minLength !== undefined && value.length < spec.minLength) return `${name} must not be empty`
    if (spec.pattern && !spec.pattern.test(value)) return `${name} has an invalid format`
    return null
  }
  if (spec.type === 'object') return plainObject(value) ? null : `${name} must be an object`
  if (spec.type === 'surfaceStates') {
    if (!plainObject(value)) return `${name} must be an object`
    for (const key of SURFACE_STATE_KEYS) {
      if (value[key] !== undefined && !AVAILABILITY_STATES.includes(value[key])) {
        return `${name}.${key} must be one of ${AVAILABILITY_STATES.join(', ')}`
      }
    }
    for (const key of Object.keys(value)) {
      if (!SURFACE_STATE_KEYS.includes(key)) return `${name} contains unknown key ${key}`
    }
    return null
  }
  if (spec.type === 'privilegedStates') {
    if (!plainObject(value)) return `${name} must be an object`
    for (const tier of Object.keys(PRIVILEGED_METHODS)) {
      if (value[tier] === undefined) continue
      if (!plainObject(value[tier])) return `${name}.${tier} must be an object`
      for (const [method, state] of Object.entries(value[tier])) {
        if (!PRIVILEGED_METHODS[tier].includes(method) && !/^credentials\.|^settings\./.test(method)) {
          return `${name}.${tier} contains unknown method ${method}`
        }
        if (!AVAILABILITY_STATES.includes(state)) {
          return `${name}.${tier}.${method} must be one of ${AVAILABILITY_STATES.join(', ')}`
        }
      }
    }
    for (const tier of Object.keys(value)) {
      if (!Object.hasOwn(PRIVILEGED_METHODS, tier)) return `${name} contains unknown tier ${tier}`
    }
    return null
  }
  return `${name} has an unsupported field spec`
}

/**
 * Validate present host JSON optional fields. Missing fields are allowed and
 * left absent (never synthesized). Unknown top-level keys are optional host
 * payloads and are ignored unless `strict` is requested.
 * @param {object} input - host JSON object.
 * @param {{ strict?: boolean }} [options] - strict rejects unknown keys.
 * @returns {{ ok: boolean, errors: string[] }} validation result.
 */
export function validateHostOptionalFields(input, options = {}) {
  if (!plainObject(input)) return { ok: false, errors: ['host JSON must be an object'] }
  const errors = []
  for (const [name, spec] of Object.entries(HOST_JSON_OPTIONAL_FIELDS)) {
    if (!Object.hasOwn(input, name)) continue
    const error = validateValue(name, spec, input[name])
    if (error) errors.push(error)
  }
  if (options.strict === true) {
    for (const key of Object.keys(input)) {
      if (!Object.hasOwn(HOST_JSON_OPTIONAL_FIELDS, key)) errors.push(`unknown host optional field ${key}`)
    }
  }
  return { ok: errors.length === 0, errors }
}

/** Throw when present host JSON optional fields violate the contract. */
export function assertHostOptionalFields(input, options = {}) {
  const result = validateHostOptionalFields(input, options)
  if (!result.ok) throw new Error(`dsh-mobile-v1: ${result.errors[0]}`)
  return input
}
