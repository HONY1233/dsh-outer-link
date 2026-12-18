import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-hardening-'))
const {
  DeviceStore,
  MAX_DEVICES_PER_INSTANCE,
  consumeTicket,
  devicesPath,
  gatewayDir,
  readTicket,
} = await import('../../lib/mobile-v1/store.js')
const { buildPairUri, issuePairing, revokePairing } = await import('../../lib/mobile-v1/pairing.js')

test('device store files are 0600 under 0700 and locked/corrupt stores fail without overwrite', () => {
  const store = new DeviceStore()
  store.create({ name: 'Pixel', keyId: 'k1', deviceKey: 'd1', credential: 'c1', scope: 'viewer' })
  assert.equal(statSync(gatewayDir()).mode & 0o777, 0o700)
  assert.equal(statSync(devicesPath()).mode & 0o777, 0o600)

  const original = readFileSync(devicesPath(), 'utf8')
  writeFileSync(devicesPath(), '{broken')
  assert.throws(() => store.list(), /malformed device store|cannot read/)
  assert.equal(readFileSync(devicesPath(), 'utf8'), '{broken')

  writeFileSync(devicesPath(), JSON.stringify({ locked: true, devices: [] }))
  assert.throws(() => store.list(), /cannot be decrypted/)
  assert.throws(() => store.create({ name: 'B', keyId: 'k2', deviceKey: 'd2', credential: 'c2' }), /cannot be decrypted/)
  assert.equal(JSON.parse(readFileSync(devicesPath(), 'utf8')).locked, true)
  writeFileSync(devicesPath(), original)
})

test('per-instance device cap is 16 and never evicts silently', () => {
  const store = new DeviceStore()
  store.read()
  // Reset to a clean store for this test.
  writeFileSync(devicesPath(), JSON.stringify({ version: 1, devices: [] }))
  for (let i = 0; i < MAX_DEVICES_PER_INSTANCE; i += 1) {
    store.create({ name: `D${i}`, keyId: `cap-${i}`, deviceKey: `dk-${i}`, credential: `cred-${i}`, scope: 'viewer' })
  }
  assert.equal(store.read().devices.length, MAX_DEVICES_PER_INSTANCE)
  assert.throws(() => store.create({ name: 'overflow', keyId: 'cap-over', deviceKey: 'dk-over', credential: 'cred-over' }), /device limit/)
  assert.equal(store.read().devices.length, MAX_DEVICES_PER_INSTANCE)
  writeFileSync(devicesPath(), JSON.stringify({ version: 1, devices: [] }))
})

test('pairing URI excludes rotated/credential URLs and ticket expiry is monotonic', () => {
  const uri = buildPairUri({
    instanceId: 'i1',
    ticket: 't1',
    urls: [
      'http://127.0.0.1:3090',
      { url: 'https://rot.example', rotates: true },
      'https://u:p@bad.example',
      'https://bad.example/?token=x',
    ],
  })
  const payload = JSON.parse(Buffer.from(uri.split('data=')[1], 'base64url').toString('utf8'))
  assert.equal(payload.proto, 1)
  assert.deepEqual(payload.urls, ['http://127.0.0.1:3090'])

  const realNow = Date.now
  try {
    const issued = issuePairing({ instanceId: 'i1', urls: ['http://127.0.0.1:3090'], ttlMs: 120_000 })
    assert.ok(issued.ticket)
    // A wall-clock jump must not extend or expire the monotonic window.
    Date.now = () => realNow() + 24 * 60 * 60 * 1000
    assert.equal(readTicket()?.ticket, issued.ticket)
    Date.now = () => realNow() - 24 * 60 * 60 * 1000
    assert.equal(readTicket()?.ticket, issued.ticket)
  } finally {
    Date.now = realNow
    consumeTicket()
  }
})

test('short monotonic ticket expiry and explicit revoke invalidate unused tickets', async () => {
  const issued = issuePairing({ instanceId: 'i1', urls: [], ttlMs: 15 })
  assert.equal(readTicket()?.ticket, issued.ticket)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(readTicket(), null)

  issuePairing({ instanceId: 'i1', urls: [] })
  assert.ok(readTicket())
  revokePairing()
  assert.equal(readTicket(), null)
})

test('actual DeviceStore isolates remote and local partitions for the same instanceId', () => {
  const remotePath = devicesPath({ edition: 'remote', instanceId: 'same-inst' })
  const localPath = devicesPath({ edition: 'local', instanceId: 'same-inst' })
  assert.notEqual(remotePath, localPath)
  assert.equal(new DeviceStore().path, devicesPath())

  const remote = new DeviceStore({ edition: 'remote', instanceId: 'same-inst' })
  const local = new DeviceStore({ edition: 'local', instanceId: 'same-inst' })
  const record = remote.create({
    name: 'Remote Phone',
    keyId: 'part-key-1',
    deviceKey: 'part-device-key-1',
    credential: 'part-credential-1',
    scope: 'operator',
  })
  assert.equal(remote.findByKeyId('part-key-1').deviceId, record.deviceId)
  assert.equal(local.findByKeyId('part-key-1'), null)
  const remoteEnvelope = JSON.parse(readFileSync(remotePath, 'utf8'))
  assert.equal(remoteEnvelope.schema, 1)
  assert.equal(remoteEnvelope.edition, 'remote')
  assert.equal(remoteEnvelope.instanceId, 'same-inst')
  assert.equal(remoteEnvelope.devices.length, 1)

  local.create({
    name: 'Local Phone',
    keyId: 'part-key-2',
    deviceKey: 'part-device-key-2',
    credential: 'part-credential-2',
    scope: 'viewer',
  })
  assert.equal(local.list().length, 1)
  assert.equal(remote.list().length, 1)

  // A partition file copied under the wrong key must fail closed, not merge.
  writeFileSync(localPath, JSON.stringify(remoteEnvelope))
  assert.throws(() => local.list(), /partition does not match key/)
})
