/**
 * Partitioned device-store contract (supplement §4.9.4, M2-05).
 *
 * Rows are partitioned by `(activeEdition, instanceId)` in separate files,
 * credentials are opaque references (never plaintext fields), each partition
 * caps at 16 rows without silent eviction, files are 0600 under a 0700
 * directory, and corrupt/locked stores fail closed without overwriting data.
 * @module dsh-mobile-v1/device-store-contract
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Maximum rows per `(edition, instanceId)` partition. */
export const MAX_DEVICES_PER_INSTANCE = 16

/** Allowed editions. */
export const EDITIONS = Object.freeze(['remote', 'local'])

/** Allowed row fields (anything else is rejected). */
export const DEVICE_ROW_FIELDS = Object.freeze([
  'deviceId',
  'name',
  'scope',
  'credentialRef',
  'pinnedCaRef',
  'lastSeenAt',
  'platform',
  'model',
])

/** Allowed scopes. */
export const DEVICE_SCOPES = Object.freeze(['viewer', 'operator', 'admin'])

/** Typed store failure. */
export class DeviceStoreContractError extends Error {
  /**
   * @param {'invalid-key'|'invalid-row'|'store-full'|'not-found'|'corrupt'|'locked'} code - stable code.
   * @param {string} message - message.
   */
  constructor(code, message) {
    super(message)
    this.name = 'DeviceStoreContractError'
    this.code = code
  }
}

function validateKey(key) {
  if (!key || typeof key !== 'object') throw new DeviceStoreContractError('invalid-key', 'partition key is required')
  if (!EDITIONS.includes(key.edition)) throw new DeviceStoreContractError('invalid-key', 'edition must be remote or local')
  if (typeof key.instanceId !== 'string' || key.instanceId === '') {
    throw new DeviceStoreContractError('invalid-key', 'instanceId is required')
  }
}

function partitionFileName(key) {
  const digest = createHash('sha256').update(`${key.edition}\u0000${key.instanceId}`).digest('hex').slice(0, 32)
  return `devices-${digest}.json`
}

function validateRowInput(input, { allowDeviceId = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DeviceStoreContractError('invalid-row', 'device row must be an object')
  }
  for (const key of Object.keys(input)) {
    if (!DEVICE_ROW_FIELDS.includes(key) || (!allowDeviceId && key === 'deviceId')) {
      throw new DeviceStoreContractError('invalid-row', `unexpected device field ${key}`)
    }
  }
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    throw new DeviceStoreContractError('invalid-row', 'device name is required')
  }
  if (!DEVICE_SCOPES.includes(input.scope ?? 'viewer')) {
    throw new DeviceStoreContractError('invalid-row', 'invalid scope')
  }
  if (typeof input.credentialRef !== 'string' || input.credentialRef === '') {
    throw new DeviceStoreContractError('invalid-row', 'credentialRef must be an opaque non-empty string')
  }
  if (input.pinnedCaRef !== undefined && (typeof input.pinnedCaRef !== 'string' || input.pinnedCaRef === '')) {
    throw new DeviceStoreContractError('invalid-row', 'pinnedCaRef must be an opaque non-empty string')
  }
  if (input.lastSeenAt !== undefined && (!Number.isFinite(input.lastSeenAt) || input.lastSeenAt < 0)) {
    throw new DeviceStoreContractError('invalid-row', 'lastSeenAt must be a non-negative number')
  }
  return input
}

function readEnvelope(path, key) {
  if (!existsSync(path)) return { schema: 1, edition: key.edition, instanceId: key.instanceId, devices: [] }
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    throw new DeviceStoreContractError('corrupt', 'device store cannot be read')
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new DeviceStoreContractError('corrupt', 'device store is corrupt')
  }
  if (parsed && parsed.locked === true) throw new DeviceStoreContractError('locked', 'device store cannot be decrypted')
  if (!parsed || parsed.schema !== 1 || parsed.edition !== key.edition || parsed.instanceId !== key.instanceId || !Array.isArray(parsed.devices)) {
    throw new DeviceStoreContractError('corrupt', 'device store partition does not match key')
  }
  for (const row of parsed.devices) {
    if (!row || typeof row.deviceId !== 'string' || typeof row.name !== 'string' || !DEVICE_SCOPES.includes(row.scope)) {
      throw new DeviceStoreContractError('corrupt', 'device store contains malformed row')
    }
  }
  return parsed
}

function atomicWrite(path, value) {
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
  writeFileSync(temp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(temp, 0o600)
    renameSync(temp, path)
    chmodSync(path, 0o600)
  } catch (error) {
    try { unlinkSync(temp) } catch { /* ignore */ }
    throw error
  }
}

/**
 * Create a partitioned device store rooted at a private directory.
 * @param {{ rootDir: string, now?: () => number, idFactory?: () => string, onRemove?: (device: object) => void }} options - store options.
 * @returns {{
 *   partition: (key: object) => { key: { edition: string, instanceId: string }, path: string, list: () => object[], get: (id: string) => object|null, create: (input: object) => object, rename: (id: string, name: string) => object, setScope: (id: string, scope: string) => object, reorder: (ids: string[]) => string[], touch: (id: string, at?: number) => object, remove: (id: string) => boolean },
 *   listPartitions: () => Array<{ edition: string, instanceId: string }>,
 * }} partitioned store.
 */
export function createPartitionedDeviceStore(options = {}) {
  if (typeof options.rootDir !== 'string' || options.rootDir === '') {
    throw new DeviceStoreContractError('invalid-key', 'rootDir is required')
  }
  const now = options.now ?? Date.now
  const idFactory = options.idFactory ?? (() => `dev_${randomUUID().replace(/-/g, '').slice(0, 16)}`)
  const onRemove = typeof options.onRemove === 'function' ? options.onRemove : () => {}
  mkdirSync(options.rootDir, { recursive: true, mode: 0o700 })
  chmodSync(options.rootDir, 0o700)

  function partition(key) {
    validateKey(key)
    const path = join(options.rootDir, partitionFileName(key))
    const read = () => readEnvelope(path, key)
    const write = (state) => {
      mkdirSync(options.rootDir, { recursive: true, mode: 0o700 })
      chmodSync(options.rootDir, 0o700)
      atomicWrite(path, state)
    }
    const find = (state, deviceId) => {
      const index = state.devices.findIndex((row) => row.deviceId === deviceId)
      if (index === -1) throw new DeviceStoreContractError('not-found', 'device not found in this partition')
      return { index, row: state.devices[index] }
    }
    return {
      key: { edition: key.edition, instanceId: key.instanceId },
      path,
      list() {
        return read().devices.map((row) => ({ ...row }))
      },
      get(deviceId) {
        const found = read().devices.find((row) => row.deviceId === deviceId)
        return found ? { ...found } : null
      },
      create(input) {
        const state = read()
        if (state.devices.length >= MAX_DEVICES_PER_INSTANCE) {
          throw new DeviceStoreContractError('store-full', 'device limit reached for this host; revoke a device first')
        }
        const row = validateRowInput(input ?? {})
        const record = {
          deviceId: idFactory(),
          name: row.name.trim(),
          scope: row.scope ?? 'viewer',
          credentialRef: row.credentialRef,
          ...(row.pinnedCaRef === undefined ? {} : { pinnedCaRef: row.pinnedCaRef }),
          lastSeenAt: row.lastSeenAt ?? now(),
          ...(row.platform === undefined ? {} : { platform: row.platform }),
          ...(row.model === undefined ? {} : { model: row.model }),
        }
        if (state.devices.some((existing) => existing.deviceId === record.deviceId)) {
          throw new DeviceStoreContractError('invalid-row', 'device id collision')
        }
        state.devices.push(record)
        write(state)
        return { ...record }
      },
      rename(deviceId, name) {
        if (typeof name !== 'string' || name.trim() === '') {
          throw new DeviceStoreContractError('invalid-row', 'device name is required')
        }
        const state = read()
        const { row } = find(state, deviceId)
        row.name = name.trim()
        write(state)
        return { ...row }
      },
      setScope(deviceId, scope) {
        if (!DEVICE_SCOPES.includes(scope)) throw new DeviceStoreContractError('invalid-row', 'invalid scope')
        const state = read()
        const { row } = find(state, deviceId)
        row.scope = scope
        write(state)
        return { ...row }
      },
      reorder(ids) {
        const state = read()
        if (!Array.isArray(ids) || ids.length !== state.devices.length) {
          throw new DeviceStoreContractError('invalid-row', 'reorder must list every device once')
        }
        const unique = new Set(ids)
        if (unique.size !== ids.length || ids.some((id) => !state.devices.some((row) => row.deviceId === id))) {
          throw new DeviceStoreContractError('invalid-row', 'reorder must list every device once')
        }
        const byId = new Map(state.devices.map((row) => [row.deviceId, row]))
        state.devices = ids.map((id) => byId.get(id))
        write(state)
        return [...ids]
      },
      touch(deviceId, at = now()) {
        const state = read()
        const { row } = find(state, deviceId)
        row.lastSeenAt = at
        write(state)
        return { ...row }
      },
      remove(deviceId) {
        const state = read()
        const index = state.devices.findIndex((row) => row.deviceId === deviceId)
        if (index === -1) return false
        const [removed] = state.devices.splice(index, 1)
        write(state)
        onRemove({ ...removed, key: { edition: key.edition, instanceId: key.instanceId } })
        return true
      },
    }
  }

  function listPartitions() {
    const entries = existsSync(options.rootDir) ? readdirSync(options.rootDir) : []
    const output = []
    for (const name of entries) {
      if (!/^devices-[0-9a-f]{32}\.json$/.test(name)) continue
      const raw = readFileSync(join(options.rootDir, name), 'utf8')
      let parsed
      try { parsed = JSON.parse(raw) } catch { throw new DeviceStoreContractError('corrupt', 'device store is corrupt') }
      if (!parsed || parsed.schema !== 1 || !EDITIONS.includes(parsed.edition) || typeof parsed.instanceId !== 'string') {
        throw new DeviceStoreContractError('corrupt', 'device store is corrupt')
      }
      output.push({ edition: parsed.edition, instanceId: parsed.instanceId })
    }
    return output
  }

  return { partition, listPartitions }
}
