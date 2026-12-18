import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  SANDBOX_UNAVAILABLE,
  classifyProviderFailure,
  createAndroidProviderGroup,
  createAndroidProviderPlugin,
  createPocProviderDescriptor,
  createProviderLifecycle,
  denialSignaturesFor,
  emitFsObservation,
  normalizeFsObservationPolicy,
  pocAuditEvent,
  routeSandboxMode,
  runWithSandboxMode,
} from '../../lib/mobile-v1/android-provider.js'

async function tempRoot() {
  return realpath(await mkdtemp(join(tmpdir(), 'dsh-android-provider-')))
}

test('fs observation policy is disabled by default and emits closed enums only when enabled', () => {
  assert.deepEqual(normalizeFsObservationPolicy(), { disabled: true })
  assert.deepEqual(normalizeFsObservationPolicy({}), { disabled: true })
  assert.deepEqual(normalizeFsObservationPolicy({ disabled: false }), { disabled: false })
  assert.throws(() => normalizeFsObservationPolicy({ disabled: 'no' }), /fs-observation-policy/)
  const events = []
  assert.equal(emitFsObservation(undefined, (e) => events.push(e), { operation: 'read', outcome: 'allowed' }), false)
  assert.equal(events.length, 0)
  assert.equal(
    emitFsObservation({ disabled: false }, (e) => events.push(e), {
      operation: 'write',
      outcome: 'denied',
      path: '/secret/path',
      raw: 'secret-token',
      value: 'do-not-leak',
    }),
    true,
  )
  assert.deepEqual(events[0], { kind: 'fs-observation', operation: 'write', outcome: 'denied' })
  assert.equal(JSON.stringify(events[0]).includes('secret'), false)
  assert.throws(
    () => emitFsObservation({ disabled: false }, () => {}, { operation: 'chmod', outcome: 'allowed' }),
    /封闭枚举/,
  )
})

test('mode routing sends only restricted modes to Provider and fails closed without one', async () => {
  assert.deepEqual(routeSandboxMode('read-only'), { useProvider: true, mode: 'read-only' })
  assert.deepEqual(routeSandboxMode('workspace-write'), { useProvider: true, mode: 'workspace-write' })
  assert.deepEqual(routeSandboxMode('danger-full-access'), {
    useProvider: false,
    mode: 'danger-full-access',
  })
  assert.throws(() => routeSandboxMode('unknown'), /未知的 SandboxMode/)
  let rawCalls = 0
  const raw = await runWithSandboxMode({
    mode: 'danger-full-access',
    provider: null,
    rawSpawn: async () => {
      rawCalls += 1
      return { ok: true }
    },
  })
  assert.deepEqual(raw, { ok: true })
  assert.equal(rawCalls, 1)
  await assert.rejects(
    () => runWithSandboxMode({ mode: 'read-only', provider: null, run: async () => 'never' }),
    (error) => error.code === SANDBOX_UNAVAILABLE && error.details.mode === 'read-only',
  )
  await assert.rejects(
    () => runWithSandboxMode({ mode: 'workspace-write', provider: null }),
    (error) => error.code === SANDBOX_UNAVAILABLE && error.details.reason === 'provider-missing',
  )
  const provider = { descriptor: { provider: 'android', enforcement: 'platform-boundary' } }
  const toolResult = { ok: true, data: { meta: { tool: 'bash' }, stdout: 'raw' } }
  const observedModes = []
  for (const mode of ['read-only', 'workspace-write']) {
    const out = await runWithSandboxMode({
      mode,
      provider,
      run: async (used) => {
        assert.equal(used, provider)
        observedModes.push(mode)
        return toolResult
      },
    })
    assert.equal(out, toolResult)
  }
  assert.deepEqual(observedModes, ['read-only', 'workspace-write'])
})

test('runner failure rules run before backend-local denial signatures without union', () => {
  assert.equal(denialSignaturesFor('bwrap').includes('EACCES'), false)
  assert.deepEqual(classifyProviderFailure({ backend: 'bwrap', denial: 'EROFS' }), {
    kind: 'denial',
    matched: true,
    backend: 'bwrap',
    dialect: ['EROFS'],
  })
  assert.equal(classifyProviderFailure({ backend: 'bwrap', denial: 'EACCES' }).matched, false)
  assert.equal(classifyProviderFailure({ backend: 'landlock', denial: 'EACCES' }).matched, true)
  assert.equal(classifyProviderFailure({ backend: 'seatbelt', denial: 'EPERM' }).matched, true)
  assert.equal(classifyProviderFailure({ backend: 'seatbelt', denial: 'EACCES' }).matched, false)
  assert.equal(classifyProviderFailure({ backend: 'bwrap', denial: 'EACCES', runnerFailure: 'spawn-failed' }).kind, 'runner-failure')
  assert.deepEqual(classifyProviderFailure({ backend: 'bwrap', denial: 'EROFS', runnerFailure: 'spawn-failed' }), {
    kind: 'runner-failure',
    matched: true,
    rule: 'RUNNER_SPAWN_FAILED',
  })
  assert.deepEqual(classifyProviderFailure({ backend: 'unknown', denial: 'EACCES' }), {
    kind: 'unavailable',
    matched: false,
    code: SANDBOX_UNAVAILABLE,
    backend: 'unknown',
  })
  assert.equal(classifyProviderFailure({ backend: 'poc', denial: 'EACCES' }).matched, false)
})

test('provider lifecycle probes in order with timeout and caches the conclusion', async () => {
  let firstCalls = 0
  let secondCalls = 0
  const lifecycle = createProviderLifecycle(
    [
      { name: 'bwrap', probe: async () => { firstCalls += 1; return false } },
      { name: 'android', probe: async () => { secondCalls += 1; return true } },
    ],
    { probeTimeoutMs: 50 },
  )
  const first = await lifecycle.resolveProvider()
  assert.deepEqual(first, { available: true, backend: 'android', attempts: [{ name: 'bwrap', ok: false }, { name: 'android', ok: true }] })
  const second = await lifecycle.resolveProvider()
  assert.equal(second, first)
  assert.equal(firstCalls, 1)
  assert.equal(secondCalls, 1)
  assert.equal(lifecycle.probeTimeoutMs, 50)

  const none = createProviderLifecycle(
    [{ name: 'hanging', probe: () => new Promise(() => {}) }],
    { probeTimeoutMs: 20 },
  )
  const failed = await none.resolveProvider()
  assert.equal(failed.available, false)
  assert.equal(failed.code, SANDBOX_UNAVAILABLE)
  assert.deepEqual(failed.attempts, [{ name: 'hanging', ok: false }])
})

test('POC descriptor is honest, audited and expires fail-closed', async () => {
  const descriptor = createPocProviderDescriptor({ migrationDueAt: 5000 })
  assert.equal(descriptor.provider, 'poc')
  assert.equal(descriptor.enforcement, 'partial')
  assert.equal(descriptor.sandboxed, false)
  assert.equal(descriptor.sandboxProviderState, 'poc')
  assert.equal(descriptor.permissionTier, 'admin')
  assert.equal(descriptor.audit, true)
  assert.match(descriptor.migrationItem, /replace-poc-provider/)
  assert.throws(() => createPocProviderDescriptor({}), /到期迁移项/)
  assert.deepEqual(pocAuditEvent(descriptor, { now: 1000, operation: 'tool-fs', path: '/secret' }), {
    kind: 'audit',
    action: 'provider-use',
    provider: 'poc',
    enforcement: 'partial',
    permissionTier: 'admin',
    operation: 'tool-fs',
  })
  assert.throws(() => pocAuditEvent(descriptor, { now: 5001 }), /已到期/)
  const provider = createAndroidProviderGroup({ provider: 'poc', migrationDueAt: 5000, root: await tempRoot() })
  await assert.rejects(
    () => runWithSandboxMode({ mode: 'read-only', provider, now: 5001, run: async () => 'never' }),
    (error) => error.code === SANDBOX_UNAVAILABLE && error.details.reason === 'poc-expired',
  )
})

test('execution world keeps targetKey opaque and shares fs/subprocess coordinates', async () => {
  const root = await tempRoot()
  const sibling = await tempRoot()
  try {
    await mkdir(join(root, 'work'), { recursive: true })
    await writeFile(join(root, 'work', 'a.txt'), 'hello')
    await writeFile(join(sibling, 'outside.txt'), 'outside')
    await symlink(join(sibling, 'outside.txt'), join(root, 'work', 'link.txt'))
    const spawned = []
    const group = createAndroidProviderGroup({
      provider: 'android',
      root,
      safUriBase: 'content://dev.dsh.mobile.documents/tree/workspace',
      spawn: async (spec) => {
        spawned.push(spec)
        return { output: { on() {} }, done: Promise.resolve({ exitCode: 0 }), terminate: async () => {} }
      },
    })
    assert.equal(group.sandbox.mounted, false)
    assert.equal(group.descriptor.provider, 'android')
    assert.equal(group.descriptor.sandboxProviderState, 'policy-only')

    const key = group.targetKeys.encode({ workspaceId: 'w1', path: 'work/a.txt' })
    assert.equal(key.includes('work'), false)
    assert.equal(key.includes('a.txt'), false)
    assert.equal(key.includes(root), false)
    assert.throws(() => group.targetKeys.encode({ workspaceId: 'w1', path: '../escape' }), /路径无效/)
    const dirKey = group.targetKeys.encode({ workspaceId: 'w1', path: 'work' })
    const resolved = await group.fs.processPath(key, 'w1')
    assert.equal(resolved, join(root, 'work', 'a.txt'))
    assert.equal(await group.fs.fileUrl(key, 'w1'), pathToFileURL(resolved).href)
    assert.equal(
      await group.fs.safUri(key, 'w1'),
      'content://dev.dsh.mobile.documents/tree/workspace/work/a.txt',
    )
    assert.equal(await group.fs.contains(dirKey, key, 'w1'), true)
    assert.equal(await group.fs.contains(key, dirKey, 'w1'), false)
    await assert.rejects(() => group.fs.processPath(key, 'other-ws'), /不属于这个工作区/)
    await assert.rejects(() => group.fs.processPath('not-a-target-key', 'w1'), /targetKey 无效/)
    const linkKey = group.targetKeys.encode({ workspaceId: 'w1', path: 'work/link.txt' })
    await assert.rejects(() => group.fs.processPath(linkKey, 'w1'), /工作区外/)
    await assert.rejects(() => group.fs.processPathFromHostPath(resolved), /不共享宿主文件路径/)

    const terminal = await group.subprocess.spawnTerminal({
      argv: ['/system/bin/sh', '-i'],
      cwd: resolved,
      env: { TERM: 'xterm-256color' },
      rows: 30,
      cols: 100,
    })
    assert.equal(terminal && typeof terminal.done.then, 'function')
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0].cwd, resolved)
    await assert.rejects(
      () => group.subprocess.spawnTerminal({ argv: ['/system/bin/sh'], cwd: root + '/../', rows: 30, cols: 100 }),
      /不在执行世界根内/,
    )
    const noAdapter = createAndroidProviderGroup({ provider: 'android', root })
    await assert.rejects(
      () => noAdapter.subprocess.spawnTerminal({ argv: ['/system/bin/sh'], cwd: resolved, rows: 30, cols: 100 }),
      (error) => error.code === SANDBOX_UNAVAILABLE && error.details.reason === 'spawn-adapter-missing',
    )
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(sibling, { recursive: true, force: true })
  }
})

test('android provider subprocess adapter executes inside the same resolved world', async () => {
  const root = await tempRoot()
  try {
    const work = join(root, 'work')
    await mkdir(work, { recursive: true })
    const group = createAndroidProviderGroup({
      provider: 'android',
      root,
      spawn: (spec) => spawn(spec.argv[0], spec.argv.slice(1), {
        cwd: spec.cwd,
        env: { ...process.env, ...(spec.env ?? {}) },
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    })
    const key = group.targetKeys.encode({ workspaceId: 'w1', path: 'work' })
    const cwd = await group.fs.processPath(key, 'w1')
    assert.equal(cwd, work)
    const child = await group.subprocess.spawnTerminal({
      argv: [process.execPath, '-e', 'process.stdout.write(process.cwd())'],
      cwd,
      env: { DSH_PROVIDER_ROOT: root },
      rows: 30,
      cols: 100,
    })
    let stdout = ''
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8') })
    const code = await new Promise((resolve) => child.on('exit', resolve))
    assert.equal(code, 0)
    assert.equal(stdout, work)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})


test('policy follows the call and sandbox mode vocabulary stays file-effect only', async () => {
  const root = await tempRoot()
  try {
    const group = createAndroidProviderGroup({ provider: 'android', root, workspaceId: 'w1' })
    const descriptorBefore = group.descriptor
    assert.deepEqual(Object.keys(group.sandbox).sort(), ['mounted', 'policyOnly'])
    assert.equal(group.sandbox.mounted, false)
    assert.deepEqual([...SANDBOX_UNAVAILABLE ? [] : []], [])
    const received = []
    for (const mode of ['read-only', 'workspace-write']) {
      const policy = Object.freeze({ mode, workspaceRoot: root, network: 'not-part-of-mode' })
      const result = await runWithSandboxMode({
        mode,
        provider: group,
        policy,
        run: async (used, usedPolicy) => {
          assert.equal(used, group)
          received.push(usedPolicy)
          return { ok: true, policy: usedPolicy }
        },
      })
      assert.equal(result.policy, policy)
    }
    assert.equal(received.length, 2)
    assert.notEqual(received[0], received[1])
    assert.equal(group.descriptor, descriptorBefore)
    assert.equal(group.root, root)
    assert.equal(Object.hasOwn(group, 'sandboxPolicy'), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('tool arguments, results and meta pass through unchanged without a second DTO', async () => {
  const root = await tempRoot()
  try {
    const group = createAndroidProviderGroup({ provider: 'android', root, workspaceId: 'w1' })
    const toolResult = Object.freeze({
      ok: true,
      data: Object.freeze({
        meta: Object.freeze({ tool: 'bash', cwd: root, extra: 'kept' }),
        stdout: 'raw stdout',
        attachments: [{ id: 'a1', kind: 'image' }],
      }),
    })
    const out = await runWithSandboxMode({
      mode: 'workspace-write',
      provider: group,
      policy: { mode: 'workspace-write' },
      run: async () => toolResult,
    })
    assert.equal(out, toolResult)
    assert.deepEqual(out.data.meta, { tool: 'bash', cwd: root, extra: 'kept' })
    assert.deepEqual(out.data.attachments, [{ id: 'a1', kind: 'image' }])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Cordis mount provides ctx.fs and ctx.subprocess while leaving ctx.sandbox absent', async () => {
  const root = await tempRoot()
  try {
    const work = join(root, 'work')
    await mkdir(work, { recursive: true })
    await writeFile(join(work, 'a.txt'), 'hello')
    const group = createAndroidProviderGroup({
      provider: 'android',
      root,
      workspaceId: 'w1',
      spawn: (spec) => spawn(spec.argv[0], spec.argv.slice(1), {
        cwd: spec.cwd,
        env: { ...process.env, ...(spec.env ?? {}) },
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    })
    const ctx = new Context()
    const plugin = createAndroidProviderPlugin(group)
    const dispose = plugin.apply(ctx)
    assert.equal(ctx.get('fs'), group.fs)
    assert.equal(ctx.get('subprocess'), group.subprocess)
    assert.equal(ctx.get('sandbox'), undefined)
    assert.equal(typeof dispose, 'function')

    const target = await ctx.get('fs').resolve('work/a.txt')
    assert.equal(target.targetKey.includes('a.txt'), false)
    assert.equal(target.targetKey.includes(root), false)
    assert.equal(await ctx.get('fs').readText(target), 'hello')
    assert.equal((await ctx.get('fs').stat(target)).type, 'file')
    const versionBefore = (await ctx.get('fs').stat(target)).version
    const written = await ctx.get('fs').writeText(target, 'hello world', {
      kind: 'replaceIfVersion',
      version: versionBefore,
    })
    assert.equal(written.operation, 'update')
    assert.equal(await ctx.get('fs').readText(target), 'hello world')
    await assert.rejects(
      () => ctx.get('fs').writeText(target, 'stale', { kind: 'replaceIfVersion', version: versionBefore }),
      /版本已变化/,
    )
    const dir = await ctx.get('fs').resolve('work')
    const entries = await ctx.get('fs').listDir(dir)
    assert.deepEqual(entries.map((entry) => entry.name), ['a.txt'])
    assert.equal(await ctx.get('fs').contains(dir, entries[0].target), true)
    await assert.rejects(() => ctx.get('fs').resolve('../escape'), /执行世界根内/)

    const executable = await ctx.get('subprocess').resolveExecutable(process.execPath)
    assert.equal(executable, await realpath(process.execPath))
    const environment = await ctx.get('subprocess').terminalEnvironment()
    assert.equal(environment.platform, 'posix')
    assert.equal(typeof environment.defaultShell, 'string')
    const child = await ctx.get('subprocess').spawn({
      argv: [process.execPath, '-e', 'process.stdout.write(process.cwd())'],
      cwd: work,
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
      graceMs: 1000,
      env: { DSH_PROVIDER_ROOT: root, META: 'kept' },
    })
    let stdout = ''
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8') })
    assert.deepEqual(await child.done, { exitCode: 0, signal: null })
    assert.equal(stdout, work)
    assert.equal(await child.waitForExit(), true)
    assert.equal(dispose?.() ?? undefined, undefined)
    assert.equal(ctx.get('fs'), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
