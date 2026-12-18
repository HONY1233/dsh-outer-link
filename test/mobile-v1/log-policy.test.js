import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createFileBootstrapRuntime } from '../../lib/mobile-v1/bootstrap-runtime.js'
import {
  LOG_MAX_BYTES,
  LOG_MAX_FILES,
  LOG_RETENTION_MS,
  createAuditLog,
  createDiagnosticLog,
  formatUtc8Timestamp,
} from '../../lib/mobile-v1/log-policy.js'

test('diagnostic timestamps are fixed UTC+8 ISO strings independent of host timezone', () => {
  assert.equal(LOG_MAX_BYTES, 1024 * 1024)
  assert.equal(LOG_MAX_FILES, 3)
  assert.equal(LOG_RETENTION_MS, 7 * 24 * 60 * 60 * 1000)
  assert.equal(formatUtc8Timestamp(0), '1970-01-01T08:00:00.000+08:00')
  assert.equal(formatUtc8Timestamp(Date.UTC(2026, 0, 2, 23, 4, 5, 6)), '2026-01-03T07:04:05.006+08:00')
  assert.equal(formatUtc8Timestamp(new Date(Date.UTC(2026, 11, 31, 16, 30, 0, 0))), '2027-01-01T00:30:00.000+08:00')
  assert.throws(() => formatUtc8Timestamp(Number.NaN), /invalid log timestamp/)
})

test('diagnostic log rotates at maxBytes x maxFiles and redacts through the single tap', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-log-policy-'))
  try {
    const log = createDiagnosticLog({
      dir,
      maxBytes: 360,
      maxFiles: 3,
      retentionMs: LOG_RETENTION_MS,
    })
    for (let i = 0; i < 24; i += 1) {
      log.write(i % 5 === 0 ? 'warn' : 'info', `event ${i}`, {
        token: `secret-token-${i}`,
        details: { path: '/private/value' },
        bootstrapFailure: 'ASSET_MISSING',
      })
    }
    const names = readdirSync(dir).sort()
    assert.deepEqual(names, ['diagnostic.log', 'diagnostic.log.1', 'diagnostic.log.2'])
    for (const name of names) {
      const path = join(dir, name)
      assert.ok(statSync(path).size <= 360, `${name} stays within maxBytes`)
      assert.equal(statSync(path).mode & 0o777, 0o600)
      const text = readFileSync(path, 'utf8')
      assert.ok(!text.includes('secret-token'))
      assert.ok(!text.includes('/private/value'))
      for (const line of text.split('\n')) {
        if (line.trim() === '') continue
        const record = JSON.parse(line)
        assert.match(record.time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+08:00$/)
        assert.equal(record.token, '[redacted]')
        assert.equal('details' in record, false)
      }
    }
    const recent = log.read(5)
    assert.equal(recent.length, 5)
    assert.ok(recent.every((record) => /\+08:00$/.test(record.time)))
    assert.equal(recent.at(-1).message, 'event 23')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('oversized records are truncated to one bounded JSON line without leaking secrets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-log-policy-'))
  try {
    const log = createDiagnosticLog({ dir, maxBytes: 160, maxFiles: 3, retentionMs: 0 })
    const big = `prefix Bearer very-secret-bearer-value ${'x'.repeat(1000)}`
    log.write('info', big, { cookie: 'secret-cookie', details: { text: 'private' } })
    const raw = readFileSync(log.path, 'utf8')
    assert.ok(Buffer.byteLength(raw, 'utf8') <= 160)
    assert.ok(!raw.includes('secret-cookie'))
    assert.ok(!raw.includes('very-secret-bearer-value'))
    assert.ok(!raw.includes('private'))
    const record = JSON.parse(raw)
    assert.equal(record.truncated, true)
    assert.match(record.time, /\+08:00$/)
    assert.ok(record.message.length < big.length)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('files older than the retention window are pruned on write and read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-log-policy-'))
  try {
    const log = createDiagnosticLog({ dir, maxBytes: 320, maxFiles: 3, retentionMs: LOG_RETENTION_MS })
    for (let i = 0; i < 12; i += 1) log.write('info', `event ${i}`)
    const old = new Date(Date.now() - LOG_RETENTION_MS - 60_000)
    for (const name of ['diagnostic.log.1', 'diagnostic.log.2']) {
      utimesSync(join(dir, name), old, old)
    }
    assert.ok(log.prune() >= 2)
    assert.equal(readdirSync(dir).includes('diagnostic.log.1'), false)
    assert.equal(readdirSync(dir).includes('diagnostic.log.2'), false)

    const staleOnly = new Date(Date.now() - LOG_RETENTION_MS - 60_000)
    utimesSync(log.path, staleOnly, staleOnly)
    log.write('info', 'fresh event')
    const records = log.read(50)
    assert.equal(records.length, 1)
    assert.equal(records[0].message, 'fresh event')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('bootstrap state transitions write UTC+8 diagnostic entries without free-text details', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-log-bootstrap-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const assetBytes = Buffer.from('#!/bin/sh\necho ok\n', 'utf8')
    const sha256 = createHash('sha256').update(assetBytes).digest('hex')
    const manifestPath = join(dir, 'cli-assets.json')
    writeFileSync(manifestPath, JSON.stringify({
      schema: 1,
      version: '1.0.0',
      assets: [{ name: 'dsh-mobile-cli', version: '1.0.0', os: 'linux', arch: 'x64', sha256, executable: true, readonly: true }],
    }))
    writeFileSync(join(dir, 'dsh-mobile-cli'), assetBytes)
    const runtime = createFileBootstrapRuntime({
      manifestPath,
      assetsDir: dir,
      targetDir: join(dir, 'root'),
      statePath: join(dir, 'state.json'),
      platform: 'linux',
      arch: 'x64',
      startSupervisor: async () => {},
    })
    const state = await runtime.run()
    assert.equal(state.bootstrapState, 'ready')
    const lines = readFileSync(join(dir, 'diagnostic.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    assert.ok(lines.length >= 1)
    const ready = lines.find((line) => line.bootstrapState === 'ready')
    assert.ok(ready)
    assert.match(ready.time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+08:00$/)
    assert.equal(ready.level, 'info')
    assert.equal('details' in ready, false)

    const failingDir = mkdtempSync(join(tmpdir(), 'dsh-log-bootstrap-fail-'))
    const failingManifest = join(failingDir, 'cli-assets.json')
    writeFileSync(failingManifest, JSON.stringify({
      schema: 1,
      version: '1.0.0',
      assets: [{ name: 'dsh-mobile-cli', version: '1.0.0', os: 'linux', arch: 'x64', sha256, executable: true, readonly: true }],
    }))
    writeFileSync(join(failingDir, 'dsh-mobile-cli'), assetBytes)
    const failing = createFileBootstrapRuntime({
      manifestPath: failingManifest,
      assetsDir: failingDir,
      targetDir: join(failingDir, 'root'),
      statePath: join(failingDir, 'state.json'),
      platform: 'linux',
      arch: 'x64',
    })
    const failedState = await failing.run()
    assert.equal(failedState.bootstrapState, 'failed')
    const failedLines = readFileSync(join(failingDir, 'diagnostic.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    const failed = failedLines.find((line) => line.bootstrapState === 'failed')
    assert.ok(failed)
    assert.equal(failed.level, 'warn')
    assert.equal(failed.bootstrapFailure, 'SUPERVISOR_FAILED')
    assert.match(failed.time, /\+08:00$/)
    rmSync(failingDir, { recursive: true, force: true })
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})


test('audit log rotates without sampling, redacts records and retains at least the diagnostic window', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-audit-policy-'))
  try {
    const log = createAuditLog({ dir, maxBytes: 220, maxFiles: 3, retentionMs: 1 })
    for (let i = 0; i < 30; i += 1) {
      log.write({
        at: 1_700_000_000_000 + i,
        command: 'pair',
        operation: `pair-${i}`,
        token: 'credential-secret-value',
        details: { secret: 'free-text' },
      })
    }
    const names = readdirSync(dir).sort()
    assert.deepEqual(names, ['audit.jsonl', 'audit.jsonl.1', 'audit.jsonl.2'])
    let total = 0
    for (const name of names) {
      const path = join(dir, name)
      assert.ok(statSync(path).size <= 220)
      assert.equal(statSync(path).mode & 0o777, 0o600)
      const text = readFileSync(path, 'utf8')
      assert.ok(!text.includes('credential-secret-value'))
      assert.ok(!text.includes('free-text'))
      total += text.split('\n').filter((line) => line.trim() !== '').length
    }
    assert.ok(total >= 3)
    assert.equal(log.count(), total)

    // Even with a tiny override, retention cannot fall below the diagnostic window.
    const old = new Date(Date.now() - LOG_RETENTION_MS - 60_000)
    utimesSync(log.path, old, old)
    assert.ok(log.prune() >= 1)
    assert.equal(existsSync(log.path), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
