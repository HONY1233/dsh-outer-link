/**
 * Configuration for the v1 mobile gateway inside the DSH plugin fork.
 *
 * The legacy plugin configuration lives in relay.json; the unified v1 gateway
 * has its own file at `<DSH_HOME>/mobile-v1.json` (0600, atomic writes). Keeping
 * the surfaces apart means enabling/disabling v1 never mutates legacy settings,
 * and a malformed v1 file only prevents the unified v1 gateway from starting.
 * @module dsh-mobile-v1/config
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { normalizeServiceType } from './discovery.js'
import { DEFAULT_V1_FEATURES, V1_FEATURE_SET } from './features.js'
import { normalizeTrustedHosts } from './trust-fence.js'

/** Contract date shipped by this build. */
const CONTRACT = '2026-12-12'
/** BFF version; independent of the DSH host version. */
const BFF_VERSION = '0.2.0'

/**
 * Resolve the Harness home the same way the rest of DSH does.
 * @returns {string} absolute home path.
 */
export function dshHome() {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh')
}

/**
 * Where the v1 config lives. `DSH_MOBILE_V1_CONFIG` overrides for debugging.
 * @param {NodeJS.ProcessEnv} [env] - environment source.
 * @returns {string} config file path.
 */
export function configPath(env = process.env) {
  const override = typeof env?.DSH_MOBILE_V1_CONFIG === 'string' ? env.DSH_MOBILE_V1_CONFIG.trim() : ''
  return override !== '' ? override : join(dshHome(), 'mobile-v1.json')
}

/**
 * Stable v1 instance identity file, written when mobile-v1.json does not pin
 * `instanceId`. Keeping it next to the v1 device store lets the pairing CLI
 * issue tickets for the same identity the running host advertises, without
 * reading or writing v1 state.
 * @returns {string} identity file path.
 */
export function identityPath() {
  return join(dshHome(), 'storages', 'dsh-mobile-v1', 'identity.json')
}

/**
 * Read the persisted v1 instance id. Missing file yields an empty string;
 * malformed content throws so callers do not silently drift to a new identity.
 * @returns {string} stored instance id, or ''.
 */
export function readIdentity() {
  const path = identityPath()
  if (!existsSync(path)) return ''
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`dsh-mobile-v1: cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.instanceId !== 'string') {
    throw new Error(`dsh-mobile-v1: malformed identity file at ${path}`)
  }
  return parsed.instanceId
}

/**
 * Persist the resolved instance id atomically with owner-only permissions.
 * @param {string} instanceId - already validated instance id.
 * @returns {void}
 */
export function persistIdentity(instanceId) {
  const path = identityPath()
  let current = ''
  try { current = readIdentity() } catch { current = '' }
  if (current === instanceId) return
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify({ version: 1, instanceId }, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, path)
}

/**
 * Defaults for every deployment-varying choice. Overridable from
 * `mobile-v1.json`; nothing here is a hidden constant.
 */
export const DEFAULT_CONFIG = Object.freeze({
  /** Off by default: installing the fork must not open listeners on its own. */
  enabled: false,
  /** Mount point, no trailing slash. */
  basePath: '/api/mobile/v1',
  /** Stable host identity shown to paired devices. Generated per process when unset. */
  instanceId: '',
  /** Display name for the host; omitted from capabilities when empty. */
  instanceName: '',
  /** Capabilities this build actually implements. */
  features: DEFAULT_V1_FEATURES,
  /** Exact `host:port` authorities accepted beside loopback/bind-literal hosts (§5.2). */
  trustedHosts: Object.freeze([]),
  /** Contract limits advertised to clients. */
  limits: Object.freeze({
    messagePage: 50,
    attachmentBytes: 26_214_400,
    eventBatch: 200,
  }),
  /** DNS-SD advertisement; loopback-only servers skip it automatically. */
  discovery: Object.freeze({
    enabled: true,
    serviceType: '_dsh-v2._tcp',
    /** Empty means "use the Host bind address". */
    address: '',
    ttl: 120,
  }),
  /** WebRTC signaling + DataChannel tunnel hosted in this process. */
  rtc: Object.freeze({
    enabled: true,
    /** RTCIceServer-shaped entries passed to the hello frame. */
    iceServers: [],
    relayOnly: false,
    /** Empty means "the local webServer port". */
    upstream: '',
  }),
  /**
   * Stable mobile entry: only the v1 API and /rtc/ws, Host rewritten to the
   * loopback origin. Off by default so installing the fork does not gain a
   * listener until the user explicitly enables it.
   */
  ingress: Object.freeze({
    enabled: false,
    host: '127.0.0.1',
    port: 51887,
  }),
  /**
   * Cloudflare terminates TLS and forwards to the mobile ingress. `quick`
   * prints a throwaway trycloudflare URL; `named` runs an existing tunnel and
   * publishes its configured hostname. Off by default: both modes publish the
   * host to the internet.
   */
  cloudflare: Object.freeze({
    enabled: false,
    mode: 'quick',
    binary: 'cloudflared',
    token: '',
    hostname: '',
    name: '',
    /** Edge address family: auto (default), 4 or 6. */
    edgeIpVersion: 'auto',
  }),
  /**
   * Read-only fallback rows for third-party plugin records. Wire projections
   * are always exposed; durable `plugin:*` records may contain internal state,
   * so they stay behind this explicit switch.
   */
  pluginContent: Object.freeze({
    pluginRecords: false,
  }),
  /**
   * Opt-in desktop Web UI URL for the experimental WebView panel. Empty keeps
   * the entry hidden; the URL must be reachable from the phone and must not be
   * derived from a loopback address.
   */
  webUi: Object.freeze({
    url: '',
  }),
})

/**
 * Reject a config the contract cannot serve.
 * @param {Record<string, unknown>} [config] - raw plugin config.
 * @param {{ instanceId?: string, instanceName?: string }} [host] - host-provided defaults.
 * @returns {typeof DEFAULT_CONFIG & { instanceId: string, contract: string, bffVersion: string }} normalized config.
 */
export function normalizeConfig(config = {}, host = {}) {
  const source = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const merged = {
    ...DEFAULT_CONFIG,
    ...source,
    limits: { ...DEFAULT_CONFIG.limits, ...(source.limits ?? {}) },
    discovery: { ...DEFAULT_CONFIG.discovery, ...(source.discovery ?? {}) },
    rtc: { ...DEFAULT_CONFIG.rtc, ...(source.rtc ?? {}) },
    ingress: { ...DEFAULT_CONFIG.ingress, ...(source.ingress ?? {}) },
    cloudflare: { ...DEFAULT_CONFIG.cloudflare, ...(source.cloudflare ?? {}) },
    pluginContent: { ...DEFAULT_CONFIG.pluginContent, ...(source.pluginContent ?? {}) },
    webUi: { ...DEFAULT_CONFIG.webUi, ...(source.webUi ?? {}) },
  }
  if (typeof merged.enabled !== 'boolean') {
    throw new Error('dsh-mobile-v1: enabled must be a boolean')
  }
  const basePath = merged.basePath
  if (typeof basePath !== 'string' || !basePath.startsWith('/') || basePath.endsWith('/')) {
    throw new Error(`dsh-mobile-v1: basePath must start with "/" and have no trailing slash, got ${JSON.stringify(basePath)}`)
  }
  if (!Array.isArray(merged.features) || merged.features.some((item) => typeof item !== 'string')) {
    throw new Error('dsh-mobile-v1: features must be an array of strings')
  }
  const unknownFeatures = merged.features.filter((item) => !V1_FEATURE_SET.has(item))
  if (unknownFeatures.length > 0) {
    throw new Error(`dsh-mobile-v1: unknown features: ${unknownFeatures.join(', ')}`)
  }
  if (!Array.isArray(merged.trustedHosts)) {
    throw new Error('dsh-mobile-v1: trustedHosts must be an array')
  }
  merged.trustedHosts = normalizeTrustedHosts(merged.trustedHosts)
  for (const [key, value] of Object.entries(merged.limits)) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`dsh-mobile-v1: limits.${key} must be a positive integer`)
    }
  }
  if (typeof merged.instanceId !== 'string') {
    throw new Error('dsh-mobile-v1: instanceId must be a string')
  }
  if (typeof merged.instanceName !== 'string') {
    throw new Error('dsh-mobile-v1: instanceName must be a string')
  }
  if (typeof merged.discovery.enabled !== 'boolean') {
    throw new Error('dsh-mobile-v1: discovery.enabled must be a boolean')
  }
  if (typeof merged.discovery.address !== 'string') {
    throw new Error('dsh-mobile-v1: discovery.address must be a string')
  }
  if (!Number.isInteger(merged.discovery.ttl) || merged.discovery.ttl <= 0) {
    throw new Error('dsh-mobile-v1: discovery.ttl must be a positive integer')
  }
  if (typeof merged.rtc.enabled !== 'boolean' || typeof merged.rtc.relayOnly !== 'boolean') {
    throw new Error('dsh-mobile-v1: rtc.enabled and rtc.relayOnly must be booleans')
  }
  if (!Array.isArray(merged.rtc.iceServers)) {
    throw new Error('dsh-mobile-v1: rtc.iceServers must be an array')
  }
  if (typeof merged.rtc.upstream !== 'string') {
    throw new Error('dsh-mobile-v1: rtc.upstream must be a string')
  }
  if (typeof merged.ingress.enabled !== 'boolean') {
    throw new Error('dsh-mobile-v1: ingress.enabled must be a boolean')
  }
  if (typeof merged.ingress.host !== 'string' || merged.ingress.host === '') {
    throw new Error('dsh-mobile-v1: ingress.host must be a non-empty string')
  }
  if (!Number.isInteger(merged.ingress.port) || merged.ingress.port < 1 || merged.ingress.port > 65535) {
    throw new Error('dsh-mobile-v1: ingress.port must be 1..65535')
  }
  if (typeof merged.cloudflare.enabled !== 'boolean') {
    throw new Error('dsh-mobile-v1: cloudflare.enabled must be a boolean')
  }
  if (merged.cloudflare.mode !== 'quick' && merged.cloudflare.mode !== 'named') {
    throw new Error('dsh-mobile-v1: cloudflare.mode must be quick or named')
  }
  for (const key of ['binary', 'token', 'hostname', 'name']) {
    if (typeof merged.cloudflare[key] !== 'string') {
      throw new Error(`dsh-mobile-v1: cloudflare.${key} must be a string`)
    }
  }
  if (!['auto', '4', '6'].includes(merged.cloudflare.edgeIpVersion)) {
    throw new Error('dsh-mobile-v1: cloudflare.edgeIpVersion must be auto, 4 or 6')
  }
  if (merged.cloudflare.enabled && merged.cloudflare.mode === 'named') {
    if (merged.cloudflare.token === '') throw new Error('dsh-mobile-v1: cloudflare.token is required for named tunnels')
    if (merged.cloudflare.hostname === '') throw new Error('dsh-mobile-v1: cloudflare.hostname is required for named tunnels')
  }
  merged.discovery.serviceType = normalizeServiceType(merged.discovery.serviceType)
  if (merged.instanceId === '' && typeof host.instanceId === 'string' && host.instanceId !== '') {
    merged.instanceId = host.instanceId
  }
  if (merged.instanceName === '' && typeof host.instanceName === 'string') {
    merged.instanceName = host.instanceName
  }
  const instanceId = merged.instanceId === '' ? randomUUID().slice(0, 8) : merged.instanceId
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(instanceId)) {
    throw new Error('dsh-mobile-v1: instanceId must match [A-Za-z0-9_-]{1,32}')
  }
  return { ...merged, instanceId, contract: CONTRACT, bffVersion: BFF_VERSION }
}

/**
 * Load and validate `<DSH_HOME>/mobile-v1.json`.
 *
 * A missing file is valid and yields defaults (disabled). A malformed file
 * throws so the caller can keep v1 off without taking v1 down.
 *
 * Instance identity resolves in order: `mobile-v1.json`, host-provided
 * `instanceId`, persisted `identity.json`, then a random id. A host-provided
 * id is persisted for the pairing CLI; offline callers can pass
 * `requireIdentity: true` to refuse creating a fresh id the host will not use.
 * @param {{ instanceId?: string, instanceName?: string }} [host] - host facts used as defaults.
 * @param {{ env?: NodeJS.ProcessEnv, path?: string, requireIdentity?: boolean, persistIdentity?: boolean }} [options] - test overrides.
 * @returns {ReturnType<typeof normalizeConfig>} normalized configuration.
 */
export function loadConfig(host = {}, options = {}) {
  const path = options.path ?? configPath(options.env ?? process.env)
  let raw = {}
  if (existsSync(path)) {
    let parsed
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'))
    } catch (error) {
      throw new Error(`dsh-mobile-v1: cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`dsh-mobile-v1: ${path} must contain a JSON object`)
    }
    raw = parsed
  }
  const explicit = typeof raw.instanceId === 'string' && raw.instanceId !== ''
  if (explicit) return normalizeConfig(raw, host)
  const hostId = typeof host.instanceId === 'string' && host.instanceId !== '' ? host.instanceId : ''
  if (hostId !== '') {
    const config = normalizeConfig(raw, host)
    if (options.persistIdentity !== false) persistIdentity(config.instanceId)
    return config
  }
  const stored = readIdentity()
  if (stored !== '') return normalizeConfig({ ...raw, instanceId: stored }, host)
  if (options.requireIdentity === true) {
    throw new Error('dsh-mobile-v1: instanceId 未配置：请在 mobile-v1.json 设置 instanceId，或先启动一次宿主生成身份')
  }
  const config = normalizeConfig(raw, host)
  if (options.persistIdentity !== false) persistIdentity(config.instanceId)
  return config
}

/**
 * Write a validated config atomically with owner-only permissions.
 * @param {Record<string, unknown>} config - full or partial config.
 * @param {{ env?: NodeJS.ProcessEnv, path?: string }} [options] - test overrides.
 * @returns {ReturnType<typeof normalizeConfig>} normalized value (including derived contract fields).
 */
export function saveConfig(config, options = {}) {
  const path = options.path ?? configPath(options.env ?? process.env)
  const { contract, bffVersion, ...normalized } = normalizeConfig(config)
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, path)
  return { ...normalized, contract, bffVersion }
}
