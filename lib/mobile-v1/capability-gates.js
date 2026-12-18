/**
 * v1 capability negotiation gate (supplement §9.1, M1-04; unified v1 decision).
 *
 * `/api/mobile/v1/*` is now the only mobile API family. Capability negotiation
 * exposes one v1 output and a disabled capability rejects its endpoint
 * server-side even if a deep link targets it. Capability names remain frozen
 * from the existing v1 contract; no parallel v2 family or v2 feature list is
 * derived or invented.
 * @module dsh-mobile-v1/capability-gates
 */

/** Supported endpoint families (unified v1 only). */
export const CAPABILITY_FAMILIES = Object.freeze(['v1'])

/**
 * Create a v1 capability negotiator.
 * @param {{ capabilities?: string[], v1Capabilities?: string[] }} [initial] - enabled capability list.
 * @returns {{
 *   allows: (family: string, capability: string) => boolean,
 *   gate: (family: string, capability: string) => { ok: true } | { ok: false, status: 403, code: 'SCOPE_DENIED' },
 *   replace: (family: string, values: string[]) => void,
 *   degrade: (family: string) => void,
 *   snapshot: () => { v1Capabilities: string[] },
 * }} negotiator.
 */
export function createCapabilityNegotiation(initial = {}) {
  const state = { v1: normalizeList(initial.v1Capabilities ?? initial.capabilities ?? []) }
  function normalizeList(values) {
    if (!Array.isArray(values) || values.some((item) => typeof item !== 'string' || item === '')) {
      throw new Error('dsh-mobile-v1: capability list must contain non-empty strings')
    }
    return [...new Set(values)]
  }
  function familyKey(family) {
    if (!CAPABILITY_FAMILIES.includes(family)) throw new Error(`dsh-mobile-v1: unknown capability family ${String(family)}`)
    return family
  }
  function allows(family, capability) {
    const key = familyKey(family)
    return typeof capability === 'string' && state[key].includes(capability)
  }
  return {
    allows,
    gate(family, capability) {
      return allows(family, capability)
        ? { ok: true }
        : { ok: false, status: 403, code: 'SCOPE_DENIED' }
    },
    replace(family, values) {
      state[familyKey(family)] = normalizeList(values)
    },
    degrade(family) {
      state[familyKey(family)] = []
    },
    snapshot() {
      return { v1Capabilities: [...state.v1] }
    },
  }
}

const SESSION_ACTION_FEATURES = Object.freeze({
  messages: 'sessions',
  stream: 'stream',
  prompt: 'prompt',
  cancel: 'cancel',
  stop: 'cancel',
  rename: 'rename',
  pin: 'sessionLifecycle',
  archive: 'sessionLifecycle',
  models: 'models',
  model: 'models',
  upload: 'attachments',
  'attach-workspace': 'attachments',
  attachment: 'attachments',
  stats: 'stats',
})

function normalizedPath(path) {
  if (typeof path !== 'string' || path === '') return ''
  const query = path.indexOf('?')
  return query === -1 ? path : path.slice(0, query)
}

function requestMethod(method) {
  return typeof method === 'string' && method !== '' ? method.toUpperCase() : 'GET'
}

/**
 * Return the frozen v1 feature names required by one endpoint. Unknown
 * paths and public lifecycle endpoints return an empty list so routing can
 * still answer 404/405/200 as before.
 * @param {{ basePath?: string, path: string, method?: string }} input - request coordinates.
 * @returns {string[]} required legacy feature names.
 */
export function legacyV1RequiredFeatures(input = {}) {
  const basePath = typeof input.basePath === 'string' && input.basePath !== '/'
    ? input.basePath.replace(/\/$/, '')
    : '/api/mobile/v1'
  const pathname = normalizedPath(input.path)
  if (pathname === '' || !pathname.startsWith(`${basePath}/`)) return []
  const suffix = pathname.slice(basePath.length)
  const method = requestMethod(input.method)

  if (suffix === '/connection') return ['connectionSummary']
  if (suffix === '/connection/rehandshake') return ['rehandshake']
  if (suffix === '/stream') return ['stream']
  if (/^\/sessions\/?$/.test(suffix)) return [method === 'POST' ? 'create' : 'sessions']
  if (suffix === '/sessions/search') return ['search']
  if (/^\/sessions\/[^/]+\/plugin-content(?:\/.*)?$/.test(suffix)) return ['pluginContent']
  if (/^\/sessions\/[^/]+\/terminals(?:\/.*)?$/.test(suffix)) return ['terminal']
  const action = /^\/sessions\/[^/]+(?:\/([^/]+))?$/.exec(suffix)
  if (action) {
    if (action[1] === undefined) return ['sessions']
    const feature = SESSION_ACTION_FEATURES[action[1]]
    return feature === undefined ? [] : [feature]
  }

  if (/^\/files(?:\/|$)/.test(suffix)) return ['files']
  if (/^\/workspaces\/?$/.test(suffix)) return ['workspaces']
  if (/^\/workspaces\/[^/]+\/(?:tree|preview)$/.test(suffix)) return ['files']
  if (/^\/workspaces\/[^/]+\/(?:files|file)$/.test(suffix)) return ['files']
  if (/^\/workspaces\/[^/]+\/attach$/.test(suffix)) return ['workspaces']
  if (/^\/workspaces\/[^/]+\/git(?:\/(?:diff|log))?$/.test(suffix)) return ['git']
  if (/^\/plugins(?:\/|$)/.test(suffix)) return ['plugins']
  if (/^\/approvals(?:\/|$)/.test(suffix)) return ['approvals']
  if (/^\/questions(?:\/|$)/.test(suffix)) return ['questions']
  if (/^\/commands(?:\/|$)/.test(suffix)) return ['tools']
  if (/^\/skills(?:\/|$)/.test(suffix)) return ['tools']
  if (/^\/session\/goal(?:\/|$)/.test(suffix)) return ['tools']
  if (/^\/lsp\/query(?:\/|$)/.test(suffix)) return ['tools']
  if (/^\/cordis\/inspect(?:\/|$)/.test(suffix)) return ['tools']
  if (/^\/schedule(?:\/|$)/.test(suffix)) return ['tools']
  if (/^\/feedback(?:\/|$)/.test(suffix)) return ['tools']
  if (/^\/permission-presets(?:\/|$)/.test(suffix)) return ['tools']
  if (/^\/(?:file-references|session-references)(?:\/|$)/.test(suffix)) return ['prompt']
  if (/^\/privileged\/(?:presets\/read|presets\/copy|presets\/open-document|presets\/remove)$/.test(suffix)) return ['agentPresets']
  if (/^\/privileged\/(?:providers(?:\/configurable)?|models\/discover)$/.test(suffix)) return ['models']
  return []
}

/**
 * Build the v1 route admission gate backed by the configured capability list.
 * Disabled endpoints are rejected server-side with the v1 contract's
 * `409 capability-disabled`, before auth or handler mutation runs.
 * @param {string[]} features - enabled v1 features.
 * @param {{ basePath?: string }} [options] - route base path.
 * @returns {{
 *   enabled: string[],
 *   requiredFor: (input: { path: string, method?: string }) => string[],
 *   check: (input: { path: string, method?: string }) => { ok: true, required: string[] } | { ok: false, status: 409, code: 'capability-disabled', message: string, missing: string[], retryable: false },
 * }} endpoint gate.
 */
export function createFeatureEndpointGate(features, options = {}) {
  const enabled = new Set(Array.isArray(features) ? features.filter((item) => typeof item === 'string') : [])
  const basePath = options.basePath
  function requiredFor(input = {}) {
    return legacyV1RequiredFeatures({ ...input, basePath: input.basePath ?? basePath })
  }
  return {
    enabled: [...enabled],
    requiredFor,
    check(input = {}) {
      const required = requiredFor(input)
      const missing = required.filter((feature) => !enabled.has(feature))
      if (missing.length > 0) {
        return {
          ok: false,
          status: 409,
          code: 'capability-disabled',
          message: '当前宿主未启用对应能力',
          missing,
          retryable: false,
        }
      }
      return { ok: true, required }
    },
  }
}
