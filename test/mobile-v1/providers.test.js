import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { issueOfficialCookie } from '../../lib/mobile-v1/auth/official-cookie.js'
import {
  PROVIDER_STATES,
  createProviderService,
  registerProviderPanelRoutes,
  renderProviderPanel,
} from '../../lib/mobile-v1/providers.js'
import { classifyError } from '../../lib/mobile-v1/error-model.js'

const adminActor = { scope: 'admin', sixStepVerified: true }

test('provider tiles are absent initially and status exposes no credentials', () => {
  const service = createProviderService()
  assert.deepEqual(service.statusRows().map((row) => row.provider), ['tailnet', 'cloudflared', 'zeronews', 'iepose'])
  for (const row of service.statusRows()) {
    assert.equal(row.state, 'absent')
    assert.equal(PROVIDER_STATES.includes(row.state), true)
    assert.deepEqual(row.channels.map((item) => item.published), row.channels.map(() => false))
  }
  assert.equal(service.linesRevision(), 0)
  assert.deepEqual(service.lines(), [])
})

test('provider write requires admin, six-step, confirmation, requestId and audit', () => {
  const service = createProviderService()
  assert.throws(() => service.write({ provider: 'tailnet', action: 'login', actor: { scope: 'viewer', sixStepVerified: true }, confirmed: true, requestId: 'r1' }), /管理员/)
  assert.throws(() => service.write({ provider: 'tailnet', action: 'login', actor: { scope: 'admin', sixStepVerified: false }, confirmed: true, requestId: 'r1' }), /6 步验签/)
  assert.throws(() => service.write({ provider: 'tailnet', action: 'login', actor: adminActor, confirmed: false, requestId: 'r1' }), /二次确认/)
  assert.throws(() => service.write({ provider: 'tailnet', action: 'login', actor: adminActor, confirmed: true, requestId: '' }), /requestId/)
  assert.throws(() => service.write({ provider: 'tailnet', action: 'login', actor: adminActor, confirmed: true, requestId: 'r1' }), /审计/)
})

test('provider state machine bind/degrade/recover/unbind publishes channels and tracks revision', () => {
  const audits = []
  const credentialSinkCalls = []
  const service = createProviderService({ audit: (record) => audits.push(record), credentialSink: (input) => credentialSinkCalls.push(input) })
  const login = service.write({ provider: 'zeronews', action: 'login', actor: adminActor, confirmed: true, requestId: 'z1' })
  assert.equal(login.state, 'authorizing')
  assert.equal(login.linesRevision, 1)

  const bound = service.write({
    provider: 'zeronews',
    action: 'bind',
    actor: adminActor,
    confirmed: true,
    requestId: 'z2',
    payload: {
      credentialRef: 'vault:zeronews-default',
      channels: [{ channel: 'zeronews', url: 'https://fixed.example.com', name: 'Fixed', accessLayer: ['basic-auth', 'ip-allowlist'] }],
    },
  })
  assert.equal(bound.state, 'online')
  assert.equal(bound.linesRevision, 2)
  assert.deepEqual(credentialSinkCalls, [{ provider: 'zeronews', credentialRef: 'vault:zeronews-default' }])

  const lines = service.lines()
  assert.equal(lines.length, 1)
  assert.equal(lines[0].channel, 'zeronews')
  assert.equal(lines[0].rotates, false)
  assert.equal(lines[0].source, 'host')
  assert.deepEqual(lines[0].accessLayer, ['basic-auth', 'ip-allowlist'])
  assert.ok(!JSON.stringify(lines).includes('vault:zeronews-default'))
  assert.ok(!JSON.stringify(service.statusRows()).includes('vault:zeronews-default'))
  assert.ok(!JSON.stringify(audits).includes('vault:zeronews-default'))
  assert.deepEqual(audits.at(-1), { kind: 'panel', provider: 'zeronews', action: 'bind', operation: 'bind' })

  // Replaying the same requestId returns the cached result and does not mutate revision.
  const replay = service.write({ provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'z2', payload: { channels: [{ channel: 'zeronews', url: 'https://other.example.com' }] } })
  assert.equal(replay.replayed, true)
  assert.equal(replay.linesRevision, 2)
  assert.equal(service.linesRevision(), 2)
  assert.equal(service.lines()[0].url, 'https://fixed.example.com/')

  const degraded = service.write({ provider: 'zeronews', action: 'degrade', actor: adminActor, confirmed: true, requestId: 'z3', payload: { reason: 'quota-exhausted' } })
  assert.equal(degraded.state, 'degraded')
  assert.equal(service.lines()[0].state, 'locked')
  assert.equal(service.lines()[0].reason, 'quota-exhausted')
  const recovered = service.write({ provider: 'zeronews', action: 'recover', actor: adminActor, confirmed: true, requestId: 'z4' })
  assert.equal(recovered.state, 'online')
  assert.equal(service.lines()[0].state, undefined)

  const unbound = service.write({ provider: 'zeronews', action: 'unbind', actor: adminActor, confirmed: true, requestId: 'z5' })
  assert.equal(unbound.state, 'revoked')
  assert.deepEqual(service.lines(), [])
  assert.equal(service.linesRevision(), 5)
  assert.equal(service.stateOf('zeronews'), 'revoked')
})

test('provider channel validation enforces HTTPS, closed access layers, quota and mesh rules', () => {
  const service = createProviderService({ audit: () => {} })
  service.write({ provider: 'zeronews', action: 'login', actor: adminActor, confirmed: true, requestId: 'v1' })
  assert.throws(() => service.write({
    provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'v2',
    payload: { channels: [{ channel: 'zeronews', url: 'http://plain.example.com' }] },
  }), /HTTPS/)
  assert.throws(() => service.write({
    provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'v3',
    payload: { channels: [{ channel: 'zeronews', url: 'https://fixed.example.com', quota: { exhausted: true } }] },
  }), /配额/)
  assert.throws(() => service.write({
    provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'v4',
    payload: { channels: [{ channel: 'zeronews', url: 'https://fixed.example.com', regionRejected: true }] },
  }), /访问区域/)
  assert.throws(() => service.write({
    provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'v5',
    payload: { channels: [{ channel: 'iepose-map', url: 'https://mapped.example.com' }] },
  }), /不支持通道/)
  assert.throws(() => service.write({
    provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'v6',
    payload: { channels: [{ channel: 'zeronews', url: 'https://user:pass@fixed.example.com' }] },
  }), /凭据/)

  service.write({ provider: 'iepose', action: 'login', actor: adminActor, confirmed: true, requestId: 'i1' })
  const mesh = service.write({
    provider: 'iepose', action: 'bind', actor: adminActor, confirmed: true, requestId: 'i2',
    payload: {
      clientInstalled: false,
      channels: [
        { channel: 'iepose-map', url: 'https://map.example.com', quota: { requests: 100 } },
        { channel: 'iepose-mesh', url: 'http://100.66.1.2:8080' },
      ],
    },
  })
  assert.equal(mesh.state, 'online')
  const rows = service.lines()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].channel, 'iepose-map')
  assert.equal(rows[0].rotates, true)
  assert.deepEqual(rows[0].quota, { requests: 100 })

  const fresh = createProviderService({ audit: () => {} })
  fresh.write({ provider: 'iepose', action: 'login', actor: adminActor, confirmed: true, requestId: 'm1' })
  assert.throws(() => fresh.write({
    provider: 'iepose', action: 'bind', actor: adminActor, confirmed: true, requestId: 'm2',
    payload: { channels: [{ channel: 'iepose-mesh', url: 'http://127.0.0.1:8080' }] },
  }), /100\.x/)
  const meshOnly = fresh.write({
    provider: 'iepose', action: 'bind', actor: adminActor, confirmed: true, requestId: 'm3',
    payload: { channels: [{ channel: 'iepose-mesh', url: 'http://100.66.1.2:8080', p2p: true }] },
  })
  assert.equal(meshOnly.state, 'online')
  assert.equal(fresh.lines()[0].p2p, true)
})

test('provider state persists owner-only and reloads revision', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-providers-'))
  const statePath = join(dir, 'providers.json')
  const service = createProviderService({ audit: () => {}, statePath })
  service.write({ provider: 'cloudflared', action: 'login', actor: adminActor, confirmed: true, requestId: 'c1' })
  service.write({
    provider: 'cloudflared', action: 'bind', actor: adminActor, confirmed: true, requestId: 'c2',
    payload: { credentialRef: 'vault:cf-default', channels: [{ channel: 'cloudflared', url: 'https://named.example.com', name: 'Named' }] },
  })
  assert.equal(statSync(statePath).mode & 0o777, 0o600)
  assert.equal(statSync(dir).mode & 0o777, 0o700)
  assert.ok(!readFileSync(statePath, 'utf8').includes('credentialRef'))
  const reloaded = createProviderService({ audit: () => {}, statePath })
  assert.equal(reloaded.linesRevision(), 2)
  assert.equal(reloaded.stateOf('cloudflared'), 'online')
  assert.equal(reloaded.lines()[0].url, 'https://named.example.com/')
})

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

function panelRequest({ method = 'GET', url = '/__mobile_v1/providers', headers = {}, body = null }) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3090', ...headers }
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroy = () => {}
  process.nextTick(() => {
    if (body !== null) req.emit('data', Buffer.from(body))
    req.emit('end')
  })
  return req
}

test('localOnly provider panel rejects non-local and anonymous writes, and requires confirmed cookie writes', async () => {
  const service = createProviderService({ audit: () => {} })
  const routes = []
  const ctx = {
    effect(factory) { return factory() },
    webServer: { register(route) { routes.push(route); return () => {} } },
  }
  const secret = 'panel-secret'
  const authority = 'http://127.0.0.1:3090'
  registerProviderPanelRoutes(ctx, service, { cookie: { secret, authority } })
  const route = routes.find((item) => item.path === '/__mobile_v1/providers')
  assert.ok(route)
  assert.equal(route.auth, 'anonymous')

  const html = mockResponse()
  await route.handler(panelRequest({ headers: { accept: 'text/html' } }), html)
  assert.equal(html.statusCode, 200)
  assert.match(html.body(), /登录接口面板/)
  assert.match(html.body(), /zeronews/)

  const remote = mockResponse()
  await route.handler({ ...panelRequest({}), socket: { remoteAddress: '192.168.1.9' } }, remote)
  assert.equal(remote.statusCode, 403)

  const forwarded = mockResponse()
  await route.handler(panelRequest({ headers: { 'x-dsh-via': 'lan' } }), forwarded)
  assert.equal(forwarded.statusCode, 403)

  const anonymousPost = mockResponse()
  await route.handler(panelRequest({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'tailnet', action: 'login', confirmed: true, requestId: 'p1' }),
  }), anonymousPost)
  assert.equal(anonymousPost.statusCode, 401)

  const cookie = issueOfficialCookie({ secret, authority })
  const cookieHeader = `${cookie.name}=${cookie.value}`
  const okPost = mockResponse()
  await route.handler(panelRequest({
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookieHeader },
    body: JSON.stringify({ provider: 'tailnet', action: 'login', confirmed: true, requestId: 'p1' }),
  }), okPost)
  assert.equal(okPost.statusCode, 200)
  const parsed = JSON.parse(okPost.body())
  assert.equal(parsed.state, 'authorizing')
  assert.equal(parsed.linesRevision, 1)

  const missingConfirm = mockResponse()
  await route.handler(panelRequest({
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookieHeader },
    body: JSON.stringify({ provider: 'tailnet', action: 'bind', confirmed: false, requestId: 'p2', payload: {} }),
  }), missingConfirm)
  assert.equal(missingConfirm.statusCode, 400)
})

test('panel writes surface the five layered errors and ACTIVATING reuses requestId', () => {
  const service = createProviderService({ audit: () => {} })
  const expectError = (fn, status, code) => {
    let caught = null
    try { fn() } catch (error) { caught = error }
    assert.ok(caught, `expected ${code}`)
    assert.equal(caught.status, status)
    assert.equal(caught.code, code)
    return caught
  }
  expectError(() => service.write({
    provider: 'zeronews', action: 'login', actor: { scope: 'admin', sixStepVerified: false },
    confirmed: true, requestId: 'e-auth',
  }), 401, 'AUTH_REQUIRED')
  expectError(() => service.write({
    provider: 'cloudflared', action: 'degrade', actor: adminActor, confirmed: true, requestId: 'e-offline',
  }), 409, 'PROVIDER_OFFLINE')

  service.write({ provider: 'zeronews', action: 'login', actor: adminActor, confirmed: true, requestId: 'e-login-ok' })
  expectError(() => service.write({
    provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'e-quota',
    payload: { channels: [{ channel: 'zeronews', url: 'https://fixed.example.com', quota: { exhausted: true } }] },
  }), 409, 'QUOTA_EXHAUSTED')
  expectError(() => service.write({
    provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'e-region',
    payload: { channels: [{ channel: 'zeronews', url: 'https://fixed.example.com', regionRejected: true }] },
  }), 403, 'ACCESS_LAYER_REJECTED')
  expectError(() => service.write({
    provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'e-conflict',
    payload: { channels: [{ channel: 'zeronews', url: 'https://fixed.example.com', tunnelConflict: true }] },
  }), 409, 'TUNNEL_CONFLICT')

  // ACTIVATING during a generation swap: same requestId succeeds once connected.
  expectError(() => service.write({
    provider: 'cloudflared', action: 'login', actor: { ...adminActor, phase: 'activating' },
    confirmed: true, requestId: 'e-activating',
  }), 503, 'ACTIVATING')
  const rev = service.linesRevision()
  const done = service.write({
    provider: 'cloudflared', action: 'login', actor: adminActor, confirmed: true, requestId: 'e-activating',
  })
  assert.equal(done.state, 'authorizing')
  assert.equal(done.linesRevision, rev + 1)
  const replay = service.write({
    provider: 'cloudflared', action: 'login', actor: adminActor, confirmed: true, requestId: 'e-activating',
  })
  assert.equal(replay.replayed, true)
  assert.equal(replay.linesRevision, rev + 1)

  // Panel-side error codes stay host-side and are not mapped into client copy.
  for (const code of ['AUTH_REQUIRED', 'PROVIDER_OFFLINE', 'QUOTA_EXHAUSTED', 'TUNNEL_CONFLICT', 'ACCESS_LAYER_REJECTED']) {
    assert.throws(() => classifyError(code), /unknown client error code/)
  }
})

test('provider credential payload fields never leak through lines, status, audit, sink, UI or errors', () => {
  const secret = 'fixture-credential-value-not-real'
  const audits = []
  const sink = []
  const service = createProviderService({
    audit: (record) => audits.push(record),
    credentialSink: (input) => sink.push(input),
  })
  service.write({ provider: 'zeronews', action: 'login', actor: adminActor, confirmed: true, requestId: 'l-login' })
  const bound = service.write({
    provider: 'zeronews', action: 'bind', actor: adminActor, confirmed: true, requestId: 'l-bind',
    payload: {
      credentialRef: 'vault:zeronews-default',
      authToken: secret,
      token: secret,
      channels: [{
        channel: 'zeronews',
        url: 'https://zero.example.com',
        name: 'ZeroNews',
        token: secret,
        password: secret,
      }],
    },
  })
  assert.equal(bound.state, 'online')
  const html = renderProviderPanel(service)
  const blobs = [
    JSON.stringify(service.lines()),
    JSON.stringify(service.statusRows()),
    JSON.stringify(audits),
    html,
  ]
  for (const blob of blobs) {
    assert.ok(!blob.includes(secret))
    assert.ok(!blob.includes('vault:zeronews-default'))
  }
  assert.deepEqual(sink, [{ provider: 'zeronews', credentialRef: 'vault:zeronews-default' }])
  assert.ok(!JSON.stringify(sink).includes(secret))
  assert.deepEqual(audits.at(-1), { kind: 'panel', provider: 'zeronews', action: 'bind', operation: 'bind' })

  service.write({ provider: 'cloudflared', action: 'login', actor: adminActor, confirmed: true, requestId: 'cf-login' })
  let caught = null
  try {
    service.write({
      provider: 'cloudflared', action: 'bind', actor: adminActor, confirmed: true, requestId: 'cf-bind',
      payload: { channels: [{ channel: 'cloudflared', url: `https://user:${secret}@cf.example.com` }] },
    })
  } catch (error) {
    caught = error
  }
  assert.ok(caught)
  assert.equal(caught.status, 400)
  assert.ok(!caught.message.includes(secret))
  assert.ok(!caught.message.includes('user:'))
})
