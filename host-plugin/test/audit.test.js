import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-audit-'))

const { appendAudit, appendPluginAudit } = await import('../src/audit.js')

const auditPath = () => join(process.env.DSH_HOME, 'storages', 'dsh-mobile-gateway', 'audit.jsonl')

function records() {
  const text = readFileSync(auditPath(), 'utf8').trim()
  return text === '' ? [] : text.split('\n').map((line) => JSON.parse(line))
}

test('writes redacted device records without extra fields or secrets', () => {
  appendAudit({
    deviceId: 'dev_0123456789abcdef',
    action: 'device-rename',
    targetId: 'dev_fedcba9876543210',
    result: 'ok',
    name: 'do-not-log-device-name',
    token: 'do-not-log-token',
  })
  const last = records().at(-1)
  assert.deepEqual(Object.keys(last).sort(), ['action', 'deviceId', 'result', 'targetId', 'time'])
  assert.equal(last.deviceId, 'dev_0123456789abcdef')
  assert.equal(last.action, 'device-rename')
  assert.equal(last.targetId, 'dev_fedcba9876543210')
  assert.equal(last.result, 'ok')
  assert.equal('enabled' in last, false)
  const text = readFileSync(auditPath(), 'utf8')
  assert.equal(text.includes('do-not-log-device-name'), false)
  assert.equal(text.includes('do-not-log-token'), false)
  assert.equal(statSync(auditPath()).mode & 0o777, 0o600)
})

test('toggle audits keep enabled while other actions omit it', () => {
  appendPluginAudit({ deviceId: 'dev_0123456789abcdef', action: 'plugin', targetId: 'entry-1', enabled: false, result: 'ok' })
  appendAudit({ deviceId: 'dev_0123456789abcdef', action: 'terminal-open', targetId: 's1/t1', result: 'ok' })
  const rows = records().slice(-2)
  assert.equal(rows[0].enabled, false)
  assert.equal(rows[0].action, 'plugin')
  assert.equal('enabled' in rows[1], false)
  assert.equal(rows[1].action, 'terminal-open')
})

test('sanitizes ids, rejects malformed entries and never throws', () => {
  const before = records().length
  appendAudit(null)
  appendAudit({ action: 'Bad Action', targetId: 'x', result: 'ok' })
  appendAudit({ action: 'device-scope', targetId: 'bad\nline\x00id', result: 'ok' })
  const rows = records()
  assert.equal(rows.length, before + 1)
  const last = rows.at(-1)
  assert.equal(last.targetId, 'badlineid')
  assert.equal(last.result, 'ok')
  assert.equal(appendAudit({ action: 'ok' }), undefined)
})

test('rotates the audit log at five MiB', () => {
  const file = auditPath()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, Buffer.alloc(5 * 1024 * 1024, 0x0a), { mode: 0o600 })
  appendAudit({ action: 'device-revoke', targetId: 'dev_0123456789abcdef', result: 'ok' })
  assert.equal(existsSync(`${file}.1`), true)
  assert.ok(statSync(file).size < 1024)
  assert.equal(statSync(file).mode & 0o777, 0o600)
})
