import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { verifyApiCookie, verifySixStepCookie } from '../../lib/mobile-v1/auth/official-cookie.js'
import { createLocalHostSession, installLocalHostRoutes } from '../../lib/mobile-v1/local-host.js'

function localEnv() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-local-host-'))
  return {
    root,
    env: {
      DSH_HOME: join(root, 'home'),
      DSH_CORDIS_CONFIG: join(root, 'cordis.yml'),
      DSH_SESSION_ROOT: join(root, 'sessions'),
      DSH_CWD: join(root, 'sessions'),
    },
  }
}

function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    writeHead(status, headers = {}) { this.statusCode = status; this.headers = headers; this.headersSent = true },
    end(chunk) { if (chunk !== undefined) chunks.push(Buffer.from(chunk)) },
    body() { return Buffer.concat(chunks).toString('utf8') },
  }
}

test('local host session fails closed without explicit environment triple', () => {
  const missing = createLocalHostSession({
    env: {},
    instanceId: 'local1',
    authority: 'http://127.0.0.1:4567',
    port: 4567,
    runtimeClosureHash: 'a'.repeat(32),
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'local-config-missing')
  assert.deepEqual(missing.missing, ['DSH_HOME', 'DSH_CORDIS_CONFIG', 'DSH_SESSION_ROOT'])

  const baseEnv = {
    DSH_HOME: '/tmp/dsh-home-test',
    DSH_CORDIS_CONFIG: '/tmp/dsh-cordis-test.yml',
    DSH_SESSION_ROOT: '/tmp/dsh-sessions-test',
  }
  for (const key of ['DSH_HOME', 'DSH_CORDIS_CONFIG', 'DSH_SESSION_ROOT']) {
    const env = { ...baseEnv }
    delete env[key]
    const result = createLocalHostSession({
      env,
      instanceId: 'local1',
      authority: 'http://127.0.0.1:4567',
      port: 4567,
      runtimeClosureHash: 'a'.repeat(32),
    })
    assert.equal(result.ok, false, key)
    assert.equal(result.code, 'local-config-missing', key)
    assert.deepEqual(result.missing, [key], key)
  }

  const legacy = createLocalHostSession({
    env: {
      DSH_HOME: join(homedir(), '.dsh'),
      DSH_CORDIS_CONFIG: join(homedir(), '.dsh', 'cordis.yml'),
      DSH_SESSION_ROOT: join(homedir(), '.dsh', 'sessions'),
    },
    instanceId: 'local1',
    authority: 'http://127.0.0.1:4567',
    port: 4567,
    runtimeClosureHash: 'a'.repeat(32),
  })
  assert.equal(legacy.ok, false)
  assert.equal(legacy.code, 'local-config-invalid')
})

test('local host session wires cookie exchange, edition key and closure-change rejection', async () => {
  const { env } = localEnv()
  const input = {
    env,
    instanceId: 'local1',
    authority: 'http://127.0.0.1:4567',
    port: 4567,
    runtimeClosureHash: 'b'.repeat(32),
    cliAssetsHash: 'c'.repeat(32),
    launchToken: 'local-launch-token',
    cookieSecret: 'local-cookie-secret',
    releaseId: 'rel-1',
    officialMethods: { 'host.describe': () => ({ ok: true, value: { ready: true } }) },
  }
  const created = createLocalHostSession(input)
  assert.equal(created.ok, true)
  const session = created.session
  assert.equal(session.edition, 'local')
  assert.equal(session.launch.dshHome, env.DSH_HOME)
  assert.equal(session.launch.loopbackCookiePath, '/')
  assert.deepEqual(session.arbiter.active(), { edition: 'local', instanceId: 'local1' })
  assert.equal(session.snapshotMatches({ edition: 'local', instanceId: 'local1' }), true)
  assert.equal(session.snapshotMatches({ edition: 'localhost', instanceId: 'local1' }), false)
  assert.equal(session.snapshotMatches({ edition: 'local', instanceId: 'other' }), false)
  assert.equal(session.snapshotMatches(null), false)
  assert.equal(session.diagnostics().edition, 'local')
  assert.deepEqual(session.activeEdition(), { edition: 'local', instanceId: 'local1' })
  assert.equal(session.linesRevision(), 1)
  assert.deepEqual(session.lines(), [{
    url: 'http://127.0.0.1:4567',
    name: '本机',
    transport: 'http',
    source: 'host',
    channel: 'lan',
  }])
  assert.deepEqual(session.closure(), {
    releaseId: 'rel-1',
    runtimeClosureHash: 'b'.repeat(32),
    cliAssetsHash: 'c'.repeat(32),
  })
  const capabilities = session.capabilities()
  assert.equal(capabilities.proto, 1)
  assert.equal(capabilities.edition, 'local')
  assert.equal(capabilities.linesRevision, 1)
  assert.deepEqual(capabilities.features, [])
  assert.equal(capabilities.sandboxProviderState, 'absent')
  assert.equal(capabilities.answererState, 'stub')
  assert.equal(capabilities.host.instanceId, 'local1')
  assert.deepEqual(capabilities.lines, session.lines())
  assert.equal(JSON.stringify(capabilities).includes('local-launch-token'), false)
  assert.equal(JSON.stringify(capabilities).includes('local-cookie-secret'), false)

  const switched = session.selectEdition('remote', 'remote-1')
  assert.equal(switched.switched, true)
  assert.equal(switched.resetPending, true)
  assert.equal(session.snapshotMatches({ edition: 'local', instanceId: 'local1' }), false)
  assert.equal(session.snapshotMatches({ edition: 'remote', instanceId: 'remote-1' }), true)
  const back = session.selectEdition('local', 'local1')
  assert.equal(back.switched, true)
  assert.equal(session.snapshotMatches({ edition: 'local', instanceId: 'local1' }), true)

  // Closure changes require a new releaseId; unchanged closure is accepted.
  assert.equal(session.acceptsRelease({ releaseId: 'rel-1', runtimeClosureHash: 'b'.repeat(32), cliAssetsHash: 'c'.repeat(32) }), true)
  assert.equal(session.acceptsRelease({ releaseId: 'rel-1', runtimeClosureHash: 'd'.repeat(32), cliAssetsHash: 'c'.repeat(32) }), false)
  assert.equal(session.acceptsRelease({ releaseId: 'rel-2', runtimeClosureHash: 'd'.repeat(32), cliAssetsHash: 'c'.repeat(32) }), true)

  const exchangeRes = mockResponse()
  const handled = session.host.handleIndexExchange({
    method: 'GET',
    url: '/?token=local-launch-token',
    headers: { host: '127.0.0.1:4567' },
  }, exchangeRes)
  assert.equal(handled, true)
  assert.equal(exchangeRes.statusCode, 303)
  const setCookie = exchangeRes.headers['set-cookie']
  assert.match(setCookie, /HttpOnly/)
  const cookieValue = setCookie.split(';')[0]
  const verified = verifySixStepCookie({
    cookieHeader: cookieValue,
    secret: 'local-cookie-secret',
    authority: 'http://127.0.0.1:4567',
  })
  assert.equal(verified.ok, true)

  const badExchange = mockResponse()
  session.host.handleIndexExchange({
    method: 'GET',
    url: '/?token=wrong',
    headers: { host: '127.0.0.1:4567' },
  }, badExchange)
  assert.equal(badExchange.statusCode, 401)

  const downlink = mockResponse()
  await session.host.handleHttp({ method: 'GET', url: '/api/events.host', headers: { cookie: cookieValue } }, downlink)
  assert.equal(downlink.statusCode, 426)

  const connectRes = mockResponse()
  const connectHandled = session.host.handleConnect({
    method: 'GET',
    url: '/connect?token=local-launch-token&interactions=answer',
    headers: { host: '127.0.0.1:4567' },
  }, connectRes)
  assert.equal(connectHandled, true)
  assert.equal(connectRes.statusCode, 302)
  assert.equal(connectRes.headers.location, './api/remote.mux')
  const apiCookie = connectRes.headers['set-cookie'].split(';')[0]
  const apiVerified = verifyApiCookie({
    cookieHeader: apiCookie,
    secret: 'local-cookie-secret',
    authority: 'http://127.0.0.1:4567',
  })
  assert.equal(apiVerified.ok, true)
  assert.equal(session.host.operatorCount(), 1)
  const apiDownlink = mockResponse()
  await session.host.handleHttp({ method: 'GET', url: '/api/events.host', headers: { cookie: apiCookie } }, apiDownlink)
  assert.equal(apiDownlink.statusCode, 426)
  await session.close()
  assert.equal(session.host.operatorCount(), 0)
})

test('installLocalHostRoutes registers single-hop exchange, official API and downlink upgrades', () => {
  const { env } = localEnv()
  const created = createLocalHostSession({
    env,
    instanceId: 'local2',
    authority: 'http://127.0.0.1:4568',
    port: 4568,
    runtimeClosureHash: 'e'.repeat(32),
  })
  assert.equal(created.ok, true)
  const routes = []
  const upgrades = []
  const effects = []
  const ctx = {
    effect(factory) { const dispose = factory(); effects.push(dispose); return dispose },
    webServer: {
      register(route) { routes.push(route); return () => {} },
      registerUpgrade(route) { upgrades.push(route); return () => {} },
    },
  }
  const host = installLocalHostRoutes(ctx, created.session)
  assert.equal(host, created.session.host)
  assert.deepEqual(routes.map((route) => route.path).sort(), ['/', '/api/', '/api/events.host', '/api/events.mux', '/connect'])
  assert.deepEqual(upgrades.map((route) => route.path).sort(), ['/api/events.host', '/api/events.mux'])
  for (const route of routes) assert.equal(route.auth, 'anonymous')
  for (const route of upgrades) assert.equal(route.auth, 'anonymous')
})
