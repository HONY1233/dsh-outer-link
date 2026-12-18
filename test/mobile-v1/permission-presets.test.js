import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-permission-presets-'))
const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')
const { listPermissionPresets, normalizePermissionPresets } = await import('../../lib/mobile-v1/permission-presets.js')

const BASE = '/api/mobile/v1'

function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers) },
    end(chunk) { if (chunk !== undefined) chunks.push(Buffer.from(chunk)) },
    body() { return Buffer.concat(chunks).toString('utf8') },
  }
}

function mockRequest({ method = 'GET', url = '/', headers = {}, body = Buffer.alloc(0) } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3090', ...headers }
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroy = () => {}
  process.nextTick(() => {
    if (body.length > 0) req.emit('data', body)
    req.emit('end')
  })
  return req
}

const devices = new Map()
function pairedDevice(scope = 'viewer') {
  if (devices.has(scope)) return devices.get(scope)
  const device = {
    deviceKey: randomBytes(32).toString('base64url'),
    keyId: randomBytes(8).toString('hex'),
    token: randomBytes(32).toString('base64url'),
  }
  new DeviceStore().create({ name: 'Pixel', keyId: device.keyId, deviceKey: device.deviceKey, credential: device.token, scope })
  devices.set(scope, device)
  return device
}

function signed(device, { path, query = '' }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  const canonical = e2ee.canonicalString({ method: 'GET', path, query, ts, nonce, bodyBytes: Buffer.alloc(0) })
  return {
    keys,
    ts,
    nonce,
    path,
    request: {
      method: 'GET',
      url: `${path}${query}`,
      headers: {
        'content-length': '0',
        'x-dsh-key-id': device.keyId,
        'x-dsh-ts': String(ts),
        'x-dsh-nonce': nonce,
        'x-dsh-sig': e2ee.sign(keys.sig, canonical),
        'x-dsh-device-credential': device.token,
      },
    },
  }
}

function openResponse(sig, response) {
  const envelope = JSON.parse(response.body())
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  return JSON.parse(e2ee.open(sig.keys.down, sealed, e2ee.downAad('GET', sig.path, sig.ts, sig.nonce)).toString('utf8'))
}

function context(services) {
  const routes = []
  const ctx = {
    get(name) { return services[name] ?? null },
    effect(factory) { return factory() },
    on() { return true },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    webServer: {
      port: 3090,
      host: '127.0.0.1',
      register(route) { routes.push(route); return () => {} },
      registerUpgrade() { return () => {} },
    },
  }
  return { ctx, routes }
}

test('normalizePermissionPresets prefers configurable presets and carries the default', () => {
  const normalized = normalizePermissionPresets({
    options: [
      { value: 'workspace-write', name: 'Workspace Write' },
      { value: 'danger-full-access', name: 'Full access' },
      { value: 'auto', name: 'Auto' },
    ],
    defaultOptions: [
      { value: 'workspace-write', name: 'Workspace Write', description: 'write inside workspace' },
      { value: 'danger-full-access', name: 'Full access', description: 'unrestricted' },
    ],
    defaultPreset: 'workspace-write',
  })
  assert.equal(normalized.available, true)
  assert.equal(normalized.default, 'workspace-write')
  assert.deepEqual(normalized.items.map((item) => item.value), ['workspace-write', 'danger-full-access'])
  assert.equal(normalized.items[0].description, 'write inside workspace')
})

test('normalizePermissionPresets rejects malformed entries and degrades when empty', () => {
  const normalized = normalizePermissionPresets({
    defaultOptions: [
      { value: '', name: 'empty' },
      { value: 'ok', name: 'OK' },
      { value: 'ok', name: 'duplicate' },
      null,
    ],
  })
  assert.deepEqual(normalized.items, [{ value: 'ok', name: 'OK' }])
  assert.equal(normalized.default, undefined)
  assert.deepEqual(normalizePermissionPresets(null), { available: false, items: [] })
  assert.deepEqual(normalizePermissionPresets({ defaultOptions: [] }), { available: false, items: [] })
})

test('listPermissionPresets degrades when the host service is missing or throws', () => {
  assert.deepEqual(listPermissionPresets({ get: () => null }), { available: false, items: [] })
  assert.deepEqual(listPermissionPresets({ get: () => ({ catalog() { throw new Error('boom') } }) }), { available: false, items: [] })
})

test('permission-presets route returns the catalog for viewer devices', async () => {
  const { ctx, routes } = context({
    permissionPresets: {
      catalog: () => ({
        defaultOptions: [
          { value: 'workspace-write', name: 'Workspace Write', description: 'write' },
          { value: 'danger-full-access', name: 'Full access', description: 'full' },
        ],
        defaultPreset: 'workspace-write',
      }),
    },
  })
  apply(ctx, { instanceId: 'perm1', discovery: { enabled: false }, rtc: { enabled: false } })
  const route = routes.find((item) => item.path === `${BASE}/permission-presets`)
  assert.ok(route)
  const sig = signed(pairedDevice('viewer'), { path: `${BASE}/permission-presets`, query: '?sessionId=s1' })
  const res = mockResponse()
  await route.handler(mockRequest({ url: sig.request.url, headers: sig.request.headers }), res)
  assert.equal(res.statusCode, 200)
  const body = openResponse(sig, res)
  assert.equal(body.ok, true)
  assert.equal(body.available, true)
  assert.equal(body.default, 'workspace-write')
  assert.deepEqual(body.items.map((item) => item.value), ['workspace-write', 'danger-full-access'])
})

test('permission-presets route degrades to unavailable without the catalog', async () => {
  const { ctx, routes } = context({})
  apply(ctx, { instanceId: 'perm2', discovery: { enabled: false }, rtc: { enabled: false } })
  const route = routes.find((item) => item.path === `${BASE}/permission-presets`)
  const sig = signed(pairedDevice('operator'), { path: `${BASE}/permission-presets` })
  const res = mockResponse()
  await route.handler(mockRequest({ url: sig.request.url, headers: sig.request.headers }), res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(openResponse(sig, res), { ok: true, available: false, items: [] })
})
