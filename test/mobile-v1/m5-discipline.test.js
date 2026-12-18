import assert from 'node:assert/strict'
import test from 'node:test'

import { PRIVILEGED_METHODS, SURFACE_STATE_KEYS, defaultPrivilegedStates, defaultSurfaceStates } from '../../lib/mobile-v1/diagnostics.js'
import { V1_FEATURES, advertisedFeatures } from '../../lib/mobile-v1/features.js'
import { deriveSurfaceStates } from '../../lib/mobile-v1/surface-states.js'
import { classifyPrivilegedMethod, checkPrivilegedCall, derivePrivilegedStates, privilegedSurfacesState, NON_PRIVILEGED_METHODS } from '../../lib/mobile-v1/privileged.js'
import { PRIVILEGED_ENDPOINTS, createPrivilegedBff } from '../../lib/mobile-v1/privileged-bff.js'
import { normalizeConfig } from '../../lib/mobile-v1/config.js'

test('surfaceStates stays a closed 13-key projection outside features', () => {
  assert.equal(SURFACE_STATE_KEYS.length, 13)
  assert.deepEqual(Object.keys(defaultSurfaceStates()), [...SURFACE_STATE_KEYS])
  assert.deepEqual(Object.keys(defaultPrivilegedStates()), ['readonly', 'interactive', 'protected'])
  const empty = deriveSurfaceStates({ get: () => null })
  assert.deepEqual(Object.keys(empty), [...SURFACE_STATE_KEYS])
  assert.ok(Object.values(empty).every((value) => value === 'absent'))
  assert.ok(!V1_FEATURES.includes('surfaceStates'))
  assert.ok(!V1_FEATURES.includes('privilegedStates'))
  const config = normalizeConfig({ instanceId: 'm5disc1' })
  const features = advertisedFeatures(config)
  assert.ok(features.every((name) => V1_FEATURES.includes(name)))
  assert.ok(!features.includes('surfaceStates'))
  assert.ok(!features.includes('privilegedStates'))
})

test('privileged tiers anchor official methods and never include balance or command execution', () => {
  for (const tier of ['readonly', 'interactive', 'protected']) {
    assert.ok(PRIVILEGED_METHODS[tier].length > 0)
    for (const method of PRIVILEGED_METHODS[tier]) {
      const classification = classifyPrivilegedMethod(method)
      assert.equal(classification.inPrivilegedSet, true, method)
      assert.equal(classification.tier, tier, method)
    }
  }
  for (const method of ['llm.balance', 'command.execute']) {
    const classification = classifyPrivilegedMethod(method)
    assert.equal(classification.inPrivilegedSet, false, method)
    assert.ok(NON_PRIVILEGED_METHODS[method], method)
  }
  assert.equal(NON_PRIVILEGED_METHODS['command.execute'].noTimeout, true)
  assert.equal(NON_PRIVILEGED_METHODS['llm.balance'].revived, false)
  assert.equal(classifyPrivilegedMethod('settings.read').tier, 'readonly')
  assert.equal(classifyPrivilegedMethod('credentials.set').tier, 'protected')
})

test('privileged endpoint mapping is fixed, unique and matches method tiers', () => {
  const paths = new Set()
  const officials = new Set()
  for (const entry of PRIVILEGED_ENDPOINTS) {
    assert.ok(!paths.has(entry.path), entry.path)
    assert.ok(!officials.has(entry.official), entry.official)
    paths.add(entry.path)
    officials.add(entry.official)
    const classification = classifyPrivilegedMethod(entry.official)
    assert.equal(classification.inPrivilegedSet, true, entry.official)
    assert.equal(classification.tier, entry.tier, entry.official)
    assert.notEqual(entry.official, 'llm.balance')
    assert.notEqual(entry.official, 'command.execute')
  }
})

test('privileged states degrade absent host methods and lock write tiers by scope', () => {
  const supports = {}
  for (const methods of Object.values(PRIVILEGED_METHODS)) {
    for (const method of methods) supports[method] = true
  }
  const viewer = derivePrivilegedStates({ scope: 'viewer', hostSupports: supports })
  assert.equal(viewer.readonly['llm.listProviders'], 'available')
  assert.equal(viewer.interactive['host.openPath'], 'locked')
  assert.equal(viewer.protected['credentials.*'], 'locked')
  const admin = derivePrivilegedStates({ scope: 'admin', hostSupports: supports })
  assert.equal(admin.readonly['llm.listProviders'], 'available')
  assert.equal(admin.interactive['host.openPath'], 'available')
  assert.equal(admin.protected['credentials.*'], 'available')
  const absent = derivePrivilegedStates({ scope: 'admin', hostSupports: {} })
  assert.ok(Object.values(absent).every((tier) => Object.values(tier).every((state) => state === 'absent')))
  assert.equal(privilegedSurfacesState(viewer), 'available')
  assert.equal(privilegedSurfacesState({ readonly: { a: 'locked' }, interactive: {}, protected: {} }), 'locked')
  assert.equal(privilegedSurfacesState(absent), 'absent')
})

test('privileged gate denies without leaking details and audit records only call metadata', async () => {
  const audits = []
  const service = createPrivilegedBff({
    audit: (record) => audits.push(record),
    methods: { 'host.openPath': () => ({ opened: true }) },
  })
  const denied = await service.call({ method: 'host.openPath', actor: { scope: 'viewer' } })
  assert.equal(denied.ok, false)
  assert.equal(denied.code, 'SCOPE_DENIED')
  assert.equal('details' in denied, false)
  assert.equal(JSON.stringify(denied).includes('/secret'), false)
  const checked = checkPrivilegedCall({ method: 'host.openPath', actor: { scope: 'viewer' } })
  assert.equal(checked.ok, false)
  assert.equal(checked.code, 'SCOPE_DENIED')
  assert.equal('details' in checked, false)
  const ok = await service.call({
    method: 'host.openPath',
    payload: { path: '/secret/path' },
    actor: { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r-m5' },
  })
  assert.equal(ok.ok, true)
  assert.equal(JSON.stringify(audits).includes('/secret/path'), false)
  assert.deepEqual(audits.at(-1), { method: 'host.openPath', tier: 'interactive', operation: 'write', requestId: 'r-m5' })
})
