import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  DEVICE_ROW_FIELDS,
  MAX_DEVICES_PER_INSTANCE,
  createPartitionedDeviceStore,
} from '../../lib/mobile-v1/device-store-contract.js'

function tempRoot() {
  return mkdtempSync(join(tmpdir(), 'dsh-device-store-'))
}

test('double-key partitions isolate remote and local with same instanceId', () => {
  const root = tempRoot()
  const store = createPartitionedDeviceStore({ rootDir: root, now: () => 100 })
  const remote = store.partition({ edition: 'remote', instanceId: 'same' })
  const local = store.partition({ edition: 'local', instanceId: 'same' })
  const row = remote.create({ name: 'Phone', scope: 'viewer', credentialRef: 'ref-1', pinnedCaRef: 'ca-1' })
  assert.equal(remote.list().length, 1)
  assert.equal(local.list().length, 0)
  assert.equal(local.create({ name: 'Local', scope: 'admin', credentialRef: 'ref-2' }).deviceId.startsWith('dev_'), true)
  assert.equal(store.listPartitions().length, 2)
  assert.deepEqual(Object.keys(row).sort(), ['credentialRef', 'deviceId', 'lastSeenAt', 'name', 'pinnedCaRef', 'scope'])
  assert.throws(() => store.partition({ edition: 'other', instanceId: 'same' }), /edition/)
  assert.throws(() => store.partition({ edition: 'remote', instanceId: '' }), /instanceId/)
})

test('device rows reject raw secrets and unknown fields', () => {
  const root = tempRoot()
  const part = createPartitionedDeviceStore({ rootDir: root }).partition({ edition: 'remote', instanceId: 'i1' })
  assert.throws(() => part.create({ name: 'P', credentialRef: 'r', token: 'x' }), /unexpected device field/)
  assert.throws(() => part.create({ name: 'P' }), /credentialRef/)
  assert.throws(() => part.create({ name: 'P', credentialRef: 'r', scope: 'owner' }), /invalid scope/)
  assert.throws(() => part.create({ name: '', credentialRef: 'r' }), /name/)
  assert.equal(Object.isFrozen(DEVICE_ROW_FIELDS), true)
})

test('per-instance cap is 16 and never silently evicts', () => {
  const root = tempRoot()
  const part = createPartitionedDeviceStore({ rootDir: root, idFactory: (() => { let i = 0; return () => `dev_${++i}` })() }).partition({ edition: 'remote', instanceId: 'i1' })
  for (let i = 0; i < MAX_DEVICES_PER_INSTANCE; i += 1) {
    part.create({ name: `D${i}`, credentialRef: `r${i}` })
  }
  assert.equal(part.list().length, MAX_DEVICES_PER_INSTANCE)
  assert.throws(() => part.create({ name: 'overflow', credentialRef: 'x' }), /device limit/)
  assert.equal(part.list().length, MAX_DEVICES_PER_INSTANCE)
})

test('rename, scope, reorder and touch keep ids; remove invokes revoke hook', () => {
  const root = tempRoot()
  let removed = null
  let now = 10
  const store = createPartitionedDeviceStore({
    rootDir: root,
    now: () => now,
    idFactory: (() => { let i = 0; return () => `dev_${++i}` })(),
    onRemove: (row) => { removed = row },
  })
  const part = store.partition({ edition: 'remote', instanceId: 'i1' })
  const a = part.create({ name: 'A', credentialRef: 'ra' })
  const b = part.create({ name: 'B', credentialRef: 'rb' })
  assert.equal(part.rename(a.deviceId, 'Renamed').name, 'Renamed')
  assert.equal(part.setScope(a.deviceId, 'admin').scope, 'admin')
  assert.deepEqual(part.reorder([b.deviceId, a.deviceId]), [b.deviceId, a.deviceId])
  assert.equal(part.list()[0].deviceId, b.deviceId)
  now = 99
  assert.equal(part.touch(a.deviceId).lastSeenAt, 99)
  assert.throws(() => part.reorder([a.deviceId]), /every device once/)
  assert.equal(part.remove(a.deviceId), true)
  assert.equal(part.remove(a.deviceId), false)
  assert.equal(removed.deviceId, a.deviceId)
  assert.equal(removed.key.instanceId, 'i1')
  assert.equal(part.get(a.deviceId), null)
})

test('store files are 0600 under 0700 dir and corrupt/locked store fails without overwrite', () => {
  const root = tempRoot()
  const store = createPartitionedDeviceStore({ rootDir: root })
  const part = store.partition({ edition: 'remote', instanceId: 'i1' })
  part.create({ name: 'A', credentialRef: 'ra' })
  assert.equal(statSync(root).mode & 0o777, 0o700)
  assert.equal(statSync(part.path).mode & 0o777, 0o600)
  const original = readFileSync(part.path, 'utf8')

  writeFileSync(part.path, '{broken')
  assert.throws(() => part.list(), /corrupt/)
  assert.throws(() => part.create({ name: 'B', credentialRef: 'rb' }), /corrupt/)
  assert.equal(readFileSync(part.path, 'utf8'), '{broken')
  assert.equal(original.includes('credentialRef'), true)

  writeFileSync(part.path, JSON.stringify({ locked: true }))
  assert.throws(() => part.list(), /cannot be decrypted/)
  assert.throws(() => part.create({ name: 'B', credentialRef: 'rb' }), /cannot be decrypted/)
  assert.equal(JSON.parse(readFileSync(part.path, 'utf8')).locked, true)
})
