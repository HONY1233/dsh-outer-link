/**
 * Long-lived v1 doors: ingress, Cloudflare, mDNS and RTC.
 *
 * These resources must survive plugin generations (hot reload / OTA swap) so
 * the phone's listener, tunnel and DataChannel keep running. When the shell
 * exposes `dshMobileTransportExtraLines`, every door is adopted by
 * fingerprint; only providers are refreshed on a same-fingerprint reload.
 * Without the registry (standalone tests / old shells), doors are mounted
 * directly and stopped with the generation's effect, and capabilities report
 * `restartRequiredForContinuity: true`.
 * @module dsh-mobile-v1/lines
 */
import { createHash } from 'node:crypto'
import os from 'node:os'

import { createCloudflareDoor } from './cloudflare.js'
import { createDiscoveryDoor } from './discovery.js'
import { createIngressDoor } from './ingress.js'
import { createRtcDoor, registerRtcUpgradeRoute } from './rtc/register.js'

const MAX_LINES = 16
const NOOP_DOOR = Object.freeze({
  start() {},
  stop() {},
  status: () => ({ enabled: false }),
  lines: () => [],
})

function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function isLoopbackHost(host) {
  const value = String(host ?? '').toLowerCase()
  return value === '127.0.0.1' || value === '::1' || value.startsWith('127.') || value.startsWith('::ffff:127.')
}

function isTailnetV4(address) {
  const parts = String(address).split('.')
  if (parts.length !== 4) return false
  const second = Number(parts[1])
  return parts[0] === '100' && Number.isInteger(second) && second >= 64 && second <= 127
}

function isTailnetV6(address) {
  return String(address).toLowerCase().startsWith('fd7a:115c:a1e0:')
}

function urlHost(host) {
  return String(host).includes(':') ? `[${host}]` : host
}

/**
 * Build the read-only host lines advertised to the phone.
 *
 * Sources only: ingress LAN/tailnet address (when ingress listens on a
 * non-loopback address) and the Cloudflare door's published URL. v1 provider
 * lines are intentionally not merged here.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - normalized config.
 * @param {Record<string, any>} [doors] - mounted doors.
 * @param {NodeJS.Dict<object[]>} [interfaces] - network interfaces (tests inject).
 * @param {object[]} [providerLines] - provider-service lines (channel-tagged).
 * @param {{ includeCloudflareDoor?: boolean }} [options] - source switches.
 * @returns {Array<{ url: string, name: string, transport: 'http', source: 'host' }>} lines.
 */
export function hostLines(config, doors = {}, interfaces = os.networkInterfaces(), providerLines = [], options = {}) {
  const lines = []
  const seen = new Set()
  const lineKey = (url) => url.replace(/\/+$/, '')
  const add = (url, name) => {
    if (typeof url !== 'string' || url === '') return
    const key = lineKey(url)
    if (seen.has(key) || lines.length >= MAX_LINES) return
    seen.add(key)
    lines.push({ url, name, transport: 'http', source: 'host' })
  }

  if (config.ingress.enabled) {
    const { host, port } = config.ingress
    if (!isLoopbackHost(host)) {
      if (host === '0.0.0.0' || host === '::') {
        for (const entries of Object.values(interfaces ?? {})) {
          for (const item of entries ?? []) {
            if (!item || item.internal) continue
            const address = String(item.address ?? '')
            if (address === '') continue
            const v4 = item.family === 'IPv4' || item.family === 4
            if (v4) {
              add(`http://${address}:${port}`, isTailnetV4(address) ? 'Tailscale' : '局域网')
            } else if (isTailnetV6(address)) {
              add(`http://${urlHost(address)}:${port}`, 'Tailscale')
            }
          }
        }
      } else if (isTailnetV4(host) || isTailnetV6(host)) {
        add(`http://${urlHost(host)}:${port}`, 'Tailscale')
      } else {
        add(`http://${urlHost(host)}:${port}`, '局域网')
      }
    }
  }

  // Provider-service lines carry their channel metadata; they win over the raw
  // Cloudflare door line so the published URL keeps `channel:'cloudflared'`.
  for (const row of Array.isArray(providerLines) ? providerLines : []) {
    if (!row || typeof row !== 'object' || typeof row.url !== 'string' || row.url === '') continue
    const key = lineKey(row.url)
    if (seen.has(key) || lines.length >= MAX_LINES) continue
    seen.add(key)
    lines.push(row)
  }
  if (options.includeCloudflareDoor !== false && config.cloudflare.enabled && doors.cloudflare && typeof doors.cloudflare.lines === 'function') {
    for (const line of doors.cloudflare.lines()) add(line.url, line.name || 'Cloudflare')
  }
  return lines
}

function loggerProvider(logger) {
  return () => logger
}

function safeStatus(door) {
  try {
    return door && typeof door.status === 'function' ? door.status() : null
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Mount or adopt the v1 long-lived doors for one generation.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - normalized config.
 * @param {{ webPort?: number, host?: string }} [host] - host facts cached at mount.
 * @returns {{ continuity: boolean, lines: () => object[], status: () => object, doors: object }} mounted lines.
 */
export function mountV1Lines(ctx, config, host = {}) {
  const logger = ctx.logger ?? console
  const cachedPort = Number.isInteger(host.webPort) && host.webPort > 0 ? host.webPort : null
  const getPort = () => {
    if (cachedPort !== null) return cachedPort
    try {
      return ctx.webServer?.port ?? 0
    } catch {
      return 0
    }
  }
  const getHost = () => {
    if (typeof host.host === 'string' && host.host !== '') return host.host
    try {
      return ctx.webServer?.host ?? ''
    } catch {
      return ''
    }
  }
  const providers = {
    upstreamPort: () => getPort(),
    logger: loggerProvider(logger),
    hostAddress: () => getHost(),
  }
  const warn = (message, ...rest) => {
    try { logger.warn?.(message, ...rest) } catch { /* logging must not break mounting */ }
  }

  let registry = null
  try {
    registry = typeof ctx.get === 'function' ? ctx.get('dshMobileTransportExtraLines') : null
  } catch {
    registry = null
  }
  const hasRegistry = Boolean(registry && typeof registry.adopt === 'function')
  const doors = { ingress: null, cloudflare: null, discovery: null, rtc: null }
  const providerLinesFn = typeof host.providerLines === 'function' ? host.providerLines : () => []
  const providerManagedCloudflare = typeof host.providerLines === 'function'

  if (!hasRegistry) {
    const directBag = { provider: (key) => providers[key] ?? null, warn, effect: (fn) => ctx.effect(fn) }
    if (config.ingress.enabled) {
      doors.ingress = createIngressDoor(config, directBag)
      ctx.effect(() => () => doors.ingress.stop())
    }
    if (config.cloudflare.enabled) {
      doors.cloudflare = createCloudflareDoor(config, directBag)
      ctx.effect(() => () => doors.cloudflare.stop())
    }
    if (config.discovery.enabled) {
      doors.discovery = createDiscoveryDoor(config, directBag)
      ctx.effect(() => () => doors.discovery.stop())
    }
    if (config.rtc.enabled) {
      doors.rtc = createRtcDoor(config, directBag)
      registerRtcUpgradeRoute(ctx, doors.rtc)
      ctx.effect(() => () => doors.rtc.stop())
    }
    return {
      continuity: false,
      doors,
      lines: () => hostLines(config, doors, os.networkInterfaces(), providerLinesFn(), { includeCloudflareDoor: !providerManagedCloudflare }),
      status: () => ({
        continuity: false,
        restartRequiredForContinuity: true,
        ingress: safeStatus(doors.ingress),
        cloudflare: safeStatus(doors.cloudflare),
        discovery: safeStatus(doors.discovery),
        rtc: safeStatus(doors.rtc),
      }),
    }
  }

  const adopt = (name, fp, mount) =>
    registry.adopt({ name, fingerprint: fp, providers, mount: (bag) => mount(bag) })

  doors.ingress = config.ingress.enabled
    ? adopt(
        'mobile-v1-ingress',
        fingerprint({ enabled: true, host: config.ingress.host, port: config.ingress.port, basePath: config.basePath }),
        (bag) => createIngressDoor(config, bag),
      )
    : adopt('mobile-v1-ingress', fingerprint({ enabled: false }), () => NOOP_DOOR)

  doors.cloudflare = config.cloudflare.enabled
    ? adopt(
        'mobile-v1-cloudflare',
        fingerprint({
          enabled: true,
          mode: config.cloudflare.mode,
          binary: config.cloudflare.binary,
          token: config.cloudflare.token,
          hostname: config.cloudflare.hostname,
          name: config.cloudflare.name,
          edgeIpVersion: config.cloudflare.edgeIpVersion,
          ingressHost: config.ingress.host,
          ingressPort: config.ingress.port,
          ingressEnabled: config.ingress.enabled,
        }),
        (bag) => createCloudflareDoor(config, bag),
      )
    : adopt('mobile-v1-cloudflare', fingerprint({ enabled: false }), () => NOOP_DOOR)

  doors.discovery = config.discovery.enabled
    ? adopt(
        'mobile-v1-mdns',
        fingerprint({
          enabled: true,
          serviceType: config.discovery.serviceType,
          address: config.discovery.address,
          ttl: config.discovery.ttl,
          instanceId: config.instanceId,
          instanceName: config.instanceName,
          basePath: config.basePath,
          ingressEnabled: config.ingress.enabled,
          ingressHost: config.ingress.host,
          ingressPort: config.ingress.port,
        }),
        (bag) => createDiscoveryDoor(config, bag),
      )
    : adopt('mobile-v1-mdns', fingerprint({ enabled: false }), () => NOOP_DOOR)

  doors.rtc = config.rtc.enabled
    ? adopt(
        'mobile-v1-rtc',
        fingerprint({
          enabled: true,
          iceServers: config.rtc.iceServers,
          relayOnly: config.rtc.relayOnly,
          upstream: config.rtc.upstream,
        }),
        (bag) => createRtcDoor(config, bag),
      )
    : adopt('mobile-v1-rtc', fingerprint({ enabled: false }), () => NOOP_DOOR)

  if (config.rtc.enabled && doors.rtc && doors.rtc !== NOOP_DOOR) {
    registerRtcUpgradeRoute(ctx, doors.rtc)
  }

  return {
    continuity: true,
    doors,
    lines: () => hostLines(config, doors, os.networkInterfaces(), providerLinesFn(), { includeCloudflareDoor: !providerManagedCloudflare }),
    status: () => ({
      continuity: true,
      restartRequiredForContinuity: false,
      ingress: safeStatus(doors.ingress),
      cloudflare: safeStatus(doors.cloudflare),
      discovery: safeStatus(doors.discovery),
      rtc: safeStatus(doors.rtc),
    }),
  }
}
