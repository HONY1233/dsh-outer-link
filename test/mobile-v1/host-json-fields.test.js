import test from 'node:test'
import assert from 'node:assert/strict'

import {
  HOST_JSON_OPTIONAL_FIELD_NAMES,
  assertHostOptionalFields,
  validateHostOptionalFields,
} from '../../lib/mobile-v1/host-json-fields.js'

test('host optional field list covers the closed §10.4 field set', () => {
  for (const name of [
    'chunkSha256Ok', 'pendingOwner', 'expiredApprovals', 'instanceId',
    'credentialRenewed', 'auditRetained', 'executionIntact', 'cacheConverged',
    'vectorMatch', 'answererState', 'interactions', 'officialMethod', 'edition',
    'sandboxProviderState', 'runtimeClosureHash', 'surfaceStates', 'privilegedStates',
    'lineChannel', 'lineQuota', 'accessLayer', 'panelProvider', 'panelState',
    'bootstrapState', 'cliAssetsHash', 'bootstrapFailure', 'onboardingState',
    'cliCommand', 'deviceStore', 'bootMetrics',
  ]) {
    assert.equal(HOST_JSON_OPTIONAL_FIELD_NAMES.includes(name), true, name)
  }
  assert.equal(new Set(HOST_JSON_OPTIONAL_FIELD_NAMES).size, 29)
})

test('missing optional fields stay absent instead of defaulting true', () => {
  const input = { features: [] }
  assert.deepEqual(validateHostOptionalFields(input), { ok: true, errors: [] })
  assert.equal(Object.hasOwn(input, 'chunkSha256Ok'), false)
})

test('closed enums and field types are validated', () => {
  assert.equal(validateHostOptionalFields({
    chunkSha256Ok: true,
    expiredApprovals: 0,
    interactions: 'answer',
    edition: 'local',
    answererState: 'stub',
    sandboxProviderState: 'poc',
    bootstrapState: 'ready',
    bootstrapFailure: 'CHECKSUM_MISMATCH',
    lineChannel: 'tailnet',
    accessLayer: [],
    runtimeClosureHash: 'a'.repeat(64),
    cliAssetsHash: 'b'.repeat(32),
    surfaceStates: { commands: 'available', feedback: 'absent' },
    privilegedStates: { readonly: { 'llm.listProviders': 'available' } },
    lineQuota: {},
    bootMetrics: {},
  }).ok, true)
  assert.equal(validateHostOptionalFields({ chunkSha256Ok: 'yes' }).ok, false)
  assert.equal(validateHostOptionalFields({ expiredApprovals: -1 }).ok, false)
  assert.equal(validateHostOptionalFields({ interactions: 'admin' }).ok, false)
  assert.equal(validateHostOptionalFields({ edition: 'cloud' }).ok, false)
  assert.equal(validateHostOptionalFields({ bootstrapFailure: 'UNKNOWN' }).ok, false)
  assert.equal(validateHostOptionalFields({ accessLayer: 'ip-allowlist' }).ok, true)
  assert.equal(validateHostOptionalFields({ accessLayer: ['nope'] }).ok, false)
  assert.equal(validateHostOptionalFields({ accessLayer: ['ip-allowlist'] }).ok, true)
  assert.equal(validateHostOptionalFields({ surfaceStates: { nope: 'available' } }).ok, false)
  assert.equal(validateHostOptionalFields({ privilegedStates: { root: {} } }).ok, false)
  assert.equal(validateHostOptionalFields({ runtimeClosureHash: 'short' }).ok, false)
  assert.throws(() => assertHostOptionalFields({ cacheConverged: 1 }), /cacheConverged/)
})

test('strict mode rejects unknown optional field names', () => {
  assert.equal(validateHostOptionalFields({ unknownField: true }, { strict: true }).ok, false)
  assert.equal(validateHostOptionalFields({ features: [] }, { strict: true }).ok, false)
})
