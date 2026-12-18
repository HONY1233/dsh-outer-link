import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { DEFAULT_CONFIG, identityPath, loadConfig, normalizeConfig, persistIdentity, readIdentity, saveConfig } = await import('../../lib/mobile-v1/config.js')
const { mountMobileV1 } = await import('../../lib/mobile-v1/index.js')

function tempDir(prefix = 'dsh-mobile-v1-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

const TEST_HOME = tempDir('dsh-mobile-v1-config-home-')
process.env.DSH_HOME = TEST_HOME
test.after(() => rmSync(TEST_HOME, { recursive: true, force: true }))

function fakeContext() {
  const routes = []
  const upgrades = []
  const disposers = []
  const logs = []
  return {
    routes,
    upgrades,
    disposers,
    logs,
    ctx: {
      logger: {
        info: (...args) => logs.push(['info', ...args]),
        warn: (...args) => logs.push(['warn', ...args]),
        error: (...args) => logs.push(['error', ...args]),
      },
      effect(factory) {
        const dispose = factory()
        disposers.push(dispose)
        return dispose
      },
      on() {
        return () => true
      },
      webServer: {
        port: 3090,
        host: '127.0.0.1',
        register(route) {
          routes.push(route)
          return () => {}
        },
        registerUpgrade(route) {
          upgrades.push(route)
          return () => {
            const index = upgrades.indexOf(route)
            if (index >= 0) upgrades.splice(index, 1)
          }
        },
      },
    },
  }
}

test('a missing config file is valid and disabled by default', () => {
  const dir = tempDir()
  const config = loadConfig({ instanceId: 'host1234', instanceName: 'WSL' }, { path: join(dir, 'mobile-v1.json') })
  assert.equal(config.enabled, false)
  assert.equal(DEFAULT_CONFIG.enabled, false)
  assert.equal(config.basePath, '/api/mobile/v1')
  assert.equal(config.instanceId, 'host1234')
  assert.equal(config.instanceName, 'WSL')
  assert.equal(config.ingress.enabled, false)
  assert.equal(config.cloudflare.enabled, false)
  rmSync(dir, { recursive: true, force: true })
})

test('a malformed config file fails loud and names the file', () => {
  const dir = tempDir()
  const path = join(dir, 'mobile-v1.json')
  writeFileSync(path, '{not json')
  assert.throws(() => loadConfig({}, { path }), (error) => /dsh-mobile-v1: cannot read/.test(error.message) && error.message.includes(path))
  writeFileSync(path, '[]')
  assert.throws(() => loadConfig({}, { path }), /must contain a JSON object/)
  rmSync(dir, { recursive: true, force: true })
})

test('saveConfig writes atomically with 0600 permissions and round-trips', () => {
  const dir = tempDir()
  const path = join(dir, 'nested', 'mobile-v1.json')
  saveConfig({ enabled: true, instanceId: 'fixed1', ingress: { enabled: false }, discovery: { enabled: false } }, { path })
  assert.equal(statSync(path).mode & 0o777, 0o600)
  const config = loadConfig({}, { path })
  assert.equal(config.enabled, true)
  assert.equal(config.instanceId, 'fixed1')
  assert.equal(config.discovery.enabled, false)
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(raw.enabled, true)
  assert.equal(raw.contract, undefined, 'internal contract field is not persisted')
  assert.throws(() => saveConfig({ ingress: { port: 0 } }, { path }), /ingress\.port/)
  assert.throws(() => saveConfig({ cloudflare: { edgeIpVersion: '7' } }, { path }), /edgeIpVersion/)
  rmSync(dir, { recursive: true, force: true })
})

test('config path honours DSH_MOBILE_V1_CONFIG', () => {
  const dir = tempDir()
  const path = join(dir, 'custom.json')
  writeFileSync(path, JSON.stringify({ enabled: true, instanceId: 'envtest' }))
  const config = loadConfig({}, { env: { DSH_MOBILE_V1_CONFIG: path } })
  assert.equal(config.enabled, true)
  assert.equal(config.instanceId, 'envtest')
  rmSync(dir, { recursive: true, force: true })
})

test('mountMobileV1 keeps v1 off when disabled or malformed', () => {
  const dir = tempDir()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const disabled = fakeContext()
    const result = mountMobileV1(disabled.ctx, { instanceId: 'host1234' })
    assert.equal(result.enabled, false)
    assert.deepEqual(disabled.routes, [])
    assert.deepEqual(disabled.upgrades, [])

    writeFileSync(join(dir, 'mobile-v1.json'), '{broken')
    const malformed = fakeContext()
    const rejected = mountMobileV1(malformed.ctx, { instanceId: 'host1234' })
    assert.equal(rejected, null)
    assert.deepEqual(malformed.routes, [])
    assert.ok(malformed.logs.some(([level, message]) => level === 'error' && /config rejected/.test(message)))
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('mountMobileV1 registers v1 routes and signaling when enabled', () => {
  const dir = tempDir()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    saveConfig({ enabled: true, instanceId: 'mount1', discovery: { enabled: false }, rtc: { enabled: true } }, { path: join(dir, 'mobile-v1.json') })
    const { ctx, routes, upgrades } = fakeContext()
    const result = mountMobileV1(ctx, { instanceId: 'host1234', instanceName: 'Host', webPort: 3090 })
    assert.equal(result.enabled, true)
    assert.equal(result.config.instanceId, 'mount1')
    assert.deepEqual(routes.map((route) => `${route.kind}:${route.path}`).sort(), [
      'exact:/__mobile_v1/pair',
      'exact:/__mobile_v1/providers',
      'exact:/api/mobile/v1/capabilities',
      'exact:/api/mobile/v1/commands',
      'exact:/api/mobile/v1/connection',
      'exact:/api/mobile/v1/connection/rehandshake',
      'exact:/api/mobile/v1/cordis/inspect',
      'exact:/api/mobile/v1/feedback/messages',
      'exact:/api/mobile/v1/feedback/messages/delete',
      'exact:/api/mobile/v1/feedback/messages/put',
      'exact:/api/mobile/v1/feedback/session',
      'exact:/api/mobile/v1/file-references',
      'exact:/api/mobile/v1/health',
      'exact:/api/mobile/v1/lsp/query',
      'exact:/api/mobile/v1/pair/claim',
      'exact:/api/mobile/v1/permission-presets',
      'exact:/api/mobile/v1/schedule/catalog',
      'exact:/api/mobile/v1/schedule/create',
      'exact:/api/mobile/v1/schedule/delete',
      'exact:/api/mobile/v1/schedule/history',
      'exact:/api/mobile/v1/schedule/list',
      'exact:/api/mobile/v1/schedule/pause',
      'exact:/api/mobile/v1/schedule/resume',
      'exact:/api/mobile/v1/schedule/run',
      'exact:/api/mobile/v1/schedule/update',
      'exact:/api/mobile/v1/schedule/view',
      'exact:/api/mobile/v1/session-references',
      'exact:/api/mobile/v1/session/goal',
      'exact:/api/mobile/v1/skills',
      'exact:/api/mobile/v1/stream',
      'prefix:/api/mobile/v1/approvals',
      'prefix:/api/mobile/v1/devices',
      'prefix:/api/mobile/v1/files',
      'prefix:/api/mobile/v1/plugins',
      'prefix:/api/mobile/v1/privileged',
      'prefix:/api/mobile/v1/questions',
      'prefix:/api/mobile/v1/sessions',
      'prefix:/api/mobile/v1/workspaces',
    ])
    assert.deepEqual(upgrades.map((route) => route.path), ['/rtc/ws'])
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('normalizeConfig rejects non-boolean enabled', () => {
  assert.throws(() => normalizeConfig({ enabled: 'yes' }), /enabled must be a boolean/)
})

test('resolved instance identity is persisted for offline pairing CLI', () => {
  const dir = tempDir()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const path = join(dir, 'mobile-v1.json')
    assert.throws(() => loadConfig({}, { path, requireIdentity: true }), /instanceId 未配置/)
    const fromHost = loadConfig({ instanceId: 'host9876' }, { path })
    assert.equal(fromHost.instanceId, 'host9876')
    const identityFile = identityPath()
    assert.equal(statSync(identityFile).mode & 0o777, 0o600)
    assert.equal(readIdentity(), 'host9876')
    const offline = loadConfig({}, { path, requireIdentity: true })
    assert.equal(offline.instanceId, 'host9876')
    const overridden = loadConfig({}, { path, requireIdentity: true, persistIdentity: false })
    assert.equal(overridden.instanceId, 'host9876')
    persistIdentity('next1234')
    assert.equal(readIdentity(), 'next1234')
    assert.ok(!existsSync(join(dir, 'nope')))
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})
