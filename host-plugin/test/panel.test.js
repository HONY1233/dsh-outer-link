import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-panel-test-'))

const { normalizeConfig } = await import('../src/index.js')
const { PANEL_BASE, localPanelAllowed, pairingUrls, registerPanelRoutes } = await import('../src/panel.js')
const { DeviceStore } = await import('../src/store.js')

/** Fake Cordis context capturing route registrations. */
function fakeContext() {
  const routes = []
  return {
    routes,
    ctx: {
      effect(factory) {
        return factory()
      },
      webServer: {
        port: 3090,
        host: '127.0.0.1',
        register(route) {
          routes.push(route)
          return () => {}
        },
      },
    },
  }
}

/** Minimal ServerResponse double. */
function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    writeHead(status, headers) {
      this.statusCode = status
      Object.assign(this.headers, headers)
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(Buffer.from(chunk))
    },
    body() {
      return Buffer.concat(chunks).toString('utf8')
    },
  }
}

/** IncomingMessage double with explicit local socket and headers. */
function mockRequest({
  method = 'GET',
  url = '/',
  headers = {},
  body = Buffer.alloc(0),
  remoteAddress = '127.0.0.1',
} = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3090', ...headers }
  req.socket = { remoteAddress }
  req.connection = req.socket
  req.destroy = () => {}
  process.nextTick(() => {
    if (body.length > 0) req.emit('data', body)
    req.emit('end')
  })
  return req
}

/** Invoke the panel route and parse its JSON body. */
async function call(handler, options = {}) {
  const res = mockResponse()
  await handler(mockRequest(options), res)
  const text = res.body()
  return { status: res.statusCode, body: text === '' ? null : JSON.parse(text), headers: res.headers, text }
}

function register(configOverrides = {}, hostLines = () => []) {
  const { ctx, routes } = fakeContext()
  const config = normalizeConfig({ instanceId: 'panel1', instanceName: 'Panel Host', ...configOverrides })
  registerPanelRoutes(ctx, config, { hostLines })
  assert.equal(routes.length, 1)
  const route = routes[0]
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, PANEL_BASE)
  assert.equal(route.auth, 'anonymous')
  return { route, config }
}

function jsonHeaders(body) {
  return {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(body)),
  }
}

test('panel route registers separately from the mobile contract mount', () => {
  const { route } = register()
  assert.equal(PANEL_BASE, '/api/mobile-gateway/panel')
  assert.ok(!PANEL_BASE.startsWith('/api/mobile/v1'))
})

test('local-only guard rejects proxy, public peer, rebinding host and cross-site requests', () => {
  assert.equal(localPanelAllowed(mockRequest({ url: `${PANEL_BASE}/status` })), true)
  assert.equal(localPanelAllowed(mockRequest({
    url: `${PANEL_BASE}/status`,
    headers: { host: 'localhost:3090', origin: 'http://localhost:3090', 'sec-fetch-site': 'same-origin' },
  })), true)
  assert.equal(localPanelAllowed(mockRequest({
    url: `${PANEL_BASE}/status`,
    remoteAddress: '192.168.1.20',
    headers: { host: '192.168.1.20:3090', origin: 'http://192.168.1.20:3090' },
  })), true)

  const rejected = [
    mockRequest({ url: `${PANEL_BASE}/status`, remoteAddress: '8.8.8.8', headers: { host: 'localhost:3090' } }),
    mockRequest({ url: `${PANEL_BASE}/status`, headers: { 'x-forwarded-for': '127.0.0.1' } }),
    mockRequest({ url: `${PANEL_BASE}/status`, headers: { 'x-forwarded-host': 'example.com' } }),
    mockRequest({ url: `${PANEL_BASE}/status`, headers: { via: '1.1 proxy' } }),
    mockRequest({ url: `${PANEL_BASE}/status`, headers: { 'x-dsh-via': 'relay' } }),
    mockRequest({ url: `${PANEL_BASE}/status`, headers: { host: 'evil.example' } }),
    mockRequest({ url: `${PANEL_BASE}/status`, headers: { origin: 'http://evil.example' } }),
    mockRequest({ url: `${PANEL_BASE}/status`, headers: { 'sec-fetch-site': 'cross-site' } }),
    mockRequest({ url: `${PANEL_BASE}/status`, headers: { cookie: 'dsh_pair=abc; other=1' } }),
    mockRequest({ url: `${PANEL_BASE}/status`, remoteAddress: '100.200.1.1', headers: { host: '100.200.1.1:3090' } }),
  ]
  for (const req of rejected) {
    assert.equal(localPanelAllowed(req), false, `${req.socket.remoteAddress} ${JSON.stringify(req.headers)}`)
  }
})

test('status reports host metadata without leaking cloudflare tokens', async () => {
  const { route } = register({
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
    cloudflare: { enabled: true, mode: 'named', token: 'super-secret-token', hostname: 'dsh.example.com' },
  }, () => [{
    url: 'https://dsh.example.com',
    name: 'Cloudflare',
    transport: 'http',
    source: 'host',
  }])
  const { status, body, text, headers } = await call(route.handler, { url: `${PANEL_BASE}/status` })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.host.instanceId, 'panel1')
  assert.equal(body.host.name, 'Panel Host')
  assert.equal(body.service.basePath, '/api/mobile/v1')
  assert.equal(body.cloudflare.enabled, true)
  assert.equal(body.cloudflare.hostname, 'dsh.example.com')
  assert.equal(body.ticketTtlMs, 120_000)
  assert.deepEqual(body.scopes, ['viewer', 'operator', 'admin'])
  assert.deepEqual(body.pairingUrls, ['https://dsh.example.com', 'http://127.0.0.1:51887'])
  assert.equal(headers['Cache-Control'], 'no-store')
  assert.ok(!text.includes('super-secret-token'))
  assert.ok(!('ticket' in body))
  assert.equal(headers['X-Content-Type-Options'], 'nosniff')
})

test('pairing lists stable runtime and ingress urls, excludes quick tunnels and issues a QR', async () => {
  const { route } = register({
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
  }, () => [{
    url: 'https://blue-fox.trycloudflare.com',
    name: 'Cloudflare 快速隧道',
    transport: 'http',
    source: 'host',
    stable: false,
  }, {
    url: 'https://dsh.example.com',
    name: 'Cloudflare',
    transport: 'http',
    source: 'host',
    stable: true,
  }])

  const body = '{}'
  const issued = await call(route.handler, {
    method: 'POST',
    url: `${PANEL_BASE}/pairing`,
    headers: jsonHeaders(body),
    body: Buffer.from(body),
  })
  assert.equal(issued.status, 200)
  assert.equal(issued.body.ok, true)
  assert.match(issued.body.uri, /^dshpair:\/\/v1\?data=/)
  assert.match(issued.body.qrSvg, /^<svg\b/)
  assert.ok(issued.body.expiresAt > Date.now())
  assert.equal(issued.body.instanceName, undefined)
  assert.equal(issued.body.name, 'Panel Host')
  assert.deepEqual(issued.body.urls, ['https://dsh.example.com', 'http://127.0.0.1:51887'])
  assert.ok(!('ticket' in issued.body))
  const data = issued.body.uri.slice(issued.body.uri.indexOf('data=') + 5)
  const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'))
  assert.equal(payload.instanceId, 'panel1')
  assert.equal(payload.name, 'Panel Host')
  assert.deepEqual(payload.urls, issued.body.urls)
  assert.equal(typeof payload.ticket, 'string')
  assert.ok(!issued.text.includes(payload.ticket), 'ticket must only appear inside the URI payload')

  const wrongType = await call(route.handler, {
    method: 'POST',
    url: `${PANEL_BASE}/pairing`,
    headers: { 'content-type': 'text/plain', 'content-length': '2' },
    body: Buffer.from('{}'),
  })
  assert.equal(wrongType.status, 415)

  const wrongMethod = await call(route.handler, { method: 'GET', url: `${PANEL_BASE}/pairing` })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.Allow, 'POST')
})

test('pairingUrls handles ingress wildcard and falls back to webServer', () => {
  const ctx = { webServer: { port: 3090, host: '127.0.0.1' } }
  const local = normalizeConfig({ instanceId: 'urls1' })
  assert.deepEqual(pairingUrls(ctx, local, () => []), ['http://127.0.0.1:3090'])

  const wildcard = normalizeConfig({ instanceId: 'urls2', ingress: { enabled: true, host: '0.0.0.0', port: 51887 } })
  const urls = pairingUrls(ctx, wildcard, () => [])
  assert.ok(urls.length >= 1)
  assert.ok(urls.every((url) => url.startsWith('http://') && url.endsWith(':51887')))

  const filtered = pairingUrls(ctx, local, () => [
    { url: 'https://quick-123.trycloudflare.com', name: '快速', transport: 'http', source: 'host', stable: false },
    { url: 'https://stable-123.trycloudflare.com', name: '未标记', transport: 'http', source: 'host' },
    { url: 'https://named.example.com', name: 'Cloudflare', transport: 'http', source: 'host', stable: true },
  ])
  assert.deepEqual(filtered, ['https://named.example.com'])
})

test('device list, rename, scope change and revoke work without exposing secrets', async () => {
  const { route } = register()
  const store = new DeviceStore()
  const created = store.create({
    name: 'Pixel 9',
    platform: 'android',
    model: 'Google Pixel 9',
    scope: 'operator',
    keyId: 'aabbccddeeff0011',
    deviceKey: 'device-key-secret',
    credential: 'device-credential-secret',
  })

  const listed = await call(route.handler, { url: `${PANEL_BASE}/devices` })
  assert.equal(listed.status, 200)
  assert.equal(listed.body.ok, true)
  assert.equal(listed.body.devices.length, 1)
  const row = listed.body.devices[0]
  assert.deepEqual(Object.keys(row).sort(), ['deviceId', 'lastSeenAt', 'model', 'name', 'pairedAt', 'platform', 'scope'])
  assert.equal(row.deviceId, created.deviceId)
  assert.equal(row.name, 'Pixel 9')
  assert.equal(row.scope, 'operator')
  assert.ok(!listed.text.includes('device-key-secret'))
  assert.ok(!listed.text.includes('device-credential-secret'))

  const patchBody = JSON.stringify({ name: '  客厅手机  ', scope: 'admin' })
  const patched = await call(route.handler, {
    method: 'PATCH',
    url: `${PANEL_BASE}/devices/${created.deviceId}`,
    headers: jsonHeaders(patchBody),
    body: Buffer.from(patchBody),
  })
  assert.equal(patched.status, 200)
  assert.equal(patched.body.device.name, '客厅手机')
  assert.equal(patched.body.device.scope, 'admin')

  for (const [patch, expectedStatus] of [
    [{ name: '' }, 400],
    [{ name: 'x'.repeat(65) }, 400],
    [{ scope: 'root' }, 400],
    [{}, 400],
  ]) {
    const payload = JSON.stringify(patch)
    const result = await call(route.handler, {
      method: 'PATCH',
      url: `${PANEL_BASE}/devices/${created.deviceId}`,
      headers: jsonHeaders(payload),
      body: Buffer.from(payload),
    })
    assert.equal(result.status, expectedStatus, JSON.stringify(patch))
  }

  const wrongTypePayload = JSON.stringify({ name: 'x' })
  const wrongType = await call(route.handler, {
    method: 'PATCH',
    url: `${PANEL_BASE}/devices/${created.deviceId}`,
    headers: { 'content-type': 'text/plain', 'content-length': String(Buffer.byteLength(wrongTypePayload)) },
    body: Buffer.from(wrongTypePayload),
  })
  assert.equal(wrongType.status, 415)

  const missing = await call(route.handler, {
    method: 'PATCH',
    url: `${PANEL_BASE}/devices/dev_0000000000000000`,
    headers: jsonHeaders(patchBody),
    body: Buffer.from(patchBody),
  })
  assert.equal(missing.status, 404)

  const revoked = await call(route.handler, {
    method: 'DELETE',
    url: `${PANEL_BASE}/devices/${created.deviceId}`,
  })
  assert.equal(revoked.status, 200)
  assert.equal(revoked.body.removed, true)
  assert.equal(store.list().length, 0)

  const revokedAgain = await call(route.handler, {
    method: 'DELETE',
    url: `${PANEL_BASE}/devices/${created.deviceId}`,
  })
  assert.equal(revokedAgain.status, 404)
})

test('panel pairing and device mutations are audited without secrets', async () => {
  const { route } = register()
  const store = new DeviceStore()
  const created = store.create({
    name: 'Audit Hidden Name',
    platform: 'android',
    keyId: '1122334455667788',
    deviceKey: 'audit-device-key-material',
    credential: '{{SECRET_kd7m2x9q}}',
    scope: 'operator',
  })
  const issued = await call(route.handler, {
    method: 'POST',
    url: `${PANEL_BASE}/pairing`,
    headers: jsonHeaders('{}'),
    body: Buffer.from('{}'),
  })
  assert.equal(issued.status, 200)
  const ticket = JSON.parse(Buffer.from(
    issued.body.uri.slice(issued.body.uri.indexOf('data=') + 5),
    'base64url',
  ).toString('utf8')).ticket

  const patch = JSON.stringify({ name: 'Audit Other Name', scope: 'admin' })
  const patched = await call(route.handler, {
    method: 'PATCH',
    url: `${PANEL_BASE}/devices/${created.deviceId}`,
    headers: jsonHeaders(patch),
    body: Buffer.from(patch),
  })
  assert.equal(patched.status, 200)
  const revoked = await call(route.handler, {
    method: 'DELETE',
    url: `${PANEL_BASE}/devices/${created.deviceId}`,
  })
  assert.equal(revoked.status, 200)

  const auditPath = join(process.env.DSH_HOME, 'storages', 'dsh-mobile-gateway', 'audit.jsonl')
  const text = readFileSync(auditPath, 'utf8')
  const rows = text.trim().split('\n').map((line) => JSON.parse(line))
  const issue = rows.findLast((row) => row.action === 'pairing-issue')
  assert.ok(issue)
  assert.equal(issue.targetId, 'panel1')
  assert.equal(issue.deviceId, '')
  assert.equal('enabled' in issue, false)
  const rename = rows.findLast((row) => row.action === 'device-rename')
  assert.ok(rename)
  assert.equal(rename.targetId, created.deviceId)
  assert.equal(rename.deviceId, '')
  const scope = rows.findLast((row) => row.action === 'device-scope')
  assert.ok(scope)
  assert.equal(scope.targetId, created.deviceId)
  const revoke = rows.findLast((row) => row.action === 'device-revoke')
  assert.ok(revoke)
  assert.equal(revoke.targetId, created.deviceId)

  assert.equal(text.includes('Audit Hidden Name'), false)
  assert.equal(text.includes('Audit Other Name'), false)
  assert.equal(text.includes('audit-device-key-material'), false)
  assert.equal(text.includes(ticket), false)
  assert.equal(text.includes(issued.body.uri), false)
})

test('panel rejects non-local callers and unsupported routes', async () => {
  const { route } = register()
  const remote = await call(route.handler, {
    url: `${PANEL_BASE}/status`,
    remoteAddress: '203.0.113.9',
    headers: { host: 'localhost:3090' },
  })
  assert.equal(remote.status, 403)
  assert.equal(remote.body.error.code, 'forbidden')

  const unknown = await call(route.handler, { url: `${PANEL_BASE}/nope` })
  assert.equal(unknown.status, 404)
  assert.equal(unknown.body.error.code, 'not-found')

  const wrongMethod = await call(route.handler, { method: 'PUT', url: `${PANEL_BASE}/status` })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.Allow, 'GET, HEAD')
})

test('desktop client bundle registers the settings section', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.exports['./client'], './client/client.js')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-renderer'))
  assert.ok(pkg.files.includes('client'))

  const source = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  assert.ok(source.includes("window.__ModuleLoader__.load({"))
  assert.ok(source.includes("id: 'dsh-mobile-gateway'"))
  assert.ok(source.includes("name: 'settings.section'"))
  assert.ok(source.includes("id: 'mobile-gateway'"))
  assert.ok(source.includes('api/mobile-gateway/panel'))
  assert.ok(source.includes("credentials: 'same-origin'"))

  let loaded
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        loaded = definition
      },
    },
  }
  await import('../client/client.js')
  assert.ok(loaded, 'client bundle must call window.__ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-mobile-gateway')
  const registered = []
  const slots = {
    inject(name, factory) {
      return factory()
    },
    register(options, component) {
      registered.push({ options, component })
      return () => {}
    },
  }
  const reactStub = {
    createElement() {},
    useCallback(fn) { return fn },
    useEffect() {},
    useRef() { return { current: null } },
    useState() { return [null, () => {}] },
  }
  const plugin = loaded.factory((name) => {
    assert.equal(name, 'react')
    return reactStub
  })
  assert.deepEqual(plugin.inject, ['slots'])
  plugin.apply({ slots })
  assert.equal(registered.length, 1)
  assert.equal(registered[0].options.name, 'settings.section')
  assert.equal(registered[0].options.label, '移动网关')
  assert.equal(typeof registered[0].component, 'function')
})
