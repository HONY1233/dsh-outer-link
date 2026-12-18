/**
 * At-rest encryption for host-side device-store secret fields (M2-05).
 *
 * The device store keeps identity metadata in clear JSON so partition/key
 * validation can fail closed, while secret fields (`deviceKey`,
 * `credentialRef`, `pinnedCaRef`, `tlsPin`) are sealed with AES-256-GCM under
 * an owner-only key file beside the partition files. Ciphertext is bound via
 * AAD to the partition context, device id and field name, preventing row or
 * field swaps. Missing/corrupt keys and tampered ciphertext raise a locked
 * error and never overwrite data. Legacy plaintext rows remain readable and
 * are encrypted on the next write.
 * @module dsh-mobile-v1/device-crypto
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Secret row fields encrypted at rest. */
export const DEVICE_SECRET_FIELDS = Object.freeze([
  'deviceKey',
  'credentialRef',
  'pinnedCaRef',
  'tlsPin',
])

/** Suffix used for encrypted field storage. */
export const ENCRYPTED_FIELD_SUFFIX = 'Enc'

/** Owner-only key file name next to device partition files. */
export const DEVICE_STORE_KEY_FILE = 'device-store.key'

const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16

/** Resolve the key path for a device store file. */
export function deviceStoreKeyPath(storePath) {
  if (typeof storePath !== 'string' || storePath === '') throw new Error('dsh-mobile-v1: device store path required')
  return join(dirname(storePath), DEVICE_STORE_KEY_FILE)
}

function lockedError(storePath) {
  return new Error(`dsh-mobile-v1: device store cannot be decrypted at ${storePath}`)
}

function loadKey(storePath) {
  const path = deviceStoreKeyPath(storePath)
  if (!existsSync(path)) return null
  try {
    if (process.platform !== 'win32') {
      const mode = statSync(path).mode & 0o777
      if ((mode & 0o077) !== 0) throw new Error('key file is not owner-only')
    }
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (!parsed || parsed.schema !== 1 || typeof parsed.key !== 'string' || parsed.key === '') throw new Error('malformed key file')
    const key = Buffer.from(parsed.key, 'base64url')
    if (key.length !== KEY_BYTES) throw new Error('malformed key length')
    return key
  } catch {
    throw lockedError(storePath)
  }
}

function loadOrCreateKey(storePath) {
  const existing = loadKey(storePath)
  if (existing !== null) return existing
  const path = deviceStoreKeyPath(storePath)
  const dir = dirname(path)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') chmodSync(dir, 0o700)
  const key = randomBytes(KEY_BYTES)
  const temp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(temp, `${JSON.stringify({ schema: 1, key: key.toString('base64url') })}\n`, { mode: 0o600 })
  try {
    if (process.platform !== 'win32') chmodSync(temp, 0o600)
    renameSync(temp, path)
    if (process.platform !== 'win32') chmodSync(path, 0o600)
  } catch (error) {
    try { unlinkSync(temp) } catch { /* ignore */ }
    throw error
  }
  return key
}

function aadFor(context, deviceId, field) {
  return Buffer.from(`dsh-mobile-v1:device-store:v1|${context}|${deviceId}|${field}`, 'utf8')
}

function encryptSecret(value, key, context, deviceId, field) {
  if (typeof value !== 'string' || value === '') throw new Error('dsh-mobile-v1: device secret field must be a non-empty string')
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aadFor(context, deviceId, field))
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${body.toString('base64url')}`
}

function decryptSecret(payload, key, context, deviceId, field) {
  if (typeof payload !== 'string') throw new Error('malformed ciphertext')
  const parts = payload.split('.')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('malformed ciphertext')
  const iv = Buffer.from(parts[1], 'base64url')
  const tag = Buffer.from(parts[2], 'base64url')
  const body = Buffer.from(parts[3], 'base64url')
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('malformed ciphertext')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAAD(aadFor(context, deviceId, field))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
}

/**
 * Decode secret fields from persisted rows. Rows without encrypted fields keep
 * legacy plaintext behavior; any encrypted field requires a valid key and
 * authentic ciphertext or the whole store fails closed as locked.
 * @param {object[]} rows - parsed rows from disk.
 * @param {string} storePath - partition file path (locates key).
 * @param {string} context - partition AAD context.
 * @returns {object[]} rows with plaintext secret fields in memory only.
 */
export function decodeDeviceRowsFromRead(rows, storePath, context) {
  if (!Array.isArray(rows)) throw new Error('dsh-mobile-v1: malformed device store')
  const needsKey = rows.some((row) => row && typeof row === 'object'
    && DEVICE_SECRET_FIELDS.some((field) => Object.prototype.hasOwnProperty.call(row, `${field}${ENCRYPTED_FIELD_SUFFIX}`)))
  if (!needsKey) return rows.map((row) => ({ ...row }))
  const key = loadKey(storePath)
  if (key === null) throw lockedError(storePath)
  return rows.map((row) => {
    const out = { ...row }
    for (const field of DEVICE_SECRET_FIELDS) {
      const encName = `${field}${ENCRYPTED_FIELD_SUFFIX}`
      const hasPlain = Object.prototype.hasOwnProperty.call(out, field)
      const hasEnc = Object.prototype.hasOwnProperty.call(out, encName)
      if (hasPlain && hasEnc) throw lockedError(storePath)
      if (!hasEnc) continue
      try {
        out[field] = decryptSecret(out[encName], key, context, out.deviceId, field)
      } catch {
        throw lockedError(storePath)
      }
      delete out[encName]
    }
    return out
  })
}

/**
 * Encode secret fields before persistence. A key is created lazily only when
 * there is at least one secret field to encrypt.
 * @param {object[]} rows - in-memory rows.
 * @param {string} storePath - partition file path (locates key).
 * @param {string} context - partition AAD context.
 * @returns {object[]} rows safe to write to disk.
 */
export function encodeDeviceRowsForWrite(rows, storePath, context) {
  if (!Array.isArray(rows)) throw new Error('dsh-mobile-v1: malformed device store')
  let key = null
  const keyFor = () => {
    if (key === null) key = loadOrCreateKey(storePath)
    return key
  }
  return rows.map((row) => {
    if (!row || typeof row !== 'object') throw new Error('dsh-mobile-v1: malformed device row')
    const out = { ...row }
    for (const field of DEVICE_SECRET_FIELDS) {
      const encName = `${field}${ENCRYPTED_FIELD_SUFFIX}`
      const hasPlain = Object.prototype.hasOwnProperty.call(out, field)
      const hasEnc = Object.prototype.hasOwnProperty.call(out, encName)
      if (hasPlain && hasEnc) throw new Error('dsh-mobile-v1: device row mixes plaintext and encrypted secret fields')
      if (hasEnc) {
        // Already-encoded rows are not double encrypted; callers normally pass
        // rows decoded by `read()`, but explicit paths may pass through.
        if (typeof out[encName] !== 'string' || out[encName] === '') throw new Error('dsh-mobile-v1: malformed encrypted device field')
        continue
      }
      if (!hasPlain) continue
      out[encName] = encryptSecret(out[field], keyFor(), context, out.deviceId, field)
      delete out[field]
    }
    return out
  })
}
