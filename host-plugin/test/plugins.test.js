import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../src/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-plugins-'))

const { apply } = await import('../src/index.js')
const { DeviceStore } = await import('../src/store.js')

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

function managerDouble({ rows = [row()], set, bundles, setBundle } = {}) {
  return {
    async listPlugins() {
      return rows
    },
    async setPluginEnabled(id, enabled) {
      set?.(id, enabled)
    },
    ...(bundles === undefined
      ? {}
      : {
          async listBundles() {
            return bundles
          },
          async setBundleEnabled(name, enabled) {
            setBundle?.(name, enabled)
          },
        }),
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
    groups: [],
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


test('bundles group built-in, official and self-installed plugins', async () => {
  const device = pairedDevice('operator')
  const signature = signed(device, { method: 'GET', path: `${BASE}/plugins` })
  const bundles = [
    {
      name: '@deepseek-ai/dsh-base',
      official: false,
      availability: 'installation',
      enabled: true,
      installed: false,
      optional: false,
      rows: [{ rowId: 'base-tool', moduleName: '@deepseek-ai/dsh-base', entryId: 'entry-base' }],
    },
    {
      name: '@deepseek-ai/dsh-experimental-voice-input-bundle',
      official: true,
      availability: 'installation',
      enabled: false,
      installed: false,
      optional: true,
      meta: { title: { 'zh-CN': '语音输入' }, description: { 'zh-CN': '把语音转成文字' } },
      rows: [{ rowId: 'voice', moduleName: '@deepseek-ai/dsh-voice', meta: { title: '语音输入' } }],
    },
    {
      name: 'third-plugin',
      official: false,
      availability: 'profile',
      enabled: true,
      installed: true,
      optional: false,
      meta: { title: '我的插件' },
      rows: [{ rowId: 'third', moduleName: 'third-plugin', entryId: 'entry-third' }],
    },
  ]
  const rows = [
    row({ entryId: 'entry-gw', moduleName: 'dsh-mobile-gateway', meta: undefined }),
    row({ entryId: 'entry-base', moduleName: '@deepseek-ai/dsh-base', meta: { title: '核心工具' } }),
    row({ entryId: 'entry-third', moduleName: 'third-plugin', meta: { title: '我的插件' } }),
  ]
  const { status, response } = await dispatch(managerDouble({ rows, bundles }), signature)
  assert.equal(status, 200)
  const body = openResponse(signature, 'GET', `${BASE}/plugins`, response)
  assert.equal(body.items.length, 3)
  assert.deepEqual(body.groups.map((group) => [group.id, group.title, group.kind]), [
    ['g_gateway', '移动网关', 'gateway'],
    ['g_core', '内置插件', 'official'],
    [body.groups[2].id, '语音输入', 'official'],
    [body.groups[3].id, '我的插件', 'installed'],
  ])
  assert.match(body.groups[2].id, /^g_b_[0-9a-f]{12}$/)
  assert.deepEqual(body.groups[1].items.map((item) => item.id), ['entry-base'])
  assert.equal(body.groups[2].bundle.enabled, false)
  assert.equal(body.groups[2].bundle.toggleable, true)
  assert.equal(body.groups[2].items.length, 1)
  assert.equal(body.groups[2].items[0].readOnly, true)
  assert.equal(body.groups[2].items[0].enabled, false)
  assert.equal(body.groups[3].bundle.enabled, true)
  assert.equal(body.groups[3].bundle.toggleable, true)
  assert.equal(body.groups[3].items[0].id, 'entry-third')
  assert.equal(JSON.stringify(body).includes('@deepseek-ai/dsh-experimental-voice-input-bundle'), false)
  assert.equal(JSON.stringify(body).includes('third-plugin'), false)
})

test('admin toggles a bundle by its opaque group id', async () => {
  const device = pairedDevice('admin')
  const bundles = [{
    name: '@deepseek-ai/dsh-experimental-voice-input-bundle',
    official: true,
    availability: 'installation',
    enabled: true,
    installed: false,
    optional: true,
    meta: { title: '语音输入' },
    rows: [{ rowId: 'voice', moduleName: '@deepseek-ai/dsh-voice', entryId: 'entry-voice' }],
  }]
  const rows = [row({ entryId: 'entry-voice', moduleName: '@deepseek-ai/dsh-voice', meta: { title: '语音输入' } })]
  const listing = signed(device, { method: 'GET', path: `${BASE}/plugins` })
  const listingResult = await dispatch(managerDouble({ rows, bundles }), listing)
  const body = openResponse(listing, 'GET', `${BASE}/plugins`, listingResult.response)
  const groupId = body.groups.find((group) => group.kind === 'official').id

  const seen = []
  const toggle = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/bundles/${groupId}/enabled`,
    body: { enabled: false },
  })
  const result = await dispatch(
    managerDouble({ rows, bundles, setBundle: (name, enabled) => seen.push([name, enabled]) }),
    toggle,
  )
  assert.equal(result.status, 200)
  assert.deepEqual(openResponse(toggle, 'POST', `${BASE}/plugins/bundles/${groupId}/enabled`, result.response), {
    ok: true,
    enabled: false,
  })
  assert.deepEqual(seen, [['@deepseek-ai/dsh-experimental-voice-input-bundle', false]])
})

test('bundle toggle requires admin and rejects unknown or read-only bundles', async () => {
  const bundles = [{
    name: 'locked-plugin',
    official: false,
    availability: 'profile',
    enabled: true,
    installed: true,
    readOnlyReason: 'management-required',
    meta: { title: '受保护插件' },
    rows: [{ rowId: 'one', moduleName: 'locked-plugin', entryId: 'entry-1' }],
  }]
  const rows = [row({ entryId: 'entry-1', moduleName: 'locked-plugin', meta: { title: '受保护插件' } })]
  const listing = signed(pairedDevice('admin'), { method: 'GET', path: `${BASE}/plugins` })
  const listingResult = await dispatch(managerDouble({ rows, bundles }), listing)
  const body = openResponse(listing, 'GET', `${BASE}/plugins`, listingResult.response)
  const groupId = body.groups.find((group) => group.kind === 'installed').id

  const operator = signed(pairedDevice('operator'), {
    method: 'POST',
    path: `${BASE}/plugins/bundles/${groupId}/enabled`,
    body: { enabled: false },
  })
  assert.equal((await dispatch(managerDouble({ rows, bundles }), operator)).status, 403)

  const readOnly = signed(pairedDevice('admin'), {
    method: 'POST',
    path: `${BASE}/plugins/bundles/${groupId}/enabled`,
    body: { enabled: false },
  })
  assert.equal((await dispatch(managerDouble({ rows, bundles }), readOnly)).status, 409)

  const missing = signed(pairedDevice('admin'), {
    method: 'POST',
    path: `${BASE}/plugins/bundles/g_b_000000000000/enabled`,
    body: { enabled: false },
  })
  assert.equal((await dispatch(managerDouble({ rows, bundles }), missing)).status, 404)
})

test('inventory revision rejects stale optimistic toggles', async () => {
  const device = pairedDevice('admin')
  const listing = signed(device, { method: 'GET', path: `${BASE}/plugins` })
  const listed = await dispatch(managerDouble(), listing)
  const inventory = openResponse(listing, 'GET', `${BASE}/plugins`, listed.response)
  assert.equal(typeof inventory.revision, 'string')
  assert.ok(inventory.revision.length > 0)

  let calls = 0
  const stale = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/entry-1/enabled`,
    body: { enabled: false, expectedRevision: 'stale_revision' },
  })
  const refused = await dispatch(managerDouble({ set: () => { calls += 1 } }), stale)
  assert.equal(refused.status, 409)
  assert.equal(calls, 0)

  const fresh = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/entry-1/enabled`,
    body: { enabled: false, expectedRevision: inventory.revision },
  })
  const accepted = await dispatch(managerDouble({ set: () => { calls += 1 } }), fresh)
  assert.equal(accepted.status, 200)
  assert.equal(calls, 1)
})

test('plugin toggles are idempotent and audited without module names', async () => {
  const device = pairedDevice('admin')
  let calls = 0
  const body = { enabled: false }
  const first = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/entry-1/enabled`,
    body,
  })
  first.request.headers['idempotency-key'] = 'idem-plugin-toggle-1'
  const second = signed(device, {
    method: 'POST',
    path: `${BASE}/plugins/entry-1/enabled`,
    body,
  })
  second.request.headers['idempotency-key'] = 'idem-plugin-toggle-1'

  const manager = managerDouble({ set: () => { calls += 1 } })
  const a = await dispatch(manager, first)
  assert.equal(a.status, 200)
  const b = await dispatch(manager, second)
  assert.equal(b.status, 200)
  assert.equal(calls, 1)

  const auditPath = join(process.env.DSH_HOME, 'storages', 'dsh-mobile-gateway', 'audit.jsonl')
  const lines = readFileSync(auditPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const record = lines[lines.length - 1]
  assert.equal(record.action, 'plugin')
  assert.equal(record.targetId, 'entry-1')
  assert.equal(record.enabled, false)
  assert.equal(record.result, 'ok')
  assert.equal(JSON.stringify(record).includes('some-plugin'), false)
  assert.equal(statSync(auditPath).mode & 0o777, 0o600)
})
