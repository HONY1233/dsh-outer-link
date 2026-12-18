/**
 * Host-side provider discovery and adoption (M2-06).
 *
 * The plugin only discovers, adopts and publishes lines; it never owns the
 * third-party clients or their credentials (supplement §4.5). This runtime
 * turns host-known public facts into provider service lines:
 * - Cloudflare: the active v1 Cloudflare door or the legacy public relay URL
 *   (`cloudflareNamedUrl` preferred, quick `cloudflareUrl` fallback).
 * - ZeroNews: the legacy public relay URL written by its local client.
 * - iepose: the legacy public mapping URL (`jdxbUrl`) when it has an HTTPS
 *   map or a `100.64.0.0/10` mesh shape.
 * - Tailnet: the private Tailscale address only when the ingress listens on a
 *   non-loopback/tailnet address. Funnel URLs are never produced.
 *
 * Only URL/name fields are read; credential files are never opened and tokens
 * never enter provider records, audit or status. Every external line is only
 * published while the mobile ingress is enabled, so external traffic always
 * passes through the ingress Host rewrite and path allowlist.
 * @module dsh-mobile-v1/provider-runtime
 */
import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'

import { dshHome } from './config.js'
import { createPushHealth } from './push-health.js'
import { PROVIDERS } from './providers.js'

const MAX_STATE_BYTES = 2 * 1024 * 1024

function isLoopbackHost(host) {
  const value = String(host ?? '').toLowerCase()
  return value === '127.0.0.1' || value === '::1' || value.startsWith('127.') || value.startsWith('::ffff:127.')
}

function isTailnetV4(address) {
  const parts = String(address).split('.')
  if (parts.length !== 4) return false
  const second = Number(parts[1])
  return parts[0] === '100' && Number.isInteger(second) && parts.slice(1).every((part) => /^\d+$/.test(part)) && second >= 64 && second <= 127
}

function isTailnetV6(address) {
  return String(address).toLowerCase().startsWith('fd7a:115c:a1e0:')
}

function urlHost(host) {
  return String(host).includes(':') ? `[${host}]` : host
}

function httpUrl(value, { httpsOnly = false } = {}) {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (raw === '') return ''
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return ''
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
  if (httpsOnly && parsed.protocol !== 'https:') return ''
  if (parsed.username !== '' || parsed.password !== '') return ''
  return parsed.toString()
}

function line(channel, url, name, extra = {}) {
  return {
    channel,
    url,
    name,
    transport: 'http',
    source: 'host',
    accessLayer: [],
    rotates: false,
    ...extra,
  }
}

function readRelayPublic(home, readFileSyncImpl, existsSyncImpl) {
  try {
    const path = join(home, 'relay.json')
    if (!existsSyncImpl(path)) return {}
    const raw = readFileSyncImpl(path, 'utf8')
    if (typeof raw !== 'string' || raw.length > MAX_STATE_BYTES) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function discoverCloudflare(config, doors, relay) {
  const settings = config?.cloudflare ?? {}
  if (settings.enabled === true) {
    if (config?.ingress?.enabled !== true) return []
    const door = doors?.cloudflare
    const doorLines = door && typeof door.lines === 'function' ? door.lines() : []
    for (const row of Array.isArray(doorLines) ? doorLines : []) {
      const url = httpUrl(row?.url, { httpsOnly: true })
      if (url === '') continue
      const quick = settings.mode === 'quick'
      return [line('cloudflared', url, row?.name || (quick ? 'Cloudflare 快速隧道' : 'Cloudflare'), { rotates: quick })]
    }
    if (settings.mode === 'named' && typeof settings.hostname === 'string' && settings.hostname.trim() !== '') {
      const hostname = settings.hostname.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
      const url = /^[A-Za-z0-9.-]+$/.test(hostname) ? `https://${hostname}` : ''
      if (url !== '') {
        return [line('cloudflared', new URL(url).toString(), settings.name || 'Cloudflare', { rotates: false })]
      }
    }
    return []
  }
  const named = httpUrl(relay.cloudflareNamedUrl, { httpsOnly: true })
  if (named !== '') return [line('cloudflared', named, 'Cloudflare', { rotates: false })]
  const quick = httpUrl(relay.cloudflareUrl, { httpsOnly: true })
  if (quick !== '') return [line('cloudflared', quick, 'Cloudflare 快速隧道', { rotates: true })]
  return []
}

function discoverZeroNews(relay) {
  const url = httpUrl(relay.zeroNewsUrl, { httpsOnly: true })
  if (url === '') return []
  return [line('zeronews', url, 'ZeroNews', { rotates: false })]
}

function discoverIepose(relay) {
  const raw = typeof relay.jdxbUrl === 'string' ? relay.jdxbUrl.trim() : ''
  if (raw === '') return []
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return []
  }
  if (parsed.username !== '' || parsed.password !== '') return []
  if (parsed.protocol === 'https:') {
    return [line('iepose-map', parsed.toString(), '节点小宝', { rotates: true })]
  }
  if (parsed.protocol === 'http:' && isTailnetV4(parsed.hostname)) {
    return [line('iepose-mesh', parsed.toString(), '节点小宝组网', { rotates: false })]
  }
  return []
}

function discoverTailnet(config, interfaces) {
  if (config?.ingress?.enabled !== true) return []
  const host = String(config.ingress.host ?? '')
  const port = Number(config.ingress.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return []
  const out = []
  const seen = new Set()
  const push = (address) => {
    const url = `http://${urlHost(address)}:${port}`
    if (seen.has(url)) return
    seen.add(url)
    out.push(line('tailnet', url, 'Tailscale', { rotates: false }))
  }
  if (host === '0.0.0.0' || host === '::') {
    for (const entries of Object.values(interfaces ?? {})) {
      for (const item of entries ?? []) {
        if (!item || item.internal) continue
        const address = String(item.address ?? '')
        if (address === '') continue
        const v4 = item.family === 'IPv4' || item.family === 4
        if (v4) {
          if (isTailnetV4(address)) push(address)
        } else if (isTailnetV6(address)) {
          push(address)
        }
      }
    }
  } else if (isTailnetV4(host) || isTailnetV6(host)) {
    push(host)
  } else if (!isLoopbackHost(host)) {
    // A specific LAN address is not a tailnet line; hostLines covers it as lan.
  }
  return out
}

/**
 * Create the host provider discovery runtime.
 * @param {{
 *   config: ReturnType<import('./config.js').normalizeConfig>,
 *   service: ReturnType<import('./providers.js').createProviderService>,
 *   doors?: Record<string, any>,
 *   home?: string,
 *   interfaces?: NodeJS.Dict<object[]>,
 *   readFileSync?: typeof readFileSync,
 *   existsSync?: typeof existsSync,
 *   logger?: object,
 * }} options - runtime inputs.
 * @returns {{
 *   refresh: () => Array<{ provider: string, state: string, adopted: boolean, linesRevision: number }>,
 *   discover: (provider: string) => object[],
 *   pushHealth: ReturnType<typeof createPushHealth>,
 *   probePushHealth: () => Promise<{ probed: string[], status: object }>,
 * }} runtime.
 */
export function createProviderRuntime(options = {}) {
  const config = options.config
  const service = options.service
  if (!service || typeof service.adopt !== 'function') {
    throw new Error('dsh-mobile-v1: provider runtime needs a provider service')
  }
  const home = typeof options.home === 'string' && options.home !== '' ? options.home : dshHome()
  const doors = options.doors && typeof options.doors === 'object' ? options.doors : {}
  const interfacesOf = () => options.interfaces ?? os.networkInterfaces()
  const readFileSyncImpl = typeof options.readFileSync === 'function' ? options.readFileSync : readFileSync
  const existsSyncImpl = typeof options.existsSync === 'function' ? options.existsSync : existsSync
  const logger = options.logger ?? console
  const fetchFn = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  const healthTimeoutMs = Number.isFinite(options.healthTimeoutMs) && options.healthTimeoutMs > 0 ? options.healthTimeoutMs : 3000
  const healthPath = `${config?.basePath ?? '/api/mobile/v1'}/health`
  const channelLines = () => {
    try {
      return typeof service.lines === 'function' ? service.lines() : []
    } catch {
      return []
    }
  }
  const probe = typeof options.probe === 'function' ? options.probe : async (channel) => {
    const row = channelLines().find((line) => line && line.channel === channel && typeof line.url === 'string')
    if (row === undefined) return { ok: false, errorCode: 'no-line' }
    if (typeof fetchFn !== 'function') return { ok: false, errorCode: 'probe-unavailable' }
    try {
      const target = new URL(healthPath, row.url).toString()
      const response = await fetchFn(target, { method: 'GET', signal: AbortSignal.timeout(healthTimeoutMs) })
      if (response && response.ok === true) return { ok: true }
      return { ok: false, errorCode: `http-${Number.isInteger(response?.status) ? response.status : 0}` }
    } catch {
      return { ok: false, errorCode: 'probe-failed' }
    }
  }
  const pushHealth = options.pushHealth ?? createPushHealth({
    probe,
    ...(typeof options.now === 'function' ? { now: options.now } : {}),
  })
  let relay = {}

  function discover(provider) {
    if (provider === 'cloudflared') return discoverCloudflare(config, doors, relay)
    if (provider === 'zeronews') return discoverZeroNews(relay)
    if (provider === 'iepose') return discoverIepose(relay)
    if (provider === 'tailnet') return discoverTailnet(config, interfacesOf())
    return []
  }

  function refresh() {
    relay = readRelayPublic(home, readFileSyncImpl, existsSyncImpl)
    const report = []
    for (const provider of PROVIDERS) {
      let lines = []
      try {
        lines = config?.ingress?.enabled === true ? discover(provider) : []
      } catch (error) {
        logger.warn?.('provider discovery failed', {
          provider,
          error: error instanceof Error ? error.message : String(error),
        })
        lines = []
      }
      if (lines.length === 0) continue
      try {
        const result = service.adopt(provider, { lines })
        report.push({
          provider,
          state: result.state,
          adopted: result.adopted,
          linesRevision: result.linesRevision,
        })
      } catch (error) {
        logger.warn?.('provider adoption failed', {
          provider,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return report
  }

  return {
    refresh,
    discover,
    pushHealth,
    probePushHealth: () => pushHealth.probeDue(),
  }
}
