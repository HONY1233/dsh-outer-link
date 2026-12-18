import assert from 'node:assert/strict'
import test from 'node:test'

import { createPushHealth, PUSH_CHANNELS } from '../../lib/mobile-v1/push-health.js'

test('push health tracks six channels, degrades on failures and refetches once when all are down', async () => {
  let clock = 1_000_000
  const probes = []
  const health = createPushHealth({
    now: () => clock,
    minIntervalMs: 5 * 60 * 1000,
    probe: async (channel) => {
      probes.push(channel)
      return channel === 'lan' ? { ok: true } : { ok: false, errorCode: 'unreachable' }
    },
  })
  assert.equal(PUSH_CHANNELS.length, 6)
  assert.equal(health.status().allDown, false)
  assert.equal(health.dueChannels().length, 6)
  const first = await health.probeDue()
  assert.equal(first.probed.length, 6)
  assert.equal(first.status.lastSuccessChannel, 'lan')
  assert.equal(first.status.allDown, false)
  assert.equal(health.dueChannels().length, 0)
  assert.deepEqual(await health.probeDue(), { probed: [], status: first.status })

  // A failure after a success is degraded, not immediately all-down.
  health.record('lan', false, { errorCode: 'timeout' })
  const degraded = health.status()
  assert.equal(degraded.channels.find((row) => row.channel === 'lan').state, 'degraded')
  assert.equal(degraded.allDown, true)
  assert.deepEqual(health.foregroundResume(), { refetchAll: true, lastSuccessChannel: 'lan' })
  assert.equal(health.foregroundResume().refetchAll, false)

  clock += 5 * 60 * 1000 + 1
  assert.equal(health.dueChannels().length, 6)
  const second = await health.probeDue()
  assert.equal(second.probed.length, 6)
  assert.equal(second.status.channels.find((row) => row.channel === 'lan').state, 'healthy')
  assert.equal(second.status.allDown, false)
  assert.equal(probes.length, 12)
})

test('notification payload redacts secrets, keeps dedup priority and scopes caseId to releaseId', () => {
  const health = createPushHealth()
  const withSeq = health.notificationPayload({
    title: 'Approval Bearer SECRET',
    body: 'ticket dshpair://pair?ticket=SECRET&token=SECRET',
    eventSeq: 42,
    rpcId: 'rpc-1',
    gatewaySeq: 7,
    releaseId: 'rel-9',
    edition: 'local',
    instanceId: 'instance-abcdefgh',
    sessionId: 's1',
    caseId: 'case-1',
  })
  assert.equal(withSeq.dedupKey, 'seq:42')
  assert.equal(withSeq.data.caseId, 'rel-9:case-1')
  assert.equal(withSeq.data.instanceShort, 'instance')
  assert.equal(withSeq.data.edition, 'local')
  const serialized = JSON.stringify(withSeq)
  assert.ok(!serialized.includes('SECRET'))
  assert.ok(serialized.includes('[redacted]'))

  const rpc = health.notificationPayload({ rpcId: 'rpc-2', gatewaySeq: 9, releaseId: 'rel-9', sessionId: 's1' })
  assert.equal(rpc.dedupKey, 'rpc:rpc-2')
  const gateway = health.notificationPayload({ gatewaySeq: 9, releaseId: 'rel-9', sessionId: 's1' })
  assert.equal(gateway.dedupKey, 'gateway:9')
  assert.equal(gateway.data.caseId, 'rel-9:remote::s1')
})
