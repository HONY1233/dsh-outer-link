import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  MAX_SESSION_LOG_LINE_BYTES,
  buildLocalEditionLines,
  createInstallCache,
  createLocalExporter,
  createLowBatteryPolicy,
  createSessionLog,
  isDurableEventType,
  sessionLogPath,
} from '../../lib/mobile-v1/local-lifecycle.js'
import { createLocalHostSession } from '../../lib/mobile-v1/local-host.js'

function tempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

test('session JSONL store writes durable events only and rebuilds without jobs', () => {
  const root = tempDir('dsh-local-log-')
  const log = createSessionLog({ sessionRoot: root })
  assert.equal(isDurableEventType('assistant/chunk'), false)
  assert.equal(isDurableEventType('assistant/message'), true)
  assert.equal(log.append('s1', { type: 'turn/start', seq: 1, data: { turn: 1 } }).written, true)
  assert.equal(log.append('s1', { type: 'assistant/message', seq: 2, data: { text: 'hello' } }).written, true)
  assert.equal(log.append('s1', { type: 'assistant/chunk', seq: 2, data: { text: 'partial' } }).written, false)
  assert.equal(log.append('s1', { type: 'approval/requested', seq: 2, data: {} }).written, false)
  assert.equal(log.append('s1', { type: 'session/heartbeat', seq: 2, data: {} }).written, false)

  const read = log.read('s1')
  assert.equal(read.ok, true)
  assert.deepEqual(read.events.map((event) => event.type), ['turn/start', 'assistant/message'])
  const rebuilt = log.rebuild('s1')
  assert.equal(rebuilt.ok, true)
  assert.deepEqual(rebuilt.jobs, [])
  assert.equal(rebuilt.jobsResurrected, false)
  assert.deepEqual(rebuilt.interruptedTurns, [1])
  assert.deepEqual(log.listSessions(), ['s1'])
  assert.equal(statSync(log.pathFor('s1')).mode & 0o777, 0o600)

  assert.throws(() => sessionLogPath(root, '../escape'), /invalid local session id/)
  assert.throws(() => sessionLogPath('relative/root', 's1'), /absolute path/)
  assert.equal(log.append('s1', { type: 'assistant/message', seq: 3, data: { blob: 'x'.repeat(MAX_SESSION_LOG_LINE_BYTES) } }).code, 'session-event-too-large')

  writeFileSync(join(root, 'bad.jsonl'), '{not json}\n')
  assert.deepEqual(log.read('bad'), { ok: false, code: 'session-log-corrupt' })
  assert.deepEqual(log.rebuild('bad'), { ok: false, code: 'session-log-corrupt' })
})

test('install cache is versioned and keyed by edition and instanceId without touching session root', () => {
  const root = tempDir('dsh-local-cache-')
  const sessionRoot = tempDir('dsh-local-sessions-')
  const marker = join(sessionRoot, 's1.jsonl')
  writeFileSync(marker, 'preserved')
  const cache = createInstallCache({ root })
  assert.notEqual(cache.key('remote', 'i1'), cache.key('local', 'i1'))
  assert.notEqual(cache.key('local', 'i1'), cache.key('local', 'i2'))
  assert.deepEqual(cache.load({ edition: 'local', instanceId: 'i1' }), { ok: true, hit: false, reset: false })
  cache.save({ edition: 'local', instanceId: 'i1', data: { draft: 'a' } })
  assert.deepEqual(cache.load({ edition: 'local', instanceId: 'i1' }), {
    ok: true,
    hit: true,
    data: { draft: 'a' },
    reset: false,
  })
  assert.equal(cache.load({ edition: 'remote', instanceId: 'i1' }).hit, false)

  const file = join(root, cache.key('local', 'i1'))
  writeFileSync(file, JSON.stringify({ schema: 0, edition: 'local', instanceId: 'i1', data: { old: true } }))
  assert.deepEqual(cache.load({ edition: 'local', instanceId: 'i1' }), { ok: true, hit: false, reset: true })
  const reconciled = cache.reconcile({ edition: 'local', instanceId: 'i1', sessionRoot })
  assert.equal(reconciled.ok, true)
  assert.equal(reconciled.sessionRootPreserved, true)
  assert.equal(reconciled.cacheReset, false)
  assert.equal(readFileSync(marker, 'utf8'), 'preserved')
  assert.equal(cache.reconcile({ edition: 'local', instanceId: 'i1', sessionRoot: 'relative' }).ok, false)
  assert.throws(() => cache.key('other', 'i1'), /edition/)
})

test('low battery pauses chunks and probes only, never stops the engine or changes phase', () => {
  const policy = createLowBatteryPolicy()
  const low = policy.evaluate({ level: 0.1, charging: false })
  assert.equal(low.low, true)
  assert.equal(low.allowChunks, false)
  assert.equal(low.allowProbes, false)
  assert.equal(low.allowInteractive, true)
  assert.equal(low.engineKeepRunning, true)
  assert.equal(low.phaseUnchanged, true)
  assert.equal(policy.budgetBytes(50 * 1024 * 1024, { level: 0.1, charging: false }), 0)
  const charging = policy.evaluate({ level: 0.1, charging: true })
  assert.equal(charging.low, false)
  assert.equal(charging.allowChunks, true)
  assert.equal(policy.budgetBytes(50 * 1024 * 1024, { level: 0.1, charging: true }), 50 * 1024 * 1024)
  assert.equal(policy.evaluate({ level: 0.8, charging: false }).allowChunks, true)
  assert.throws(() => policy.budgetBytes(-1, { level: 1 }), /base budget/)
})

test('explicit export writes redacted durable events and excludes credentials', () => {
  const root = tempDir('dsh-local-export-')
  const outDir = tempDir('dsh-local-out-')
  const log = createSessionLog({ sessionRoot: root })
  log.append('s1', {
    type: 'assistant/message',
    seq: 1,
    data: { text: 'Authorization: Bearer secret-token', apiKey: 'do-not-export', nested: { cookie: 'c' } },
  })
  log.append('s1', { type: 'assistant/chunk', seq: 1, data: { text: 'ephemeral' } })
  const exporter = createLocalExporter({ sessionRoot: root })
  const built = exporter.build({ edition: 'local', instanceId: 'i1', now: 123 })
  assert.equal(built.ok, true)
  assert.equal(built.bundle.schema, 1)
  assert.equal(built.bundle.sessions.length, 1)
  assert.deepEqual(built.bundle.jobs, [])
  const serialized = JSON.stringify(built.bundle)
  assert.equal(serialized.includes('secret-token'), false)
  assert.equal(serialized.includes('do-not-export'), false)
  assert.equal(serialized.includes('ephemeral'), false)
  assert.ok(built.bundle.warnings.includes('export-excludes-credentials-and-jobs'))

  const outputPath = join(outDir, 'export.json')
  const written = exporter.write({ edition: 'local', instanceId: 'i1', outputPath, now: 123 })
  assert.equal(written.ok, true)
  assert.equal(written.sessionCount, 1)
  assert.equal(statSync(outputPath).mode & 0o777, 0o600)
  assert.equal(exporter.write({ edition: 'other', instanceId: 'i1', outputPath }).code, 'export-invalid')
})

test('local edition lines are loopback-only by default and accept validated outbound lines', () => {
  const lines = buildLocalEditionLines({ port: 43123 })
  assert.deepEqual(lines, [{
    url: 'http://127.0.0.1:43123',
    name: '本机',
    transport: 'http',
    source: 'host',
    channel: 'lan',
  }])
  const withOutbound = buildLocalEditionLines({
    port: 43123,
    outboundLines: [
      { url: 'http://127.0.0.1:43123', channel: 'lan', name: 'dup' },
      { url: 'https://example.test/mobile', channel: 'cloudflared', name: 'Tunnel' },
      { url: 'http://insecure.example.test', channel: 'cloudflared', name: 'bad' },
      { url: 'https://mesh.example.test', channel: 'unknown', name: 'bad' },
    ],
  })
  assert.deepEqual(withOutbound.map((line) => line.url), ['http://127.0.0.1:43123', 'https://example.test/mobile'])
  assert.equal(withOutbound[1].channel, 'cloudflared')

  const root = tempDir('dsh-local-host-lines-')
  const session = createLocalHostSession({
    env: {
      DSH_HOME: join(root, 'home'),
      DSH_CORDIS_CONFIG: join(root, 'cordis.yml'),
      DSH_SESSION_ROOT: join(root, 'sessions'),
    },
    instanceId: 'local1',
    authority: 'http://127.0.0.1:4567',
    port: 4567,
    runtimeClosureHash: 'a'.repeat(32),
    outboundLines: [{ url: 'https://example.test', channel: 'zeronews', name: 'ZeroNews' }],
  })
  assert.equal(session.ok, true)
  assert.equal(session.session.lines().length, 2)
  assert.equal(session.session.lines()[0].url, 'http://127.0.0.1:4567')
})
