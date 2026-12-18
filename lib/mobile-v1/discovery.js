/**
 * DNS-SD advertisement for the mobile gateway.
 *
 * The gateway mounts under a Host HTTP server; there is no way for a phone to
 * guess that address. This module publishes `_dsh-mobile._tcp.local` so the
 * native client can list nearby Hosts and pre-fill the base URL. Pairing itself
 * is unchanged: the ticket still has to come from the Host over a trusted
 * channel (QR or pasted pairing string).
 *
 * The advertisement is metadata only. It never contains a device credential or
 * a pairing ticket, so an eavesdropper on the LAN learns no more than the
 * service type, instance name, path and port.
 * @module dsh-mobile-gateway/discovery
 */
import { isIP } from 'node:net'
import { hostname, networkInterfaces } from 'node:os'

import createMdns from 'multicast-dns'

/** Service type the Android client browses for. */
export const SERVICE_TYPE = '_dsh-v2._tcp'
/** Re-announce interval; must stay below the record TTL so caches stay warm. */
const ANNOUNCE_MS = 60_000

/**
 * Restrict a string to one DNS-SD instance/host label.
 * @param {string} value - candidate label.
 * @param {string} fallback - value used when nothing survives.
 * @returns {string} DNS-safe label (letters, digits, hyphen, underscore).
 */
function label(value, fallback) {
  const cleaned = value
    .trim()
    .replace(/[.\s]+/g, '-')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 40)
  return cleaned === '' ? fallback : cleaned
}

/**
 * Normalize the configured service type to the form DNS-SD expects in names.
 * @param {string} value - `_dsh-v2._tcp` or `_dsh-v2._tcp.local`.
 * @returns {string} service type without the trailing `.local`.
 */
export function normalizeServiceType(value) {
  if (typeof value !== 'string') throw new Error('dsh-mobile-v1: discovery.serviceType must be a string')
  const trimmed = value.trim().replace(/\.$/, '').replace(/\.local$/i, '')
  if (!/^_[A-Za-z0-9-]+\._(tcp|udp)$/.test(trimmed)) {
    throw new Error('dsh-mobile-v1: discovery.serviceType must look like _dsh-v2._tcp')
  }
  return trimmed
}

/**
 * Build every DNS record that describes this gateway.
 * @param {object} input - advertisement inputs.
 * @param {string} input.address - reachable IPv4 or IPv6 literal.
 * @param {number} input.port - listening port.
 * @param {string} input.instanceId - stable host id.
 * @param {string} [input.instanceName] - display name.
 * @param {string} input.basePath - gateway mount point.
 * @param {string} [input.serviceType] - browse type, defaults to `_dsh-mobile._tcp`.
 * @param {number} [input.ttl] - record TTL in seconds.
 * @returns {{ serviceFqdn: string, instanceFqdn: string, hostFqdn: string, records: object[], answers: object[], additionals: object[] }} records.
 */
export function buildAdvertisement(input) {
  const { address, port, instanceId, basePath } = input
  if (typeof address !== 'string' || isIP(address) === 0) {
    throw new Error(`dsh-mobile-v1: discovery address ${JSON.stringify(address)} is not an IP literal`)
  }
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`dsh-mobile-v1: discovery port ${JSON.stringify(port)} is not a valid port`)
  }
  if (typeof instanceId !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(instanceId)) {
    throw new Error('dsh-mobile-v1: discovery instanceId must match [A-Za-z0-9_-]{1,32}')
  }
  const serviceType = normalizeServiceType(input.serviceType ?? SERVICE_TYPE)
  const ttl = Number.isInteger(input.ttl) && input.ttl > 0 ? input.ttl : 120
  const cleanAddress = address.split('%')[0]
  const family = isIP(cleanAddress) === 6 ? 'AAAA' : 'A'
  const serviceLabel = label(input.instanceName ?? '', `DSH-${instanceId}`)
  const instanceFqdn = `${serviceLabel} (${instanceId}).${serviceType}.local`
  const hostFqdn = `${label(hostname(), 'dsh-host').toLowerCase()}-${instanceId}.local`
  const serviceFqdn = `${serviceType}.local`

  const txt = [
    'proto=1',
    `instance=${instanceId}`,
    `path=${basePath}`,
    `name=${input.instanceName ?? ''}`,
  ]

  const ptr = { name: serviceFqdn, type: 'PTR', ttl, data: instanceFqdn }
  const srv = {
    name: instanceFqdn,
    type: 'SRV',
    ttl,
    data: { port, target: hostFqdn, priority: 0, weight: 0 },
  }
  const txtRecord = { name: instanceFqdn, type: 'TXT', ttl, data: txt }
  const addressRecord = { name: hostFqdn, type: family, ttl, data: cleanAddress }
  const records = [ptr, srv, txtRecord, addressRecord]

  return {
    serviceFqdn,
    instanceFqdn,
    hostFqdn,
    ptr,
    srv,
    txt: txtRecord,
    address: addressRecord,
    records,
    answers: records,
    additionals: [srv, txtRecord, addressRecord],
  }
}

/**
 * Pick the records that answer one mDNS question.
 * @param {string} name - queried DNS name.
 * @param {string} type - queried type, e.g. PTR/SRV/TXT/A/ANY.
 * @param {ReturnType<typeof buildAdvertisement>} advertisement - our records.
 * @returns {{ answers: object[], additionals: object[] } | undefined} packet fields, or undefined when unrelated.
 */
export function answerForQuery(name, type, advertisement) {
  const lower = String(name).toLowerCase().replace(/\.$/, '')
  const kind = String(type).toUpperCase()
  const matches = (record, expected) =>
    record.name.toLowerCase().replace(/\.$/, '') === lower && (kind === 'ANY' || kind === expected)

  if (matches(advertisement.ptr, 'PTR')) {
    return { answers: [advertisement.ptr], additionals: advertisement.additionals }
  }
  if (matches(advertisement.srv, 'SRV')) {
    return { answers: [advertisement.srv], additionals: [advertisement.address] }
  }
  if (matches(advertisement.txt, 'TXT')) {
    return { answers: [advertisement.txt], additionals: [] }
  }
  if (matches(advertisement.address, advertisement.address.type)) {
    return { answers: [advertisement.address], additionals: [] }
  }
  return undefined
}

/**
 * Start answering mDNS queries and announce the service.
 * @param {object} input - advertisement inputs plus lifecycle hooks.
 * @param {object} input.context - Cordis context (for logger and effect cleanup).
 * @param {ReturnType<typeof buildAdvertisement>} input.advertisement - records to publish.
 * @param {() => object} [input.create] - multicast-dns factory override for tests.
 * @returns {{ stop: () => void, mdns: object | undefined, advertisement: object }} handle.
 */
export function advertise({ context, advertisement, create = createMdns }) {
  let mdns
  try {
    mdns = create({ loopback: true })
  } catch (error) {
    context.logger?.warn('dsh-mobile-v1: mDNS socket unavailable; LAN discovery stays off', error)
    return { stop: () => {}, mdns: undefined, advertisement }
  }

  const announce = () => {
    try {
      mdns.respond({ answers: advertisement.records })
    } catch (error) {
      context.logger?.warn('dsh-mobile-v1: mDNS announcement failed', error)
    }
  }

  mdns.on('error', (error) => {
    context.logger?.warn('dsh-mobile-v1: mDNS socket error', error)
  })

  mdns.on('query', (query) => {
    for (const question of query.questions ?? []) {
      const packet = answerForQuery(question.name, question.type, advertisement)
      if (packet === undefined) continue
      try {
        mdns.respond(packet)
      } catch (error) {
        context.logger?.warn('dsh-mobile-v1: mDNS response failed', error)
      }
    }
  })

  announce()
  const timer = setInterval(announce, ANNOUNCE_MS)
  timer.unref?.()

  return {
    advertisement,
    mdns,
    stop: () => {
      clearInterval(timer)
      try {
        mdns.destroy()
      } catch {
        // The socket may already be closed after a network change.
      }
    },
  }
}

function providerValue(bag, key) {
  const fn = bag && typeof bag.provider === 'function' ? bag.provider(key) : null
  if (typeof fn !== 'function') return undefined
  try {
    return fn()
  } catch {
    return undefined
  }
}

function isLoopback(host) {
  const value = String(host ?? '').toLowerCase()
  return value === '127.0.0.1' || value === '::1' || value.startsWith('127.') || value.startsWith('::ffff:127.')
}

function isWildcard(host) {
  return host === '0.0.0.0' || host === '::'
}

function isTailnet(address) {
  const text = String(address)
  if (text.toLowerCase().startsWith('fd7a:115c:a1e0:')) return true
  const parts = text.split('.')
  if (parts.length !== 4) return false
  const second = Number(parts[1])
  return parts[0] === '100' && Number.isInteger(second) && second >= 64 && second <= 127
}

/**
 * Pick one non-loopback address when the ingress listens on a wildcard.
 * Prefer LAN IPv4 for mDNS, then other IPv4, then Tailscale IPv6. mDNS is
 * link-local, so a link-local IPv6 address is skipped.
 */
function pickAddress(interfaces = networkInterfaces()) {
  const candidates = []
  for (const entries of Object.values(interfaces ?? {})) {
    for (const item of entries ?? []) {
      if (!item || item.internal) continue
      const address = String(item.address ?? '')
      if (address === '' || isLoopback(address) || isWildcard(address)) continue
      if (address.toLowerCase().startsWith('fe80:')) continue
      const v4 = item.family === 'IPv4' || item.family === 4
      const tailnet = isTailnet(address)
      const rank = v4 ? (tailnet ? 1 : 0) : (tailnet ? 2 : 3)
      candidates.push({ address, rank })
    }
  }
  candidates.sort((a, b) => a.rank - b.rank)
  return candidates[0]?.address ?? ''
}

/**
 * Resolve the address and port the phone should connect to for LAN discovery.
 * With ingress enabled, that is the mobile ingress (the stable entry point);
 * otherwise fall back to the DSH web server for legacy/direct mounts.
 */
function discoveryTarget(config, bag, interfaces = networkInterfaces()) {
  const ingress = config.ingress
  if (ingress && ingress.enabled) {
    if (isLoopback(ingress.host)) return { host: ingress.host, port: ingress.port, loopback: true }
    const host = config.discovery.address !== ''
      ? config.discovery.address
      : isWildcard(ingress.host) ? pickAddress(interfaces) : ingress.host
    return { host, port: ingress.port, loopback: false }
  }
  const host = config.discovery.address !== ''
    ? config.discovery.address
    : (providerValue(bag, 'hostAddress') ?? '')
  const port = providerValue(bag, 'upstreamPort')
  return { host: typeof host === 'string' ? host : '', port, loopback: isLoopback(host) }
}

/**
 * Create the mDNS door. The advertisement is published immediately when the
 * bind address is reachable and is owned by the returned door.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - normalized config.
 * @param {object} [bag] - provider bag (`logger`, `hostAddress`, `upstreamPort`).
 * @param {() => object} [create] - multicast-dns factory override for tests.
 * @returns {{ stop: () => void, status: () => object }} door.
 */
export function createDiscoveryDoor(config, bag = {}, create = createMdns, interfaces = networkInterfaces()) {
  const discovery = config.discovery
  const getLogger = () => providerValue(bag, 'logger') ?? console
  let handle = null
  let lastError = ''
  let hostAddress = ''
  let advertisedPort = 0

  function start() {
    if (handle !== null || !discovery.enabled) return
    const target = discoveryTarget(config, bag, interfaces)
    if (target.loopback) {
      getLogger().info?.('dsh-mobile-v1: bound to loopback; skipping mDNS (bind a LAN address to enable discovery)')
      return
    }
    if (typeof target.host !== 'string' || target.host === '') {
      if (config.ingress?.enabled && isWildcard(config.ingress.host)) {
        getLogger().warn?.('dsh-mobile-v1: no non-loopback interface for mDNS; LAN discovery stays off')
      }
      return
    }
    const port = target.port
    if (!Number.isInteger(port) || port <= 0) {
      getLogger().warn?.('dsh-mobile-v1: gateway has no listening port yet; LAN discovery stays off')
      return
    }
    let advertisement
    try {
      hostAddress = target.host
      advertisedPort = port
      advertisement = buildAdvertisement({
        address: hostAddress,
        port,
        instanceId: config.instanceId,
        instanceName: config.instanceName,
        basePath: config.basePath,
        serviceType: discovery.serviceType,
        ttl: discovery.ttl,
      })
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      getLogger().warn?.('dsh-mobile-v1: LAN discovery config rejected', error)
      return
    }
    handle = advertise({
      context: { logger: getLogger() },
      advertisement,
      create,
    })
    getLogger().info?.(`dsh-mobile-v1: advertising ${advertisement.serviceFqdn} as ${advertisement.instanceFqdn} on ${advertisement.address.data}:${port}`)
  }

  start()

  return {
    start,
    stop: () => {
      if (handle) handle.stop()
      handle = null
    },
    status: () => ({
      enabled: discovery.enabled,
      advertising: handle !== null,
      ...(hostAddress === '' ? {} : { address: hostAddress }),
      ...(advertisedPort > 0 ? { port: advertisedPort } : {}),
      ...(lastError === '' ? {} : { error: lastError }),
    }),
    get advertisement() {
      return handle?.advertisement ?? null
    },
  }
}

/**
 * Advertise this gateway when it is bound to a reachable (non-loopback)
 * interface. Loopback development stays private and simply does not publish.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - normalized plugin config.
 * @param {() => object} [create] - multicast-dns factory override for tests.
 * @returns {object|undefined} door when the advertisement was started.
 */
export function startDiscovery(ctx, config, create = createMdns) {
  if (!config.discovery.enabled) return undefined
  const logger = ctx.logger ?? console
  const door = createDiscoveryDoor(config, {
    provider: (key) => {
      if (key === 'logger') return () => logger
      if (key === 'hostAddress') return () => ctx.webServer?.host ?? ''
      if (key === 'upstreamPort') return () => ctx.webServer?.port
      return null
    },
  }, create)
  if (!door.status().advertising) {
    door.stop()
    return door
  }
  ctx.effect(() => () => door.stop())
  return door
}
