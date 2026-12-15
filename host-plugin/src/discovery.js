/**
 * DNS-SD advertisement for the mobile gateway.
 *
 * The gateway mounts under a Host HTTP server; there is no way for a phone to
 * guess that address. This module publishes the v2 DNS-SD service so the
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
  const source = value.trim() === '' ? fallback : value
  const cleaned = source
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
  if (typeof value !== 'string') throw new Error('dsh-mobile-gateway: discovery.serviceType must be a string')
  const trimmed = value.trim().replace(/\.$/, '').replace(/\.local$/i, '')
  if (!/^_[A-Za-z0-9-]+\._(tcp|udp)$/.test(trimmed)) {
    throw new Error('dsh-mobile-gateway: discovery.serviceType must look like _dsh-v2._tcp')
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
    throw new Error(`dsh-mobile-gateway: discovery address ${JSON.stringify(address)} is not an IP literal`)
  }
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`dsh-mobile-gateway: discovery port ${JSON.stringify(port)} is not a valid port`)
  }
  if (typeof instanceId !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(instanceId)) {
    throw new Error('dsh-mobile-gateway: discovery instanceId must match [A-Za-z0-9_-]{1,32}')
  }
  const serviceType = normalizeServiceType(input.serviceType ?? SERVICE_TYPE)
  const ttl = Number.isInteger(input.ttl) && input.ttl > 0 ? input.ttl : 120
  const cleanAddress = address.split('%')[0]
  const family = isIP(cleanAddress) === 6 ? 'AAAA' : 'A'
  const serviceLabel = label(input.instanceName ?? '', `DeepSeek Harness-${instanceId}`)
  const instanceFqdn = `${serviceLabel} (${instanceId}).${serviceType}.local`
  const hostFqdn = `${label(hostname(), 'dsh-host').toLowerCase()}-${instanceId}.local`
  const serviceFqdn = `${serviceType}.local`

  const txt = [
    'proto=2',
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
    context.logger?.warn('dsh-mobile-gateway: mDNS socket unavailable; LAN discovery stays off', error)
    return { stop: () => {}, mdns: undefined, advertisement }
  }

  const announce = () => {
    try {
      mdns.respond({ answers: advertisement.records })
    } catch (error) {
      context.logger?.warn('dsh-mobile-gateway: mDNS announcement failed', error)
    }
  }

  mdns.on('error', (error) => {
    context.logger?.warn('dsh-mobile-gateway: mDNS socket error', error)
  })

  mdns.on('query', (query) => {
    for (const question of query.questions ?? []) {
      const packet = answerForQuery(question.name, question.type, advertisement)
      if (packet === undefined) continue
      try {
        mdns.respond(packet)
      } catch (error) {
        context.logger?.warn('dsh-mobile-gateway: mDNS response failed', error)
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

function isLoopbackHost(host) {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost' || host.startsWith('127.') || host.startsWith('::ffff:127.')
}

function isPrivateV4(address) {
  const [a, b] = address.split('.').map((part) => Number.parseInt(part, 10))
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

/** Pick a LAN IPv4 for mDNS when the ingress binds a wildcard address. */
function pickLanAddress() {
  const all = []
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      all.push(entry.address)
    }
  }
  return all.find((address) => isPrivateV4(address)) ?? all[0] ?? ''
}

/**
 * Resolve the address and port the phone should use for LAN discovery.
 * An enabled non-loopback ingress takes precedence over the Web UI bind; the
 * Web UI may stay on loopback while the mobile entry is exposed on the LAN.
 * @param {object} ctx - plugin context.
 * @param {ReturnType<import('./index.js').normalizeConfig>} config - plugin config.
 * @returns {{ host: string, port: number } | { reason: string }} endpoint or skip reason.
 */
export function discoveryEndpoint(ctx, config) {
  const ingress = config.ingress
  if (ingress?.enabled === true) {
    if (!Number.isInteger(ingress.port) || ingress.port <= 0) {
      return { reason: 'ingress has no listening port yet; LAN discovery stays off' }
    }
    if (ingress.host === '0.0.0.0' || ingress.host === '::') {
      const address = config.discovery.address !== '' ? config.discovery.address : pickLanAddress()
      if (address === '') return { reason: 'no LAN address found; LAN discovery stays off' }
      return { host: address, port: ingress.port }
    }
    if (isLoopbackHost(ingress.host)) {
      return { reason: 'bound to loopback; skipping mDNS (bind a LAN address to enable discovery)' }
    }
    return {
      host: config.discovery.address !== '' ? config.discovery.address : ingress.host,
      port: ingress.port,
    }
  }
  const host = ctx.webServer?.host
  if (typeof host !== 'string' || host === '') return { reason: '' }
  if (isLoopbackHost(host)) {
    return { reason: 'bound to loopback; skipping mDNS (bind a LAN address to enable discovery)' }
  }
  const port = ctx.webServer.port
  if (!Number.isInteger(port) || port <= 0) {
    return { reason: 'web server has no listening port yet; LAN discovery stays off' }
  }
  return {
    host: config.discovery.address !== '' ? config.discovery.address : host,
    port,
  }
}

/**
 * Advertise this gateway when it is bound to a reachable (non-loopback)
 * interface. Loopback development stays private and simply does not publish.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./index.js').normalizeConfig>} config - normalized plugin config.
 * @param {() => object} [create] - multicast-dns factory override for tests.
 * @returns {void}
 */
export function startDiscovery(ctx, config, create = createMdns) {
  const discovery = config.discovery
  if (!discovery.enabled) return
  const endpoint = discoveryEndpoint(ctx, config)
  if ('reason' in endpoint) {
    if (endpoint.reason !== '') ctx.logger?.info(`dsh-mobile-gateway: ${endpoint.reason}`)
    return
  }

  let advertisement
  try {
    advertisement = buildAdvertisement({
      address: endpoint.host,
      port: endpoint.port,
      instanceId: config.instanceId,
      instanceName: config.instanceName,
      basePath: config.basePath,
      serviceType: discovery.serviceType,
      ttl: discovery.ttl,
    })
  } catch (error) {
    ctx.logger?.warn('dsh-mobile-gateway: LAN discovery config rejected', error)
    return
  }

  ctx.effect(() => {
    const handle = advertise({ context: ctx, advertisement, create })
    ctx.logger?.info(`dsh-mobile-gateway: advertising ${advertisement.serviceFqdn} as ${advertisement.instanceFqdn} on ${advertisement.address.data}:${endpoint.port}`)
    return handle.stop
  })
}
