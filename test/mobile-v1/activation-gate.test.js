import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CONFLICT_RESULT,
  WRITE_KINDS,
  checkApprovalWrite,
  conflictResult,
  createActivationGate,
} from '../../lib/mobile-v1/activation-gate.js'

test('activation gate lifecycle', () => {
  const gate = createActivationGate()
  assert.equal(gate.state(), 'active')
  const first = gate.begin()
  assert.equal(gate.state(), 'activating')
  const stale = gate.begin()
  assert.equal(gate.rollback(first), false)
  assert.equal(gate.commit(first), false)
  assert.equal(gate.commit(stale), true)
  assert.equal(gate.state(), 'active')
  assert.equal(gate.commit(stale), false)
})

test('activating management/admin writes return retryable ACTIVATING 503 with requestId reuse', () => {
  const gate = createActivationGate()
  gate.begin()
  for (const kind of ['management', 'admin']) {
    const result = gate.checkWrite({ kind, requestId: 'r1' })
    assert.equal(result.ok, false)
    assert.equal(result.status, 503)
    assert.equal(result.code, 'ACTIVATING')
    assert.equal(result.retryable, true)
    assert.equal(result.reuseRequestId, true)
  }
  assert.equal(checkApprovalWrite(gate, 'a1').ok, true)
  assert.equal(gate.checkWrite({ kind: 'chunk', requestId: 'c1' }).ok, true)
  assert.equal(gate.checkWrite({ kind: 'approval', requestId: 'a1' }).ok, true)
})

test('write validation rejects unknown kind and missing requestId', () => {
  const gate = createActivationGate()
  assert.equal(gate.checkWrite({ kind: 'unknown', requestId: 'r' }).status, 400)
  assert.equal(gate.checkWrite({ kind: 'management' }).status, 400)
  assert.equal(WRITE_KINDS.length, 4)
})

test('successful write replays by requestId and concurrent duplicate shares one execution', async () => {
  const gate = createActivationGate()
  let calls = 0
  let release
  const run = async () => {
    calls += 1
    await new Promise((resolve) => { release = resolve })
    return { id: calls }
  }
  const first = gate.executeWrite({ kind: 'management', requestId: 'same', run })
  const duplicate = gate.executeWrite({ kind: 'management', requestId: 'same', run })
  assert.equal(gate.pendingCount(), 1)
  await Promise.resolve()
  release()
  const [one, two] = await Promise.all([first, duplicate])
  assert.deepEqual(one.value, { id: 1 })
  assert.deepEqual(two.value, { id: 1 })
  assert.equal(calls, 1)
  assert.equal(gate.pendingCount(), 0)
  const replay = await gate.executeWrite({ kind: 'management', requestId: 'same', run })
  assert.equal(replay.replayed, true)
  assert.deepEqual(replay.value, { id: 1 })
  assert.equal(gate.hasResult('same'), true)
})

test('management write rejected during activation does not run or cache', async () => {
  const gate = createActivationGate()
  const token = gate.begin()
  let ran = false
  const result = await gate.executeWrite({
    kind: 'admin',
    requestId: 'r1',
    run: () => { ran = true; return 1 },
  })
  assert.equal(result.status, 503)
  assert.equal(ran, false)
  assert.equal(gate.hasResult('r1'), false)
  gate.commit(token)
  const retry = await gate.executeWrite({ kind: 'admin', requestId: 'r1', run: () => 'done' })
  assert.deepEqual(retry, { ok: true, value: 'done', replayed: false })
})

test('409 conflict is fixed status/code without new semantic code', () => {
  assert.equal(CONFLICT_RESULT.status, 409)
  assert.equal(conflictResult().status, 409)
  assert.equal(conflictResult().conflict, 'mode-or-scope')
})
