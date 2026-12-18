import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-plugins-'))

const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')

const BASE = '/api/mobile/v1'
const INSTANCE = 'plugins1'

function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    writeHead(status, headers) {
      this.statusCode = status
      Object.assign(this.headers, headers)
      this.headersSent = true
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(Buffer.from(chunk))
    },
    body() {
      return Buffer.concat(chunks).toString('utf8')
    },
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

const pairedDeviceCache = new Map()
function pairedDevice(scope = 'operator') {
  const cached = pairedDeviceCache.get(scope)
  if (cached && new DeviceStore().findByKeyId(cached.keyId)) return cached
  const deviceKey = randomBytes(32).toString('base64url')
  const keyId = randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('base64url')
  new DeviceStore().create({ name: 'Pixel', keyId, deviceKey, credential: token, scope })
  const device = { deviceKey, keyId, token }
  pairedDeviceCache.set(scope, device)
  return device
}

function signed(device, { method, path, query = '', body }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  let wire = Buffer.alloc(0)
  if (body !== undefined) {
    const sealed = e2ee.seal(keys.up, Buffer.from(JSON.stringify(body), 'utf8'), e2ee.upAad(method, path))
    wire = Buffer.from(JSON.stringify({ v: 2, c: sealed.toString('base64') }), 'utf8')
  }
  const canonical = e2ee.canonicalString({ method, path, query, ts, nonce, bodyBytes: wire })
  return {
    keys,
    ts,
    nonce,
    path,
    request: {
      method,
      url: `${path}${query}`,
      headers: {
        'content-length': String(wire.length),
        'x-dsh-key-id': device.keyId,
        'x-dsh-ts': String(ts),
        'x-dsh-nonce': nonce,
        'x-dsh-sig': e2ee.sign(keys.sig, canonical),
        'x-dsh-device-credential': device.token,
      },
      body: wire,
    },
  }
}

function openResponse(signature, method, path, response) {
  const envelope = JSON.parse(response.body())
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  return JSON.parse(e2ee.open(
    signature.keys.down,
    sealed,
    e2ee.downAad(method, path, signature.ts, signature.nonce),
  ).toString('utf8'))
}

/** Run one request through the gateway and return the raw response. */
async function dispatch(manager, signature) {
  const routes = []
  const ctx = {
    get(name) {
      if (name === 'pluginManager') return manager
      return undefined
    },
    effect(factory) {
      return factory()
    },
    on() {
      return () => true
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
  }
  apply(ctx, { instanceId: INSTANCE })
  const route = routes.find((item) => item.path === `${BASE}/plugins`)
  const res = mockResponse()
  await route.handler(mockRequest(signature.request), res)
  return { status: res.statusCode, response: res, signature }
}

function row(overrides = {}) {
  return {
    entryId: 'entry-1',
    moduleName: 'some-plugin',
    enabled: true,
    fiberPhase: 'active',
    meta: { title: { en: 'Git Tools', 'zh-CN': 'Git 工具' }, description: { en: 'Status and diff' } },
    ...overrides,
  }
}

function managerDouble({ rows = [row()], set } = {}) {
  return {
    async listPlugins() {
      return rows
    },
    async setPluginEnabled(id, enabled) {
      set?.(id, enabled)
    },
  }
}

test('inventory keeps display fields and drops module paths', async () => {
  const device = pairedDevice('operator')
  const signature = signed(device, { method: 'GET', path: `${BASE}/plugins` })
  const { status, response } = await dispatch(
    managerDouble({
      rows: [
        row(),
        row({ entryId: 'entry-2', moduleName: 'internal-core', meta: undefined }),
        row({ entryId: 'entry-3', meta: { title: 'Plain', icon: 'https://evil.example/x.png' } }),
      ],
    }),
    signature,
  )
  assert.equal(status, 200)
  const body = openResponse(signature, 'GET', `${BASE}/plugins`, response)
  assert.equal(body.unavailable, false)
  assert.equal(body.items.length, 2)
  assert.deepEqual(body.items[0], {
    id: 'entry-1',
    title: 'Git 工具',
    description: 'Status and diff',
    enabled: true,
    phase: 'active',
    readOnly: false,
  })
  assert.equal(body.items[1].icon, undefined)
  assert.equal(body.items[1].title, 'Plain')
})

test('plugin inventory follows Accept-Language without poisoning the default locale cache', async () => {
  const device = pairedDevice('operator')
  const english = signed(device, { method: 'GET', path: `${BASE}/plugins` })
  english.request.headers['accept-language'] = 'en-US,en;q=0.9'
  const enResult = await dispatch(managerDouble(), english)
  assert.equal(enResult.status, 200)
  const enBody = openResponse(english, 'GET', `${BASE}/plugins`, enResult.response)
  assert.equal(enBody.items[0].title, 'Git Tools')

  const plain = signed(device, { method: 'GET', path: `${BASE}/plugins` })
  const defaultResult = await dispatch(managerDouble(), plain)
  assert.equal(defaultResult.status, 200)
  const defaultBody = openResponse(plain, 'GET', `${BASE}/plugins`, defaultResult.response)
  assert.equal(defaultBody.items[0].title, 'Git 工具')
})

test('viewer cannot read the plugin inventory', async () => {
  const device = pairedDevice('viewer')
  const signature = signed(device, { method: 'GET', path: `${BASE}/plugins` })
  const { status } = await dispatch(managerDouble(), signature)
  assert.equal(status, 403)
})

test('missing plugin manager reports unavailable instead of failing', async () => {
  const device = pairedDevice('operator')
  const signature = signed(device, { method: 'GET', path: `${BASE}/plugins` })
  const { status, response } = await dispatch(null, signature)
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, 'GET', `${BASE}/plugins`, response), {
    ok: true,
    unavailable: true,
    items: [],
  })
})

test('toggle requires an admin device', async () => {
  const device = pairedDevice('operator')
  let called = false
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/entry-1/enabled`,
    body: { enabled: false },
  })
  const { status } = await dispatch(
    managerDouble({ set: () => { called = true } }),
    signature,
  )
  assert.equal(status, 403)
  assert.equal(called, false)
})

test('admin toggles an addressable plugin', async () => {
  const device = pairedDevice('admin')
  const seen = []
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/entry-1/enabled`,
    body: { enabled: false },
  })
  const { status, response } = await dispatch(
    managerDouble({ set: (id, enabled) => seen.push([id, enabled]) }),
    signature,
  )
  assert.equal(status, 200)
  assert.deepEqual(seen, [['entry-1', false]])
  assert.deepEqual(
    openResponse(signature, 'POST', `${BASE}/plugins/entry-1/enabled`, response),
    { ok: true, enabled: false },
  )
})

test('protected and read-only plugins cannot be toggled', async () => {
  const device = pairedDevice('admin')
  const readOnly = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/entry-1/enabled`,
    body: { enabled: true },
  })
  const readOnlyResult = await dispatch(
    managerDouble({ rows: [row({ readOnlyReason: 'management-required' })] }),
    readOnly,
  )
  assert.equal(readOnlyResult.status, 409)

  const gateway = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/entry-1/enabled`,
    body: { enabled: true },
  })
  const gatewayResult = await dispatch(
    managerDouble({ rows: [row({ moduleName: 'dsh-mobile-gateway' })] }),
    gateway,
  )
  assert.equal(gatewayResult.status, 409)

  const unknown = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/missing/enabled`,
    body: { enabled: true },
  })
  assert.equal((await dispatch(managerDouble(), unknown)).status, 404)
})
