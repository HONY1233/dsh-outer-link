/**
 * Durable gateway state: paired devices and the one-shot pairing ticket.
 *
 * Both files live under `<DSH_HOME>/storages/dsh-mobile-gateway/`, next to the
 * plugin's other state, and are written atomically. Credentials are stored as
 * SHA-256 hashes; the device key is retained because every request signature
 * is verified with it.
 * @module dsh-mobile-gateway/store
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Device scopes, weakest first. */
export const SCOPES = Object.freeze(['viewer', 'operator', 'admin'])
const RANK = Object.freeze({ viewer: 0, operator: 1, admin: 2 })

/** Credential lifetime handed to the device at pairing time. */
export const CREDENTIAL_TTL_MS = 365 * 24 * 60 * 60 * 1000
/** Pairing ticket lifetime; matches the documented 120s. */
export const TICKET_TTL_MS = 120_000

/**
 * Resolve the Harness home the same way the rest of DeepSeek Harness does.
 * @returns {string} absolute home path.
 */
export function dshHome() {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh')
}

/** @returns {string} directory holding gateway state. */
export function gatewayDir() {
  return join(dshHome(), 'storages', 'dsh-mobile-gateway')
}

/** @returns {string} device store path. */
export function devicesPath() {
  return join(gatewayDir(), 'devices.json')
}

/** @returns {string} pairing ticket path. */
export function ticketPath() {
  return join(gatewayDir(), 'pairing.json')
}

/** @returns {string} persisted auto-generated host identity path. */
export function instancePath() {
  return join(gatewayDir(), 'instance.json')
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
    throw new Error(`dsh-mobile-gateway: cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Write a JSON file atomically.
 * @param {string} path - destination.
 * @param {unknown} value - JSON-serializable value.
 * @returns {void}
 */
function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, path)
}

/** @returns {{ version: 1, devices: object[] }} empty state. */
function emptyDevices() {
  return { version: 1, devices: [] }
}

/**
 * Read the auto-generated instance id persisted across restarts.
 *
 * Explicit `instanceId` configuration never reads or writes this file.
 * @returns {string|null} stored id, or null before the first generated id.
 */
export function readPersistedInstanceId() {
  const path = instancePath()
  if (!existsSync(path)) return null
  const state = readJson(path, null)
  if (!state || typeof state !== 'object' || typeof state.instanceId !== 'string' || state.instanceId === '') {
    throw new Error(`dsh-mobile-gateway: malformed instance store at ${path}`)
  }
  return state.instanceId
}

/**
 * Persist an auto-generated instance id atomically (0600).
 * @param {string} instanceId - generated host identity.
 * @returns {void}
 */
export function writePersistedInstanceId(instanceId) {
  writeJsonAtomic(instancePath(), { version: 1, instanceId, createdAt: Date.now() })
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
  /** @param {string} [path] - store path, defaulting to the gateway state directory. */
  constructor(path = devicesPath()) {
    this.path = path
  }

  /** @returns {{ version: 1, devices: object[] }} current state. */
  read() {
    const state = readJson(this.path, emptyDevices())
    if (!state || typeof state !== 'object' || !Array.isArray(state.devices)) {
      throw new Error(`dsh-mobile-gateway: malformed device store at ${this.path}`)
    }
    return state
  }

  /**
   * Create and persist a paired device.
   * @param {{ name: string, platform?: string, model?: string, scope?: string, keyId: string, deviceKey: string, credential: string }} input - pairing result.
   * @returns {object} persisted record.
   */
  create(input) {
    const state = this.read()
    if (state.devices.some((device) => device.keyId === input.keyId)) {
      throw new Error('dsh-mobile-gateway: device key already paired')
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
      credentialHash: hashCredential(input.credential),
      credentialExpiresAt: now + CREDENTIAL_TTL_MS,
      pairedAt: now,
      lastSeenAt: now,
    }
    state.devices.push(record)
    writeJsonAtomic(this.path, state)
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
    writeJsonAtomic(this.path, state)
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
    writeJsonAtomic(this.path, { ...state, devices: next })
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
      writeJsonAtomic(this.path, state)
    } catch {
      // A failed touch must not reject an otherwise authorized request.
    }
  }
}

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
  if (Date.now() > ticket.expiresAt) {
    consumeTicket()
    return null
  }
  return ticket
}

/** @returns {void} delete the ticket, if any. */
export function consumeTicket() {
  try {
    unlinkSync(ticketPath())
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}
