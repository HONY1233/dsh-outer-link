import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-device-crypto-'))
const {
  DeviceStore,
  devicesPath,
  gatewayDir,
} = await import('../../lib/mobile-v1/store.js')
const {
  DEVICE_STORE_KEY_FILE,
  deviceStoreKeyPath,
} = await import('../../lib/mobile-v1/device-crypto.js')

function cleanPartition() {
  for (const file of [devicesPath(), deviceStoreKeyPath(devicesPath())]) {
    if (existsSync(file)) unlinkSync(file)
  }
}

test('device secrets are encrypted at rest and returned only in memory', () => {
  cleanPartition()
  const store = new DeviceStore()
  const record = store.create({
    name: 'Pixel',
    keyId: 'crypto-key-1',
    deviceKey: 'crypto-device-key-1',
    credential: 'crypto-credential-1',
    credentialRef: 'cred://provider/ref-1',
    pinnedCaRef: 'ca://test/ref-1',
    tlsPin: 'sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    scope: 'operator',
  })
  const raw = readFileSync(devicesPath(), 'utf8')
  assert.ok(!raw.includes('crypto-device-key-1'))
  assert.ok(!raw.includes('cred://provider/ref-1'))
  assert.ok(!raw.includes('ca://test/ref-1'))
  assert.ok(!raw.includes('sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='))
  const envelope = JSON.parse(raw)
  assert.equal(envelope.devices.length, 1)
  assert.equal(typeof envelope.devices[0].deviceKeyEnc, 'string')
  assert.equal(typeof envelope.devices[0].credentialRefEnc, 'string')
  assert.equal(typeof envelope.devices[0].pinnedCaRefEnc, 'string')
  assert.equal(typeof envelope.devices[0].tlsPinEnc, 'string')
  assert.equal(envelope.devices[0].deviceKey, undefined)
  assert.equal(statSync(deviceStoreKeyPath(devicesPath())).mode & 0o777, 0o600)
  assert.equal(statSync(gatewayDir()).mode & 0o777, 0o700)

  const loaded = store.findByCredential('crypto-credential-1')
  assert.equal(loaded.deviceId, record.deviceId)
  assert.equal(loaded.deviceKey, 'crypto-device-key-1')
  assert.equal(loaded.credentialRef, 'cred://provider/ref-1')
  assert.equal(loaded.pinnedCaRef, 'ca://test/ref-1')
  assert.equal(loaded.tlsPin, 'sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
  assert.equal(store.findByKeyId('crypto-key-1').deviceKey, 'crypto-device-key-1')
  assert.equal(JSON.stringify(store.list()).includes('crypto-device-key-1'), false)

  store.update(record.deviceId, { name: 'Renamed' })
  assert.equal(store.findByKeyId('crypto-key-1').deviceKey, 'crypto-device-key-1')
  assert.ok(!readFileSync(devicesPath(), 'utf8').includes('crypto-device-key-1'))
  cleanPartition()
})

test('missing, corrupt or swapped keys fail closed without overwriting data', () => {
  cleanPartition()
  const store = new DeviceStore()
  store.create({
    name: 'First', keyId: 'key-a', deviceKey: 'secret-key-a', credential: 'cred-a',
  })
  store.create({
    name: 'Second', keyId: 'key-b', deviceKey: 'secret-key-b', credential: 'cred-b',
  })
  const original = readFileSync(devicesPath(), 'utf8')
  const keyPath = deviceStoreKeyPath(devicesPath())

  // Wrong key file beside the same ciphertext.
  const backup = readFileSync(keyPath)
  writeFileSync(keyPath, JSON.stringify({ schema: 1, key: Buffer.alloc(32, 7).toString('base64url') }), { mode: 0o600 })
  assert.throws(() => store.list(), /cannot be decrypted/)
  assert.throws(() => store.create({ name: 'Nope', keyId: 'key-c', deviceKey: 'k', credential: 'c' }), /cannot be decrypted/)
  assert.equal(readFileSync(devicesPath(), 'utf8'), original)

  // Missing key and malformed key both lock the store.
  unlinkSync(keyPath)
  assert.throws(() => store.findByCredential('cred-a'), /cannot be decrypted/)
  writeFileSync(keyPath, '{broken', { mode: 0o600 })
  assert.throws(() => store.list(), /cannot be decrypted/)
  writeFileSync(keyPath, backup, { mode: 0o600 })

  // Swapping ciphertext between rows breaks AAD binding.
  const envelope = JSON.parse(original)
  const swapped = JSON.parse(original)
  swapped.devices[0].deviceKeyEnc = envelope.devices[1].deviceKeyEnc
  writeFileSync(devicesPath(), JSON.stringify(swapped))
  assert.throws(() => store.findByCredential('cred-a'), /cannot be decrypted/)
  assert.throws(() => store.create({ name: 'Nope2', keyId: 'key-d', deviceKey: 'k', credential: 'c' }), /cannot be decrypted/)

  // Swapping ciphertext across different secret fields in one row also fails.
  const swappedFields = JSON.parse(original)
  swappedFields.devices[0].credentialRefEnc = swappedFields.devices[0].deviceKeyEnc
  writeFileSync(devicesPath(), JSON.stringify(swappedFields))
  assert.throws(() => store.list(), /cannot be decrypted/)
  assert.ok(!readFileSync(devicesPath(), 'utf8').includes('secret-key-a'))
  cleanPartition()
})

test('legacy plaintext rows are readable and upgraded on next write', () => {
  cleanPartition()
  const dir = gatewayDir()
  const path = devicesPath()
  writeFileSync(path, `${JSON.stringify({
    schema: 1,
    edition: 'remote',
    instanceId: 'default',
    devices: [{
      deviceId: 'dev_aaaaaaaaaaaaaaaa',
      name: 'Legacy',
      scope: 'operator',
      keyId: 'legacy-key',
      deviceKey: 'legacy-plaintext-key',
      credentialHash: 'a'.repeat(64),
      credentialExpiresAt: Date.now() + 60_000,
      pairedAt: 1,
      lastSeenAt: 2,
    }],
  })}\n`, { mode: 0o600 })
  // Key file is not created merely by reading legacy rows.
  assert.equal(existsSync(deviceStoreKeyPath(path)), false)
  const store = new DeviceStore()
  assert.equal(store.findByKeyId('legacy-key').deviceKey, 'legacy-plaintext-key')
  assert.equal(existsSync(deviceStoreKeyPath(path)), false)

  store.touch('dev_aaaaaaaaaaaaaaaa')
  const raw = readFileSync(path, 'utf8')
  assert.ok(!raw.includes('legacy-plaintext-key'))
  assert.equal(typeof JSON.parse(raw).devices[0].deviceKeyEnc, 'string')
  assert.equal(store.findByKeyId('legacy-key').deviceKey, 'legacy-plaintext-key')
  assert.equal(existsSync(deviceStoreKeyPath(path)), true)
  assert.equal(statSync(join(dir, DEVICE_STORE_KEY_FILE)).mode & 0o777, 0o600)
  cleanPartition()
})

test('raw path stores also encrypt secrets and key permissions are enforced', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-raw-store-'))
  const path = join(dir, 'devices.json')
  const store = new DeviceStore(path)
  store.create({ name: 'Raw', keyId: 'raw-key', deviceKey: 'raw-secret-key', credential: 'raw-cred' })
  const raw = readFileSync(path, 'utf8')
  assert.ok(!raw.includes('raw-secret-key'))
  assert.equal(typeof JSON.parse(raw).devices[0].deviceKeyEnc, 'string')
  assert.equal(store.findByKeyId('raw-key').deviceKey, 'raw-secret-key')
  const keyPath = deviceStoreKeyPath(path)
  assert.equal(statSync(keyPath).mode & 0o777, 0o600)
  chmodSync(keyPath, 0o644)
  assert.throws(() => store.list(), /cannot be decrypted/)
})
