/**
 * Durable gateway state: paired devices and the one-shot pairing ticket.
 *
 * Both files live under `<DSH_HOME>/storages/dsh-mobile-v1/`, next to the
 * plugin's other state, and are written atomically. Credentials are stored as
 * SHA-256 hashes; the device key is retained because every request signature
 * is verified with it.
 * @module dsh-mobile-gateway/store
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { configPath, dshHome, readIdentity } from './config.js'
import { decodeDeviceRowsFromRead, encodeDeviceRowsForWrite } from './device-crypto.js'

/** Device scopes, weakest first. */
export const SCOPES = Object.freeze(['viewer', 'operator', 'admin'])
const RANK = Object.freeze({ viewer: 0, operator: 1, admin: 2 })

/** Credential lifetime handed to the device at pairing time. */
export const CREDENTIAL_TTL_MS = 365 * 24 * 60 * 60 * 1000
/** Pairing ticket lifetime; matches the documented 120s. */
export const TICKET_TTL_MS = 120_000
/** Maximum paired devices per instance (supplement §4.9.4). */
export const MAX_DEVICES_PER_INSTANCE = 16
/** Device-store partition editions (supplement §3.3). */
export const DEVICE_EDITIONS = Object.freeze(['remote', 'local'])
/** Fallback partition when neither identity file nor config pins an instance. */
export const DEFAULT_DEVICE_INSTANCE_ID = 'default'

export { dshHome }

/** @returns {string} directory holding gateway state. */
export function gatewayDir() {
  return join(dshHome(), 'storages', 'dsh-mobile-v1')
}

/**
 * Deterministic owner-only partition file name for one `(edition, instanceId)`.
 * The instance identity is hashed so the filename carries no user text.
 * @param {{ edition?: string, instanceId: string }} key - partition key.
 * @returns {string} `devices-<32 hex>.json`.
 */
export function devicePartitionFileName({ edition = 'remote', instanceId }) {
  if (!DEVICE_EDITIONS.includes(edition)) {
    throw new Error(`dsh-mobile-v1: device partition edition must be ${DEVICE_EDITIONS.join(' or ')}`)
  }
  if (typeof instanceId !== 'string' || instanceId === '') {
    throw new Error('dsh-mobile-v1: device partition instanceId is required')
  }
  const digest = createHash('sha256').update(`${edition}\u0000${instanceId}`).digest('hex').slice(0, 32)
  return `devices-${digest}.json`
}

/**
 * Resolve the host's configured instance id for the default partition.
 * Uses persisted `identity.json` first, then `mobile-v1.json`, then a stable
 * `default` fallback for bare stores/tests before identity exists.
 * @returns {string} instance id.
 */
export function defaultDeviceInstanceId() {
  let stored = ''
  try {
    stored = readIdentity()
  } catch (error) {
    throw new Error(`dsh-mobile-v1: cannot resolve device partition identity: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (stored !== '') return stored
  try {
    const raw = readFileSync(configPath(), 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.instanceId === 'string' && parsed.instanceId !== '') {
      return parsed.instanceId
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      throw new Error(`dsh-mobile-v1: cannot resolve device partition identity: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return DEFAULT_DEVICE_INSTANCE_ID
}

/**
 * Device store path for one partition.
 * @param {{ edition?: 'remote'|'local', instanceId?: string, path?: string }} [options] - partition selection.
 * @returns {string} partition file path.
 */
export function devicesPath(options = {}) {
  const edition = options.edition ?? 'remote'
  const instanceId = options.instanceId ?? defaultDeviceInstanceId()
  return join(gatewayDir(), devicePartitionFileName({ edition, instanceId }))
}

/** @returns {string} pairing ticket path. */
export function ticketPath() {
  return join(gatewayDir(), 'pairing.json')
}

/**
 * Hash a device credential for storage.
 * @param {string} token - plaintext credential.
 * @returns {string} lowercase hex digest.
 */
export function hashCredential(token) {
  return createHash('sha256').update(String(token), 'utf8').digest('hex')
}

/**
 * Read a JSON file, returning the fallback on absence.
 * @param {string} path - file to read.
 * @param {unknown} fallback - value for a missing file.
 * @returns {unknown} parsed content.
 */
function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    throw new Error(`dsh-mobile-v1: cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Write a JSON file atomically.
 * @param {string} path - destination.
 * @param {unknown} value - JSON-serializable value.
 * @returns {void}
 */
function writeJsonAtomic(path, value) {
  const dir = dirname(path)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try { chmodSync(dir, 0o700) } catch { /* best effort on platforms without POSIX modes */ }
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  try {
    chmodSync(tmp, 0o600)
    renameSync(tmp, path)
    chmodSync(path, 0o600)
  } catch (error) {
    try { unlinkSync(tmp) } catch { /* ignore */ }
    throw error
  }
}

/** @returns {{ version: 1, devices: object[] }} empty state. */
function emptyDevices() {
  return { version: 1, devices: [] }
}

/**
 * Whether a device scope satisfies a required scope.
 * @param {{ scope?: string }} device - paired device.
 * @param {'viewer'|'operator'|'admin'} required - minimum scope.
 * @returns {boolean} whether the device is allowed.
 */
export function scopeAllows(device, required) {
  return (RANK[device?.scope] ?? -1) >= (RANK[required] ?? Number.POSITIVE_INFINITY)
}

/**
 * Device registry backed by one JSON file.
 *
 * Instances are cheap; construct one per request or keep one per plugin fiber.
 * Writes are read-modify-write under a single process, which is the only writer
 * this gateway has.
 */
export class DeviceStore {
  /**
   * @param {string|{ edition?: 'remote'|'local', instanceId?: string, path?: string }} [options] - legacy raw path or partition options.
   */
  constructor(options = {}) {
    if (typeof options === 'string') {
      this.path = options
      this.key = null
      return
    }
    const edition = options.edition ?? 'remote'
    const instanceId = options.instanceId === undefined ? defaultDeviceInstanceId() : options.instanceId
    if (!DEVICE_EDITIONS.includes(edition)) {
      throw new Error(`dsh-mobile-v1: device partition edition must be ${DEVICE_EDITIONS.join(' or ')}`)
    }
    if (typeof instanceId !== 'string' || instanceId === '') {
      throw new Error('dsh-mobile-v1: device partition instanceId is required')
    }
    this.key = { edition, instanceId }
    this.path = options.path ?? devicesPath(this.key)
  }

  /**
   * Persist one partition envelope (or the legacy raw shape for explicit paths).
   * @param {{ devices: object[] }} state - device state.
   * @returns {void}
   */
  persist(state) {
    const devices = encodeDeviceRowsForWrite(state.devices, this.path, this.cryptoContext())
    if (this.key === null) {
      writeJsonAtomic(this.path, { version: 1, devices })
      return
    }
    writeJsonAtomic(this.path, {
      schema: 1,
      edition: this.key.edition,
      instanceId: this.key.instanceId,
      devices,
    })
  }

  /** @returns {string} AAD partition context for at-rest encryption. */
  cryptoContext() {
    return this.key === null ? 'legacy-raw' : `${this.key.edition}:${this.key.instanceId}`
  }

  /** @returns {{ version?: 1, schema?: 1, edition?: string, instanceId?: string, devices: object[] }} current state. */
  read() {
    const state = readJson(this.path, emptyDevices())
    if (state && typeof state === 'object' && state.locked === true) {
      throw new Error(`dsh-mobile-v1: device store cannot be decrypted at ${this.path}`)
    }
    if (!state || typeof state !== 'object' || Array.isArray(state) || !Array.isArray(state.devices)) {
      throw new Error(`dsh-mobile-v1: malformed device store at ${this.path}`)
    }
    if (state.schema !== undefined) {
      if (state.schema !== 1) throw new Error(`dsh-mobile-v1: malformed device store at ${this.path}`)
      if (this.key !== null && (state.edition !== this.key.edition || state.instanceId !== this.key.instanceId)) {
        throw new Error(`dsh-mobile-v1: device store partition does not match key at ${this.path}`)
      }
    }
    for (const row of state.devices) {
      if (!row || typeof row !== 'object' || typeof row.deviceId !== 'string' || typeof row.keyId !== 'string') {
        throw new Error(`dsh-mobile-v1: malformed device row at ${this.path}`)
      }
    }
    state.devices = decodeDeviceRowsFromRead(state.devices, this.path, this.cryptoContext())
    return state
  }

  /**
   * Create and persist a paired device.
   * @param {{ name: string, platform?: string, model?: string, scope?: string, keyId: string, deviceKey: string, credential: string }} input - pairing result.
   * @returns {object} persisted record.
   */
  create(input) {
    const state = this.read()
    if (state.devices.length >= MAX_DEVICES_PER_INSTANCE) {
      throw new Error('dsh-mobile-v1: device limit reached for this host; revoke a device first')
    }
    if (state.devices.some((device) => device.keyId === input.keyId)) {
      throw new Error('dsh-mobile-v1: device key already paired')
    }
    const now = Date.now()
    const record = {
      deviceId: `dev_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      name: input.name,
      ...(input.platform === undefined ? {} : { platform: input.platform }),
      ...(input.model === undefined ? {} : { model: input.model }),
      scope: SCOPES.includes(input.scope) ? input.scope : 'operator',
      keyId: input.keyId,
      deviceKey: input.deviceKey,
      ...(input.credentialRef === undefined ? {} : { credentialRef: input.credentialRef }),
      ...(input.pinnedCaRef === undefined ? {} : { pinnedCaRef: input.pinnedCaRef }),
      ...(input.tlsPin === undefined ? {} : { tlsPin: input.tlsPin }),
      credentialHash: hashCredential(input.credential),
      credentialExpiresAt: now + CREDENTIAL_TTL_MS,
      pairedAt: now,
      lastSeenAt: now,
    }
    state.devices.push(record)
    this.persist(state)
    return record
  }

  /**
   * Find a device by its key id without checking any credential.
   * @param {string} keyId - signing key id.
   * @returns {object|null} matching record.
   */
  findByKeyId(keyId) {
    return this.read().devices.find((device) => device.keyId === keyId) ?? null
  }

  /**
   * Find a device by its presented credential.
   * @param {string} token - plaintext credential from the request header.
   * @returns {object|null} matching record.
   */
  findByCredential(token) {
    if (typeof token !== 'string' || token === '') return null
    const digest = hashCredential(token)
    return this.read().devices.find((device) => device.credentialHash === digest) ?? null
  }

  /**
   * List devices without secrets.
   * @param {string} [currentId] - device id to mark as current.
   * @returns {object[]} redacted rows.
   */
  list(currentId) {
    return this.read().devices.map((device) => ({
      deviceId: device.deviceId,
      name: device.name,
      ...(device.platform === undefined ? {} : { platform: device.platform }),
      ...(device.model === undefined ? {} : { model: device.model }),
      scope: device.scope,
      pairedAt: device.pairedAt,
      lastSeenAt: device.lastSeenAt,
      current: device.deviceId === currentId,
    }))
  }

  /**
   * Update a device name or scope.
   * @param {string} deviceId - target device.
   * @param {{ name?: string, scope?: string }} patch - fields to change.
   * @returns {object|null} updated record, or null when absent.
   */
  update(deviceId, patch) {
    const state = this.read()
    const device = state.devices.find((item) => item.deviceId === deviceId)
    if (!device) return null
    if (patch.name !== undefined) device.name = patch.name
    if (patch.scope !== undefined) device.scope = patch.scope
    this.persist(state)
    return device
  }

  /**
   * Remove a device, invalidating its credential immediately.
   * @param {string} deviceId - target device.
   * @returns {boolean} whether a row was removed.
   */
  remove(deviceId) {
    const state = this.read()
    const next = state.devices.filter((device) => device.deviceId !== deviceId)
    if (next.length === state.devices.length) return false
    this.persist({ devices: next })
    return true
  }

  /**
   * Refresh a device's last-seen time without failing the request.
   * @param {string} deviceId - target device.
   * @returns {void}
   */
  touch(deviceId) {
    try {
      const state = this.read()
      const device = state.devices.find((item) => item.deviceId === deviceId)
      if (!device) return
      device.lastSeenAt = Date.now()
      this.persist(state)
    } catch {
      // A failed touch must not reject an otherwise authorized request.
    }
  }
}

const monoNow = () => Number(process.hrtime.bigint() / 1_000_000n)
let activeTicketMono = null
/**
 * Create a fresh one-shot pairing ticket.
 * @param {{ instanceId: string, ttlMs?: number }} input - ticket binding.
 * @returns {{ instanceId: string, ticket: string, createdAt: number, expiresAt: number }} written ticket.
 */
export function createTicket({ instanceId, ttlMs = TICKET_TTL_MS }) {
  const now = Date.now()
  const ticket = {
    instanceId,
    ticket: randomBytes(32).toString('base64url'),
    createdAt: now,
    expiresAt: now + ttlMs,
  }
  writeJsonAtomic(ticketPath(), ticket)
  activeTicketMono = { ticket: ticket.ticket, expiresAtMono: monoNow() + ttlMs }
  return ticket
}

/**
 * Read the current ticket, dropping it once expired.
 * @returns {{ instanceId: string, ticket: string, createdAt: number, expiresAt: number }|null} usable ticket.
 */
export function readTicket() {
  const path = ticketPath()
  if (!existsSync(path)) return null
  const ticket = readJson(path, null)
  if (!ticket || typeof ticket.ticket !== 'string' || typeof ticket.expiresAt !== 'number') {
    consumeTicket()
    return null
  }
  // The same process uses the host monotonic clock, so NTP/wall-clock rollback
  // cannot extend or shorten the 120s pairing window. Tickets persisted by an
  // earlier process fall back to their stored wall-clock deadline.
  if (activeTicketMono && activeTicketMono.ticket === ticket.ticket) {
    if (monoNow() > activeTicketMono.expiresAtMono) {
      consumeTicket()
      return null
    }
    return ticket
  }
  if (Date.now() > ticket.expiresAt) {
    consumeTicket()
    return null
  }
  return ticket
}

/** @returns {void} delete the ticket, if any. */
export function consumeTicket() {
  activeTicketMono = null
  try {
    unlinkSync(ticketPath())
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}
