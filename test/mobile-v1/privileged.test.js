import test from 'node:test'
import assert from 'node:assert/strict'

import {
  NON_PRIVILEGED_METHODS,
  checkPrivilegedCall,
  classifyPrivilegedMethod,
  derivePrivilegedStates,
  privilegedSurfacesState,
} from '../../lib/mobile-v1/privileged.js'

test('tier classification covers readonly/interactive/protected and exclusions', () => {
  assert.equal(classifyPrivilegedMethod('llm.listProviders').tier, 'readonly')
  assert.equal(classifyPrivilegedMethod('agentPreset.read').write, false)
  assert.equal(classifyPrivilegedMethod('host.pickDirectory').tier, 'interactive')
  assert.equal(classifyPrivilegedMethod('host.pickDirectory').write, true)
  assert.equal(classifyPrivilegedMethod('credentials.*').tier, 'protected')
  assert.equal(classifyPrivilegedMethod('credentials.write').tier, 'protected')
  assert.equal(classifyPrivilegedMethod('settings.write').tier, 'protected')
  assert.equal(classifyPrivilegedMethod('settings.read').tier, 'readonly')
  assert.equal(classifyPrivilegedMethod('command.execute').inPrivilegedSet, false)
  assert.equal(classifyPrivilegedMethod('command.execute').special.noTimeout, true)
  assert.equal(classifyPrivilegedMethod('llm.balance').special.revived, false)
  assert.equal(classifyPrivilegedMethod('agentPreset.list').special.mappedToStandardTier, true)
  assert.equal(classifyPrivilegedMethod('unknown.method').inPrivilegedSet, false)
  assert.equal(NON_PRIVILEGED_METHODS['command.execute'].noTimeout, true)
})

test('readonly needs viewer+; interactive/protected need admin + six-step + confirmation + requestId + audit', () => {
  const audit = []
  const read = checkPrivilegedCall({ method: 'llm.discoverModels', actor: { scope: 'viewer' } })
  assert.equal(read.ok, true)
  assert.equal(read.write, false)
  assert.equal(checkPrivilegedCall({ method: 'llm.discoverModels', hostSupports: false }).code, 'SCOPE_DENIED')
  assert.equal(checkPrivilegedCall({ method: 'command.execute', actor: { scope: 'admin' } }).code, 'bad-request')

  const base = { method: 'host.pickDirectory', hostSupports: true, audit: (record) => audit.push(record) }
  assert.equal(checkPrivilegedCall({ ...base, actor: { scope: 'viewer' } }).code, 'SCOPE_DENIED')
  assert.equal(checkPrivilegedCall({ ...base, actor: { scope: 'admin' } }).code, 'UNAUTHORIZED')
  assert.equal(checkPrivilegedCall({ ...base, actor: { scope: 'admin', sixStepVerified: true } }).code, 'confirmation-required')
  assert.equal(checkPrivilegedCall({ ...base, actor: { scope: 'admin', sixStepVerified: true, confirmed: true } }).code, 'requestId-required')
  assert.equal(checkPrivilegedCall({
    ...base,
    actor: { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r1', phase: 'offline' },
  }).code, 'ACTIVATING')
  assert.equal(checkPrivilegedCall({
    method: 'host.pickDirectory',
    hostSupports: true,
    actor: { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r1' },
  }).code, 'SCOPE_DENIED')

  const allowed = checkPrivilegedCall({
    ...base,
    actor: { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r1', phase: 'connected' },
  })
  assert.equal(allowed.ok, true)
  assert.equal(allowed.tier, 'interactive')
  assert.equal(allowed.write, true)
  assert.deepEqual(audit[0], { method: 'host.pickDirectory', tier: 'interactive', operation: 'write', requestId: 'r1' })
  assert.equal(JSON.stringify(audit).includes('/path'), false)

  const protectedCall = checkPrivilegedCall({
    method: 'credentials.write',
    hostSupports: true,
    actor: { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r2' },
    audit: () => {},
  })
  assert.equal(protectedCall.ok, true)
  assert.equal(protectedCall.tier, 'protected')
})

test('privilegedStates derive only from host support and scope; summary key follows', () => {
  const empty = derivePrivilegedStates({ scope: 'admin' })
  assert.equal(empty.readonly['llm.listProviders'], 'absent')
  assert.equal(privilegedSurfacesState(empty), 'absent')

  const supports = {
    'llm.listProviders': true,
    'llm.discoverModels': true,
    'host.pickDirectory': true,
    'credentials.*': true,
  }
  const viewer = derivePrivilegedStates({ scope: 'viewer', hostSupports: supports })
  assert.equal(viewer.readonly['llm.listProviders'], 'available')
  assert.equal(viewer.readonly['llm.listConfiguredProviders'], undefined)
  assert.equal(viewer.readonly['llm.listConfigurableProviders'], 'absent')
  assert.equal(viewer.interactive['host.pickDirectory'], 'locked')
  assert.equal(viewer.protected['credentials.*'], 'locked')
  assert.equal(privilegedSurfacesState(viewer), 'available')

  const admin = derivePrivilegedStates({ scope: 'admin', hostSupports: supports })
  assert.equal(admin.interactive['host.pickDirectory'], 'available')
  assert.equal(admin.protected['credentials.*'], 'available')
  assert.equal(admin.protected['settings.*'], 'absent')
  const lockedOnly = derivePrivilegedStates({ scope: 'viewer', hostSupports: { 'host.pickDirectory': true } })
  assert.equal(privilegedSurfacesState(lockedOnly), 'locked')
})
