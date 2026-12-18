import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const { persistIdentity } = await import('../../lib/mobile-v1/config.js')

const CLI = fileURLToPath(new URL('../../tools/pair-v1.mjs', import.meta.url))

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
}

function decodePairUri(uri) {
  assert.ok(uri.startsWith('dshpair://v1?data='))
  return JSON.parse(Buffer.from(uri.slice('dshpair://v1?data='.length), 'base64url').toString('utf8'))
}

test('pair CLI issues a one-shot v1 ticket from configured identity and URLs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-cli-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    writeFileSync(join(dir, 'mobile-v1.json'), JSON.stringify({
      enabled: true,
      instanceId: 'cli1',
      instanceName: 'CLI Host',
      ingress: { enabled: true, host: '0.0.0.0', port: 51887 },
    }))
    const result = runCli(['new', '--json', '--url', 'http://192.168.1.20:51887', '--url', 'https://dsh.example.com'], { DSH_HOME: dir })
    assert.equal(result.status, 0, result.stderr)
    const output = JSON.parse(result.stdout)
    assert.equal(output.instanceId, 'cli1')
    assert.ok(output.ticket.length > 20)
    assert.ok(output.expiresAt > Date.now())
    const payload = decodePairUri(output.uri)
    assert.equal(payload.proto, 1)
    assert.equal(payload.instanceId, 'cli1')
    assert.equal(payload.name, 'CLI Host')
    assert.deepEqual(payload.urls, ['http://192.168.1.20:51887', 'https://dsh.example.com'])
    const ticket = JSON.parse(readFileSync(join(dir, 'storages', 'dsh-mobile-v1', 'pairing.json'), 'utf8'))
    assert.equal(ticket.instanceId, 'cli1')
    assert.equal(ticket.ticket, output.ticket)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('pair CLI follows the identity persisted by the host and never invents one silently', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-cli-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const missing = runCli(['new', '--json'], { DSH_HOME: dir })
    assert.notEqual(missing.status, 0)
    assert.match(missing.stderr, /instanceId 未配置/)
    persistIdentity('host2468')
    const result = runCli(['new', '--json', '--check'], { DSH_HOME: dir })
    assert.equal(result.status, 0, result.stderr)
    const check = JSON.parse(result.stdout)
    assert.equal(check.instanceId, 'host2468')
    assert.equal(check.ok, true)
    assert.ok(!existsSync(join(dir, 'storages', 'dsh-mobile-v1', 'pairing.json')), '--check does not issue a ticket')
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('pair CLI --instance override works offline without persisting identity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-cli-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const result = runCli(['new', '--instance', 'dev4001', '--url', 'http://127.0.0.1:51887', '--json'], { DSH_HOME: dir })
    assert.equal(result.status, 0, result.stderr)
    const payload = decodePairUri(JSON.parse(result.stdout).uri)
    assert.equal(payload.instanceId, 'dev4001')
    assert.equal(payload.urls[0], 'http://127.0.0.1:51887')
    assert.ok(!existsSync(join(dir, 'storages', 'dsh-mobile-v1', 'identity.json')))
    const bad = runCli(['new', '--instance', 'dev4001', '--url', 'ftp://example.com', '--json'], { DSH_HOME: dir })
    assert.notEqual(bad.status, 0)
    assert.match(bad.stderr, /只支持 http/)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})
