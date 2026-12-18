import test from 'node:test'
import assert from 'node:assert/strict'

import { CAPABILITY_FAMILIES, createCapabilityNegotiation } from '../../lib/mobile-v1/capability-gates.js'

test('unified v1 capability family rejects disabled endpoints', () => {
  assert.deepEqual([...CAPABILITY_FAMILIES], ['v1'])
  const gate = createCapabilityNegotiation({ v1Capabilities: ['workspaces'] })
  assert.equal(gate.allows('v1', 'workspaces'), true)
  assert.equal(gate.allows('v1', 'files'), false)
  assert.deepEqual(gate.gate('v1', 'files'), { ok: false, status: 403, code: 'SCOPE_DENIED' })
  assert.deepEqual(gate.gate('v1', 'workspaces'), { ok: true })
  assert.throws(() => gate.allows('v2', 'files'), /unknown capability family/)
})

test('v1 degradation and snapshots are independent copies', () => {
  const gate = createCapabilityNegotiation({ capabilities: ['a'] })
  assert.equal(gate.gate('v1', 'a').ok, true)
  gate.replace('v1', ['c', 'c'])
  assert.deepEqual(gate.snapshot(), { v1Capabilities: ['c'] })
  const snap = gate.snapshot()
  snap.v1Capabilities.push('injected')
  assert.deepEqual(gate.snapshot().v1Capabilities, ['c'])
  gate.degrade('v1')
  assert.equal(gate.gate('v1', 'c').status, 403)
  assert.throws(() => gate.replace('v2', ['x']), /unknown capability family/)
  assert.throws(() => createCapabilityNegotiation({ v1Capabilities: [''] }), /non-empty strings/)
})
