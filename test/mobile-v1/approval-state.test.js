import test from 'node:test'
import assert from 'node:assert/strict'

import {
  APPROVAL_FRAME_TYPES,
  createApprovalBroker,
  createSessionQueue,
} from '../../lib/mobile-v1/approval-state.js'

test('approval pending counts exclude questions and resolved converges all devices', () => {
  const frames = []
  let now = 100
  const broker = createApprovalBroker({ now: () => now, broadcast: (frame) => frames.push(frame) })
  const approval = broker.request({ rpcId: 'a1', sessionId: 's1' })
  assert.equal(approval.ok, true)
  assert.equal(approval.frame.type, APPROVAL_FRAME_TYPES.requested)
  assert.equal(broker.request({ rpcId: 'a1', sessionId: 's1' }).code, 'duplicate-rpc-id')
  const question = broker.request({ rpcId: 'q1', sessionId: 's1', kind: 'question' })
  assert.equal(question.frame.type, APPROVAL_FRAME_TYPES.questionRequested)
  assert.equal(broker.snapshot().pendingApprovals, 1)
  assert.equal(broker.snapshot().pendingQuestions, 1)

  assert.equal(broker.answer({ rpcId: 'a1', deviceId: 'd1', role: 'none', answer: 'ok' }).code, 'SCOPE_DENIED')
  assert.equal(broker.answer({ rpcId: 'q1', deviceId: 'd1', role: 'answer', answer: 'yes', answererState: 'stub' }).code, 'answerer-unavailable')
  const resolved = broker.answer({ rpcId: 'a1', deviceId: 'd1', role: 'answer', answererState: 'available', answer: 'yes' })
  assert.equal(resolved.ok, true)
  assert.equal(resolved.frames[0].type, APPROVAL_FRAME_TYPES.resolved)
  assert.equal(resolved.frames[0].rpcId, 'a1')
  assert.equal(broker.answer({ rpcId: 'a1', deviceId: 'd2', role: 'answer', answererState: 'available', answer: 'no' }).code, 'not-pending')
  assert.equal(broker.snapshot().pendingApprovals, 0)
  assert.equal(broker.snapshot().lastSeq, 3)

  const qResolved = broker.answer({ rpcId: 'q1', deviceId: 'd1', role: 'admin', answer: 'yes', answererState: 'available' })
  assert.equal(qResolved.ok, true)
  assert.equal(qResolved.frames[0].type, APPROVAL_FRAME_TYPES.questionResolved)
})

test('approval expiry and archived-session expire converge to approval/expired', () => {
  let now = 0
  const broker = createApprovalBroker({ now: () => now })
  broker.request({ rpcId: 'a1', sessionId: 's1', ttlMs: 50 })
  broker.request({ rpcId: 'a2', sessionId: 's2', ttlMs: 1000 })
  now = 50
  const answerExpired = broker.answer({ rpcId: 'a1', deviceId: 'd1', role: 'answer', answererState: 'available', outcome: 'allowed-once' })
  assert.equal(answerExpired.code, 'expired')
  assert.equal(answerExpired.frames[0].type, APPROVAL_FRAME_TYPES.expired)
  assert.equal(broker.snapshot().pendingApprovals, 1)
  now = 100
  const archiveExpired = broker.expire('s2')
  assert.equal(archiveExpired.length, 1)
  assert.equal(archiveExpired[0].type, APPROVAL_FRAME_TYPES.expired)
  assert.equal(broker.snapshot().pendingApprovals, 0)
})

test('session queue is separate from approvals and survives generation rollover', () => {
  const queue = createSessionQueue()
  const broker = createApprovalBroker()
  broker.request({ rpcId: 'a1', sessionId: 's1' })
  const first = queue.enqueue('s1', { text: 'queued-1' })
  const second = queue.enqueue('s1', { text: 'queued-2' })
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.equal(queue.list('s1').length, 2)
  assert.equal(broker.snapshot().pendingApprovals, 1)
  assert.deepEqual(queue.rolloverGeneration(2), { generation: 2, preserved: 2 })
  assert.equal(queue.generation(), 2)
  assert.equal(queue.list('s1').length, 2)
  assert.equal(queue.dequeue('s1').text, 'queued-1')
  assert.equal(queue.list('s1')[0].generation, 0)
  assert.equal(queue.clearSession('s1'), 1)
  assert.equal(queue.dequeue('s1'), null)
  assert.equal(queue.enqueue('', {}).code, 'bad-request')
})

test('TTL expiry emits approval/expired and removes the card from pending', async () => {
  const frames = []
  const broker = createApprovalBroker({ broadcast: (frame) => frames.push(frame) })
  const requested = broker.request({ rpcId: 'ttl1', sessionId: 'sttl', ttlMs: 5 })
  assert.equal(requested.ok, true)
  assert.equal(broker.snapshot().pendingApprovals, 1)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(broker.snapshot().pendingApprovals, 0)
  assert.ok(frames.some((frame) => frame.type === APPROVAL_FRAME_TYPES.expired && frame.rpcId === 'ttl1'))
  assert.equal(await requested.entry.promise, 'cancelled')
})

test('approval answers are refused in stub mode and duplicate rpcIds are rejected', () => {
  const broker = createApprovalBroker()
  const created = broker.request({ rpcId: 'a-stub', sessionId: 's-stub' })
  assert.equal(broker.request({ rpcId: 'a-stub', sessionId: 's-stub' }).code, 'duplicate-rpc-id')
  assert.equal(broker.answer({ rpcId: 'a-stub', deviceId: 'd1', role: 'answer', answer: 'yes' }).code, 'answerer-unavailable')
  assert.equal(broker.snapshot().pendingApprovals, 1)
  assert.equal(broker.answer({ rpcId: 'a-stub', deviceId: 'd1', role: 'answer', answererState: 'available', outcome: 'rejected' }).ok, true)
  assert.equal(broker.snapshot().pendingApprovals, 0)
  void created
})
