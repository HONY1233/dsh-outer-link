import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { normalizeConfig } from '../../lib/mobile-v1/config.js'
import {
  DEFAULT_V1_FEATURES,
  V1_FEATURES,
  V1_FEATURE_DISPOSITIONS,
  V1_FEATURE_SET,
  advertisedFeatures,
} from '../../lib/mobile-v1/features.js'

const artifact = JSON.parse(readFileSync(new URL('../../contract/v1/features.json', import.meta.url), 'utf8'))

test('v1 feature vocabulary is the frozen 28-name closed set from the contract artifact', () => {
  assert.equal(artifact.contract, 'v1')
  assert.equal(artifact.status, 'frozen')
  assert.equal(V1_FEATURES.length, 28)
  assert.equal(V1_FEATURE_SET.size, 28)
  assert.deepEqual([...V1_FEATURES], artifact.features.map((row) => row.name))
  assert.deepEqual(
    [...V1_FEATURES].sort(),
    [
      'agentPresets', 'approvals', 'attachments', 'cancel', 'connectionSummary', 'create',
      'files', 'git', 'models', 'p2p', 'pluginContent', 'pluginGroups', 'plugins', 'prompt',
      'push', 'queue', 'rehandshake', 'rename', 'search', 'sessionLifecycle', 'sessionRepair',
      'sessions', 'stats', 'stream', 'terminal', 'tools', 'workspaces', 'questions',
    ].sort(),
  )
})

test('feature dispositions match the contract artifact and keep unimplemented names out of defaults', () => {
  for (const row of artifact.features) {
    const disposition = V1_FEATURE_DISPOSITIONS[row.name]
    assert.ok(disposition, `missing disposition for ${row.name}`)
    assert.equal(row.status, disposition.status, row.name)
    assert.equal(row.defaultEnabled, DEFAULT_V1_FEATURES.includes(row.name), row.name)
    assert.equal(row.defaultEnabled, disposition.status === 'active', row.name)
    if (disposition.condition !== undefined) assert.equal(row.condition, disposition.condition)
    if (disposition.targetFeature !== undefined) assert.equal(row.targetFeature, disposition.targetFeature)
    if (disposition.phase !== undefined) assert.equal(row.phase, disposition.phase)
    if (disposition.endpoints !== undefined) assert.deepEqual(row.endpoints, disposition.endpoints)
  }
  assert.deepEqual(
    [...DEFAULT_V1_FEATURES].sort(),
    artifact.features.filter((row) => row.defaultEnabled).map((row) => row.name).sort(),
  )
  assert.equal(DEFAULT_V1_FEATURES.length, 23)
  assert.deepEqual(
    artifact.features.filter((row) => row.status === 'staged').map((row) => row.name).sort(),
    ['pluginGroups', 'push', 'queue'],
  )
  const repair = artifact.features.find((row) => row.name === 'sessionRepair')
  assert.equal(repair.status, 'mapped')
  assert.equal(repair.targetFeature, 'stream')
  const p2p = artifact.features.find((row) => row.name === 'p2p')
  assert.equal(p2p.status, 'dynamic')
  assert.equal(p2p.condition, 'rtc.enabled')
})

test('advertisedFeatures derives p2p from rtc.enabled without mutating configured features', () => {
  const configured = ['sessions', 'plugins']
  assert.deepEqual(advertisedFeatures({ features: configured, rtc: { enabled: true } }), ['sessions', 'plugins', 'p2p'])
  assert.deepEqual(configured, ['sessions', 'plugins'])
  assert.deepEqual(advertisedFeatures({ features: configured, rtc: { enabled: false } }), ['sessions', 'plugins'])
  assert.deepEqual(advertisedFeatures({ features: ['sessions', 'p2p'], rtc: { enabled: false } }), ['sessions'])
  assert.deepEqual(advertisedFeatures({ features: [], rtc: { enabled: true } }), ['p2p'])
})

test('normalizeConfig accepts the closed vocabulary and rejects unknown feature names', () => {
  const config = normalizeConfig({ features: [...V1_FEATURES] })
  assert.deepEqual(config.features, [...V1_FEATURES])
  assert.deepEqual(normalizeConfig({}).features, [...DEFAULT_V1_FEATURES])
  assert.throws(
    () => normalizeConfig({ features: ['sessions', 'parallel-world'] }),
    /dsh-mobile-v1: unknown features: parallel-world/,
  )
})
