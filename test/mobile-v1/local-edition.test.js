import test from 'node:test'
import assert from 'node:assert/strict'

import {
  LOCAL_FAILURE_CODES,
  checkClosureChange,
  createEditionArbiter,
  prepareLocalHostLaunch,
  snapshotMatchesActive,
  validateLocalEnvironment,
} from '../../lib/mobile-v1/local-edition.js'

const goodEnv = {
  DSH_HOME: '/data/app/dsh-home',
  DSH_CORDIS_CONFIG: '/data/app/cordis.yml',
  DSH_SESSION_ROOT: '/data/app/sessions',
  DSH_CWD: '/data/app/workspace',
}

test('local environment requires explicit triple and rejects implicit legacy fallback', () => {
  assert.equal(validateLocalEnvironment(goodEnv).ok, true)
  for (const key of ['DSH_HOME', 'DSH_CORDIS_CONFIG', 'DSH_SESSION_ROOT']) {
    const env = { ...goodEnv }
    delete env[key]
    const result = validateLocalEnvironment(env)
    assert.equal(result.ok, false)
    assert.equal(result.code, LOCAL_FAILURE_CODES.configMissing)
    assert.deepEqual(result.missing, [key])
  }
  assert.equal(validateLocalEnvironment({ ...goodEnv, DSH_HOME: 'relative/path' }).code, LOCAL_FAILURE_CODES.configInvalid)
  const homeLegacy = `${process.env.HOME ?? '/tmp'}/.dsh`
  assert.equal(validateLocalEnvironment({ ...goodEnv, DSH_HOME: homeLegacy }).code, LOCAL_FAILURE_CODES.configInvalid)
})

test('local launch requires closure hash, token, secret, valid port', () => {
  const base = {
    env: goodEnv,
    launchToken: 'lt-1',
    cookieSecret: 'secret',
    authority: 'http://127.0.0.1:43123',
    port: 43123,
    runtimeClosureHash: 'a'.repeat(64),
    cliAssetsHash: 'b'.repeat(32),
  }
  const launched = prepareLocalHostLaunch(base)
  assert.equal(launched.ok, true)
  assert.equal(launched.launch.dshHome, goodEnv.DSH_HOME)
  assert.equal(launched.launch.loopbackCookiePath, '/')
  assert.equal(launched.launch.runtimeClosureHash, 'a'.repeat(64))
  assert.equal(prepareLocalHostLaunch({ ...base, runtimeClosureHash: 'bad' }).code, LOCAL_FAILURE_CODES.closureMissing)
  assert.equal(prepareLocalHostLaunch({ ...base, port: 0 }).code, LOCAL_FAILURE_CODES.portConflict)
  assert.equal(prepareLocalHostLaunch({ ...base, launchToken: '' }).code, 'launch-token-missing')
  assert.equal(prepareLocalHostLaunch({ ...base, env: { ...goodEnv, DSH_HOME: '' } }).code, LOCAL_FAILURE_CODES.configMissing)
})

test('edition arbiter keeps one active key and flags switch reset', () => {
  const arbiter = createEditionArbiter({ edition: 'remote', instanceId: 'i1' })
  assert.deepEqual(arbiter.active(), { edition: 'remote', instanceId: 'i1' })
  assert.equal(arbiter.isActive({ edition: 'remote', instanceId: 'i1' }), true)
  assert.equal(arbiter.isActive({ edition: 'local', instanceId: 'i1' }), false)
  const switched = arbiter.select({ edition: 'local', instanceId: 'i1' })
  assert.deepEqual(switched, { ok: true, key: 'local:i1', switched: true, resetPending: true })
  const same = arbiter.select({ edition: 'local', instanceId: 'i1' })
  assert.equal(same.switched, false)
  assert.equal(same.resetPending, false)
  assert.equal(snapshotMatchesActive({ active: arbiter.active(), snapshot: { edition: 'local', instanceId: 'i1' } }), true)
  assert.equal(snapshotMatchesActive({ active: arbiter.active(), snapshot: { edition: 'remote', instanceId: 'i1' } }), false)
  assert.throws(() => arbiter.select({ edition: 'other', instanceId: 'i1' }), /edition/)
  arbiter.clear()
  assert.equal(arbiter.active(), null)
})

test('closure hash change requires a new releaseId (no hot swap)', () => {
  const active = { releaseId: 'rel-1', runtimeClosureHash: 'a'.repeat(64), cliAssetsHash: 'b'.repeat(32) }
  assert.equal(checkClosureChange({ active, next: { releaseId: 'rel-1', runtimeClosureHash: 'a'.repeat(64), cliAssetsHash: 'b'.repeat(32) } }).ok, true)
  assert.equal(checkClosureChange({ active, next: { releaseId: 'rel-1', runtimeClosureHash: 'c'.repeat(64), cliAssetsHash: 'b'.repeat(32) } }).code, LOCAL_FAILURE_CODES.closureChanged)
  assert.equal(checkClosureChange({ active, next: { releaseId: 'rel-2', runtimeClosureHash: 'c'.repeat(64), cliAssetsHash: 'b'.repeat(32) } }).ok, true)
  assert.equal(checkClosureChange({ next: { runtimeClosureHash: '' } }).code, LOCAL_FAILURE_CODES.closureMissing)
})
