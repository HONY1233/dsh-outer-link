import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../src/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-plugins-'))

const { apply } = await import('../src/index.js')
const { DeviceStore } = await import('../src/store.js')

const BASE = '/api/mobile/v2'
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
  req.headers = headers
  req.destroy = () => {}
  process.nextTick(() => {
    if (body.length > 0) req.emit('data', body)
    req.emit('end')
  })
  return req
}

function pairedDevice(scope = 'operator') {
  const deviceKey = randomBytes(32).toString('base64url')
  const keyId = randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('base64url')
  new DeviceStore().create({ name: 'Pixel', keyId, deviceKey, credential: token, scope })
  return { deviceKey, keyId, token }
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

test('gateway is listed first with display meta and a protected read-only state', async () => {
  const device = pairedDevice('operator')
  const signature = signed(device, { method: 'GET', path: `${BASE}/plugins` })
  const { status, response } = await dispatch(
    managerDouble({
      rows: [
        row(),
        row({ entryId: 'entry-gw', moduleName: 'node_modules/dsh-mobile-gateway', meta: undefined }),
      ],
    }),
    signature,
  )
  assert.equal(status, 200)
  const body = openResponse(signature, 'GET', `${BASE}/plugins`, response)
  assert.equal(body.items.length, 2)
  assert.equal(body.items[0].id, 'entry-gw')
  assert.equal(body.items[0].title, 'DeepSeek Harness 移动网关')
  assert.equal(body.items[0].description, '把手机接上这台电脑的 DeepSeek Harness：配对、会话、插件内容与文件。')
  assert.match(body.items[0].icon, /^data:image\/png;base64,/)
  assert.equal(body.items[0].readOnly, true)
  assert.equal(body.items[0].protected, true)
  assert.equal(body.items[1].protected, undefined)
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

test('a third-party module merely containing the gateway name stays toggleable', async () => {
  const device = pairedDevice('admin')
  const seen = []
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/entry-1/enabled`,
    body: { enabled: false },
  })
  const { status } = await dispatch(
    managerDouble({
      rows: [row({ moduleName: 'my-dsh-mobile-gateway-tools' })],
      set: (id, enabled) => seen.push([id, enabled]),
    }),
    signature,
  )
  assert.equal(status, 200)
  assert.deepEqual(seen, [['entry-1', false]])
})
