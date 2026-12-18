import test from 'node:test'
import assert from 'node:assert/strict'

import {
  BOOTSTRAP_FAILURE_COPY,
  BOOTSTRAP_STATES,
  bootstrapDiagnostics,
  createBootstrapController,
  verifyBootstrapBytes,
} from '../../lib/mobile-v1/bootstrap.js'

test('bootstrap success transitions absent -> deploying -> ready and is idempotent', async () => {
  const states = []
  let verifyCalls = 0
  let deployCalls = 0
  let supervisorCalls = 0
  let probeCalls = 0
  const controller = createBootstrapController({
    manifest: { version: '1.0.0', assets: [] },
    platform: 'linux',
    arch: 'x64',
    cliAssetsHash: 'a'.repeat(32),
    isInstalled: () => false,
    verifyAssets: async () => { verifyCalls += 1; return { ok: true } },
    deploy: async () => { deployCalls += 1 },
    startSupervisor: async () => { supervisorCalls += 1 },
    probePort: async () => { probeCalls += 1 },
    onChange: (state) => states.push(state.bootstrapState),
  })
  assert.equal(controller.state().bootstrapState, 'absent')
  const ready = await controller.run()
  assert.equal(ready.bootstrapState, 'ready')
  assert.equal(ready.attempts, 1)
  assert.deepEqual(states, ['deploying', 'ready'])
  const again = await controller.run()
  assert.equal(again.bootstrapState, 'ready')
  assert.deepEqual(await controller.retry(), again)
  assert.deepEqual([verifyCalls, deployCalls, supervisorCalls, probeCalls], [1, 1, 1, 1])
  assert.deepEqual(bootstrapDiagnostics(ready), { bootstrapState: 'ready', cliAssetsHash: 'a'.repeat(32) })
})

test('concurrent re-entry shares one deploy attempt', async () => {
  let verifyCalls = 0
  let releaseDeploy
  const controller = createBootstrapController({
    manifest: {},
    platform: 'linux',
    arch: 'x64',
    isInstalled: () => false,
    verifyAssets: async () => { verifyCalls += 1; return { ok: true } },
    deploy: () => new Promise((resolve) => { releaseDeploy = resolve }),
    startSupervisor: async () => {},
    probePort: async () => {},
  })
  const one = controller.run()
  const two = controller.run()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(controller.state().bootstrapState, 'deploying')
  releaseDeploy()
  const [a, b] = await Promise.all([one, two])
  assert.equal(a.bootstrapState, 'ready')
  assert.equal(b.bootstrapState, 'ready')
  assert.equal(verifyCalls, 1)
})

test('bootstrap failures use the closed five-value set and retry recovers', async () => {
  assert.equal(BOOTSTRAP_STATES.length, 4)
  assert.equal(Object.keys(BOOTSTRAP_FAILURE_COPY).length, 5)
  let verifyResult = { ok: false, code: 'CHECKSUM_MISMATCH' }
  let supervisor = async () => {}
  let probe = async () => {}
  let deploys = 0
  const controller = createBootstrapController({
    manifest: {},
    platform: 'linux',
    arch: 'x64',
    isInstalled: () => false,
    verifyAssets: async () => verifyResult,
    deploy: async () => { deploys += 1 },
    startSupervisor: () => supervisor(),
    probePort: () => probe(),
  })
  const failed = await controller.run()
  assert.equal(failed.bootstrapState, 'failed')
  assert.equal(failed.bootstrapFailure, 'CHECKSUM_MISMATCH')
  assert.equal(deploys, 0)

  verifyResult = { ok: true }
  supervisor = async () => { const e = new Error('busy'); e.code = 'PORT_CONFLICT'; throw e }
  const portFailed = await controller.retry()
  assert.equal(portFailed.bootstrapFailure, 'PORT_CONFLICT')

  let failSupervisor = true
  supervisor = async () => { if (failSupervisor) throw new Error('boom') }
  const supFailed = await controller.retry()
  assert.equal(supFailed.bootstrapFailure, 'SUPERVISOR_FAILED')

  failSupervisor = false
  probe = async () => { const e = new Error('port'); e.code = 'PORT_CONFLICT'; throw e }
  const probeFailed = await controller.retry()
  assert.equal(probeFailed.bootstrapFailure, 'PORT_CONFLICT')

  probe = async () => {}
  const ok = await controller.retry()
  assert.equal(ok.bootstrapState, 'ready')
  assert.equal(ok.attempts, 5)
})

test('already-installed skips verify/deploy and diagnostics stay closed', async () => {
  let verifyCalls = 0
  let deployCalls = 0
  let supCalls = 0
  const controller = createBootstrapController({
    manifest: {},
    platform: 'linux',
    arch: 'x64',
    isInstalled: async () => true,
    verifyAssets: async () => { verifyCalls += 1; return { ok: true } },
    deploy: async () => { deployCalls += 1 },
    startSupervisor: async () => { supCalls += 1 },
    probePort: async () => {},
  })
  assert.equal((await controller.run()).bootstrapState, 'ready')
  assert.deepEqual([verifyCalls, deployCalls, supCalls], [0, 0, 1])
  assert.throws(() => bootstrapDiagnostics({ bootstrapState: 'nope' }), /invalid bootstrapState/)
  assert.throws(() => bootstrapDiagnostics({ bootstrapState: 'failed', bootstrapFailure: 'NOPE' }), /bootstrapFailure/)
  assert.equal(verifyBootstrapBytes(Buffer.from('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad').ok, true)
  assert.deepEqual(verifyBootstrapBytes(Buffer.from('abc'), 'a'.repeat(64)), { ok: false, code: 'CHECKSUM_MISMATCH' })
})
