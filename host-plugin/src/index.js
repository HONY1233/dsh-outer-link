/**
 * DeepSeek Harness mobile gateway plugin.
 *
 * Registers the v2 contract's public endpoints, device pairing and management,
 * and the session read/stream/input routes. Interaction cards and the node
 * union land in later P0 steps.
 *
 * Registration goes through `ctx.effect()` so every route is removed with the
 * plugin fiber, per the DeepSeek Harness registration rule.
 * @module dsh-mobile-gateway
 */
import { randomUUID } from 'node:crypto'

import { normalizeServiceType, startDiscovery } from './discovery.js'
import { installCloudflare } from './cloudflare.js'
import { installIngress } from './ingress.js'
import { installInteractionAnswerers } from './interactions.js'
import { registerRoutes } from './routes.js'
import { installRtc } from './rtc/register.js'
import { readPersistedInstanceId, writePersistedInstanceId } from './store.js'

/** Contract date shipped by this build. */
const CONTRACT = '2026-12-12'
/** BFF version; independent of the DeepSeek Harness host version. */
const BFF_VERSION = '0.2.0'

/**
 * Defaults for every deployment-varying choice. Overridable from the profile's
 * cordis.yml; nothing here is a hidden constant.
 */
export const DEFAULT_CONFIG = Object.freeze({
  /** Mount point, no trailing slash. */
  basePath: '/api/mobile/v2',
  /** Stable host identity shown to paired devices. Generated once and persisted when unset. */
  instanceId: '',
  /** Display name for the host; omitted from capabilities when empty. */
  instanceName: '',
  /** Capabilities this build actually implements. */
  features: Object.freeze(['sessions', 'stream', 'prompt', 'cancel', 'approvals', 'questions', 'tools', 'create', 'rename', 'search', 'models', 'workspaces', 'files', 'attachments', 'stats', 'git', 'terminal', 'plugins', 'pluginContent', 'sessionLifecycle', 'agentPresets', 'pluginGroups', 'connectionSummary', 'sessionRepair', 'rehandshake']),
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
   * Stable mobile entry: only the v2 API and /rtc/ws, Host rewritten to the
   * loopback origin. Off by default so existing direct-to-3090 setups do not
   * gain a listener on upgrade; enable it for LAN/tailnet/Cloudflare.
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
    tokenFile: '',
    edgeIpVersion: '',
    protocol: '',
    hostname: '',
    name: '',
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

/** Cordis plugin name. */
export const name = 'dsh-mobile-gateway'

/** The gateway needs the HTTP carrier and nothing else. */
export const inject = ['webServer']

/**
 * Reject a config the contract cannot serve.
 * @param {Record<string, unknown>} config - raw plugin config.
 * @returns {typeof DEFAULT_CONFIG & { instanceId: string, contract: string, bffVersion: string }} normalized config.
 */
export function normalizeConfig(config = {}) {
  const merged = {
    ...DEFAULT_CONFIG,
    ...config,
    limits: { ...DEFAULT_CONFIG.limits, ...(config.limits ?? {}) },
    discovery: { ...DEFAULT_CONFIG.discovery, ...(config.discovery ?? {}) },
    rtc: { ...DEFAULT_CONFIG.rtc, ...(config.rtc ?? {}) },
    ingress: { ...DEFAULT_CONFIG.ingress, ...(config.ingress ?? {}) },
    cloudflare: { ...DEFAULT_CONFIG.cloudflare, ...(config.cloudflare ?? {}) },
    pluginContent: { ...DEFAULT_CONFIG.pluginContent, ...(config.pluginContent ?? {}) },
    webUi: { ...DEFAULT_CONFIG.webUi, ...(config.webUi ?? {}) },
  }
  const basePath = merged.basePath
  if (typeof basePath !== 'string' || !basePath.startsWith('/') || basePath.endsWith('/')) {
    throw new Error(`dsh-mobile-gateway: basePath must start with "/" and have no trailing slash, got ${JSON.stringify(basePath)}`)
  }
  if (!Array.isArray(merged.features) || merged.features.some((item) => typeof item !== 'string')) {
    throw new Error('dsh-mobile-gateway: features must be an array of strings')
  }
  for (const [key, value] of Object.entries(merged.limits)) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`dsh-mobile-gateway: limits.${key} must be a positive integer`)
    }
  }
  if (typeof merged.instanceId !== 'string') {
    throw new Error('dsh-mobile-gateway: instanceId must be a string')
  }
  if (typeof merged.discovery.enabled !== 'boolean') {
    throw new Error('dsh-mobile-gateway: discovery.enabled must be a boolean')
  }
  if (typeof merged.discovery.address !== 'string') {
    throw new Error('dsh-mobile-gateway: discovery.address must be a string')
  }
  if (!Number.isInteger(merged.discovery.ttl) || merged.discovery.ttl <= 0) {
    throw new Error('dsh-mobile-gateway: discovery.ttl must be a positive integer')
  }
  if (typeof merged.rtc.enabled !== 'boolean' || typeof merged.rtc.relayOnly !== 'boolean') {
    throw new Error('dsh-mobile-gateway: rtc.enabled and rtc.relayOnly must be booleans')
  }
  if (!Array.isArray(merged.rtc.iceServers)) {
    throw new Error('dsh-mobile-gateway: rtc.iceServers must be an array')
  }
  if (typeof merged.rtc.upstream !== 'string') {
    throw new Error('dsh-mobile-gateway: rtc.upstream must be a string')
  }
  if (typeof merged.ingress.enabled !== 'boolean') {
    throw new Error('dsh-mobile-gateway: ingress.enabled must be a boolean')
  }
  if (typeof merged.ingress.host !== 'string' || merged.ingress.host === '') {
    throw new Error('dsh-mobile-gateway: ingress.host must be a non-empty string')
  }
  if (!Number.isInteger(merged.ingress.port) || merged.ingress.port < 1 || merged.ingress.port > 65535) {
    throw new Error('dsh-mobile-gateway: ingress.port must be 1..65535')
  }
  if (typeof merged.cloudflare.enabled !== 'boolean') {
    throw new Error('dsh-mobile-gateway: cloudflare.enabled must be a boolean')
  }
  if (merged.cloudflare.mode !== 'quick' && merged.cloudflare.mode !== 'named') {
    throw new Error('dsh-mobile-gateway: cloudflare.mode must be quick or named')
  }
  for (const key of ['binary', 'token', 'tokenFile', 'edgeIpVersion', 'protocol', 'hostname', 'name']) {
    if (typeof merged.cloudflare[key] !== 'string') {
      throw new Error(`dsh-mobile-gateway: cloudflare.${key} must be a string`)
    }
  }
  if (merged.cloudflare.edgeIpVersion !== '' && merged.cloudflare.edgeIpVersion !== '4' && merged.cloudflare.edgeIpVersion !== '6') {
    throw new Error('dsh-mobile-gateway: cloudflare.edgeIpVersion must be "", "4" or "6"')
  }
  if (!['', 'auto', 'quic', 'http2'].includes(merged.cloudflare.protocol)) {
    throw new Error('dsh-mobile-gateway: cloudflare.protocol must be "", "auto", "quic" or "http2"')
  }
  if (merged.cloudflare.enabled && merged.cloudflare.mode === 'named') {
    if (merged.cloudflare.token === '' && merged.cloudflare.tokenFile === '') {
      throw new Error('dsh-mobile-gateway: cloudflare.token or cloudflare.tokenFile is required for named tunnels')
    }
    if (merged.cloudflare.hostname === '') throw new Error('dsh-mobile-gateway: cloudflare.hostname is required for named tunnels')
  }
  merged.discovery.serviceType = normalizeServiceType(merged.discovery.serviceType)
  const instanceId = merged.instanceId === '' ? randomUUID().slice(0, 8) : merged.instanceId
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(instanceId)) {
    throw new Error('dsh-mobile-gateway: instanceId must match [A-Za-z0-9_-]{1,32}')
  }
  return { ...merged, instanceId, contract: CONTRACT, bffVersion: BFF_VERSION }
}

/**
 * Fill in an unset `instanceId` from durable storage, generating and persisting
 * one on first run. Explicit configuration always wins.
 * @param {Record<string, unknown>} config - raw plugin config.
 * @returns {Record<string, unknown>} config with a concrete instanceId when unset.
 */
function resolveInstanceId(config) {
  if (config.instanceId !== undefined && config.instanceId !== '') return config
  const stored = readPersistedInstanceId()
  if (stored !== null) return { ...config, instanceId: stored }
  const generated = randomUUID().slice(0, 8)
  writePersistedInstanceId(generated)
  return { ...config, instanceId: generated }
}

/**
 * Cordis entry.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {Record<string, unknown>} [config] - profile config.
 * @returns {void}
 */
export function apply(ctx, config = {}) {
  const normalized = normalizeConfig(resolveInstanceId(config))
  const cloudflare = installCloudflare(ctx, normalized)
  registerRoutes(ctx, normalized, { hostLines: cloudflare.lines })
  installInteractionAnswerers(ctx)
  if (normalized.rtc.enabled) installRtc(ctx, normalized)
  installIngress(ctx, normalized)
  startDiscovery(ctx, normalized)
}
