import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-replay-'))

const e2ee = (await import('../../lib/mobile-v1/vendor/e2ee.cjs')).default
const { normalizeConfig } = await import('../../lib/mobile-v1/config.js')
const { registerRoutes } = await import('../../lib/mobile-v1/routes.js')
const { createActivationGate } = await import('../../lib/mobile-v1/activation-gate.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')

const BASE = '/api/mobile/v1'

function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    writeHead(status, headers = {}) {
      this.statusCode = status
      Object.assign(this.headers, headers)
      this.headersSent = true
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(Buffer.from(chunk))
    },
    body() { return Buffer.concat(chunks).toString('utf8') },
  }
}

function mockRequest({ method = 'GET', url = '/', headers = {}, bodyBytes = Buffer.alloc(0) } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3090', ...headers }
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroy = () => {}
  process.nextTick(() => {
    if (bodyBytes.length > 0) req.emit('data', bodyBytes)
    req.emit('end')
  })
  return req
}

function signed(device, { method, path, body, headers = {} }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  const rawBodyText = body === undefined ? '' : JSON.stringify(body)
  const bodyBytes = body === undefined
    ? Buffer.alloc(0)
    : Buffer.from(JSON.stringify({ v: 2, c: e2ee.seal(keys.up, Buffer.from(rawBodyText, 'utf8'), e2ee.upAad(method, path)).toString('base64') }), 'utf8')
  const canonical = e2ee.canonicalString({ method, path, query: '', ts, nonce, bodyBytes })
  return {
    keys,
    ts,
    nonce,
    method,
    path,
    request: {
      method,
      url: path,
      headers: {
        ...headers,
        'content-length': String(bodyBytes.length),
        'x-dsh-key-id': device.keyId,
        'x-dsh-ts': String(ts),
        'x-dsh-nonce': nonce,
        'x-dsh-sig': e2ee.sign(keys.sig, canonical),
        'x-dsh-device-credential': device.token,
      },
    },
    bodyBytes,
  }
}

function openResponse(sig, response) {
  const envelope = JSON.parse(response.body())
  const sealed = Buffer.concat([Buffer.from(envelope.n, 'base64url'), Buffer.from(envelope.c, 'base64')])
  return JSON.parse(e2ee.open(sig.keys.down, sealed, e2ee.downAad(sig.method, sig.path, sig.ts, sig.nonce)).toString('utf8'))
}

function makeDevice(name, scope) {
  const device = {
    deviceKey: randomBytes(32).toString('base64url'),
    keyId: randomBytes(8).toString('hex'),
    token: randomBytes(32).toString('base64url'),
  }
  const record = new DeviceStore().create({ name, keyId: device.keyId, deviceKey: device.deviceKey, credential: device.token, scope })
  return { ...device, deviceId: record.deviceId }
}

function fakeContext(pluginManager, services = {}) {
  const routes = []
  return {
    routes,
    ctx: {
      webServer: {
        register(route) { routes.push(route); return () => {} },
        registerUpgrade() { return () => {} },
      },
      effect(factory) { return factory() },
      on() { return () => true },
      logger: { error() {}, warn() {}, info() {}, debug() {} },
      get(name) { return services[name] ?? (name === 'pluginManager' ? pluginManager : null) },
    },
  }
}

test('device PATCH/DELETE and plugin toggle replay once by requestId on success', async () => {
  const toggles = []
  const pluginManager = {
    async listPlugins() {
      return [{ entryId: 'p1', moduleName: 'demo-plugin', meta: { title: 'Demo' }, enabled: true, fiberPhase: 'active' }]
    },
    async setPluginEnabled(entryId, enabled) { toggles.push([entryId, enabled]) },
  }
  const { ctx, routes } = fakeContext(pluginManager)
  registerRoutes(ctx, normalizeConfig({ instanceId: 'replay1' }))
  const plugins = routes.find((route) => route.path === `${BASE}/plugins`)
  const devices = routes.find((route) => route.path === `${BASE}/devices`)
  assert.ok(plugins && devices)
  const admin = makeDevice('Admin Phone', 'admin')
  const target = makeDevice('Other Phone', 'operator')

  // Plugin toggle replay with a fresh nonce but the same requestId.
  const toggle1 = signed(admin, { method: 'POST', path: `${BASE}/plugins/p1/enabled`, body: { enabled: false }, headers: { 'x-request-id': 'plugin-req-1' } })
  const res1 = mockResponse()
  await plugins.handler(mockRequest({ ...toggle1.request, bodyBytes: toggle1.bodyBytes }), res1)
  assert.equal(res1.statusCode, 200)
  assert.equal(openResponse(toggle1, res1).replayed, undefined)
  const toggle2 = signed(admin, { method: 'POST', path: `${BASE}/plugins/p1/enabled`, body: { enabled: true }, headers: { 'x-request-id': 'plugin-req-1' } })
  const res2 = mockResponse()
  await plugins.handler(mockRequest({ ...toggle2.request, bodyBytes: toggle2.bodyBytes }), res2)
  assert.equal(res2.statusCode, 200)
  const replay2 = openResponse(toggle2, res2)
  assert.equal(replay2.replayed, true)
  assert.equal(replay2.enabled, false)
  assert.deepEqual(toggles, [['p1', false]], 'toggle executes only once')

  // Device PATCH replay: second call with different body must return cached result.
  const patch1 = signed(admin, { method: 'PATCH', path: `${BASE}/devices/${target.deviceId}`, body: { name: 'Renamed' }, headers: { 'x-request-id': 'dev-patch-1' } })
  const p1 = mockResponse()
  await devices.handler(mockRequest({ ...patch1.request, bodyBytes: patch1.bodyBytes }), p1)
  assert.equal(p1.statusCode, 200)
  assert.equal(openResponse(patch1, p1).device.name, 'Renamed')
  const patch2 = signed(admin, { method: 'PATCH', path: `${BASE}/devices/${target.deviceId}`, body: { name: 'Second Name' }, headers: { 'x-request-id': 'dev-patch-1' } })
  const p2 = mockResponse()
  await devices.handler(mockRequest({ ...patch2.request, bodyBytes: patch2.bodyBytes }), p2)
  assert.equal(p2.statusCode, 200)
  const replayPatch = openResponse(patch2, p2)
  assert.equal(replayPatch.replayed, true)
  assert.equal(replayPatch.device.name, 'Renamed')
  assert.equal(new DeviceStore().findByKeyId(target.keyId).name, 'Renamed')

  // Device DELETE replay returns the cached success instead of not-found.
  const del1 = signed(admin, { method: 'DELETE', path: `${BASE}/devices/${target.deviceId}`, body: {}, headers: { 'x-request-id': 'dev-del-1' } })
  const d1 = mockResponse()
  await devices.handler(mockRequest({ ...del1.request, bodyBytes: del1.bodyBytes }), d1)
  assert.equal(d1.statusCode, 200)
  const del2 = signed(admin, { method: 'DELETE', path: `${BASE}/devices/${target.deviceId}`, body: {}, headers: { 'x-request-id': 'dev-del-1' } })
  const d2 = mockResponse()
  await devices.handler(mockRequest({ ...del2.request, bodyBytes: del2.bodyBytes }), d2)
  assert.equal(d2.statusCode, 200)
  assert.equal(openResponse(del2, d2).replayed, true)
  assert.equal(new DeviceStore().findByKeyId(target.keyId), null)
})

test('session writes and workspace attach replay once by requestId', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-replay-workspace-'))
  const created = []
  const prompted = []
  const archived = []
  const uploads = []
  const attached = []
  const services = {
    sessionController: {
      async create(request) { created.push(request); return { sessionId: 'sess_new' } },
      async state() { return { cursor: 1, running: false } },
      async prompt(request) { prompted.push(request); return { accepted: true } },
    },
    workspaceRegistry: {
      archivedSessionIds: [],
      list() { return [{ id: 'w1', title: 'Main', path: root, sessionIds: [] }] },
      async archiveSession(sessionId) { archived.push(sessionId) },
      async unarchiveSession() {},
      async pinSession() {},
      async unpinSession() {},
      async attachSession(workspaceId, sessionId) { attached.push([workspaceId, sessionId]) },
    },
    fileUploads: {
      async uploadStream(request) {
        uploads.push(request)
        return { receiptId: 'r-1', file: { attachmentId: 'sha', name: request.name, bytes: 3 } }
      },
    },
  }
  const { ctx, routes } = fakeContext(null, services)
  registerRoutes(ctx, normalizeConfig({ instanceId: 'replay2' }), { activationGate: createActivationGate() })
  const sessions = routes.find((route) => route.path === `${BASE}/sessions`)
  const workspaces = routes.find((route) => route.path === `${BASE}/workspaces`)
  assert.ok(sessions && workspaces)
  const admin = makeDevice('Admin Phone', 'admin')

  const send = async (route, signature) => {
    const res = mockResponse()
    await route.handler(mockRequest({ ...signature.request, bodyBytes: signature.bodyBytes }), res)
    assert.equal(res.statusCode, 200)
    return openResponse(signature, res)
  }

  // Admin session create replays the cached result without creating twice.
  const create1 = signed(admin, { method: 'POST', path: `${BASE}/sessions`, body: { cwd: '/tmp/a' }, headers: { 'x-request-id': 'sess-create-1' } })
  assert.equal((await send(sessions, create1)).sessionId, 'sess_new')
  const create2 = signed(admin, { method: 'POST', path: `${BASE}/sessions`, body: { cwd: '/tmp/b' }, headers: { 'x-request-id': 'sess-create-1' } })
  const createReplay = await send(sessions, create2)
  assert.equal(createReplay.replayed, true)
  assert.equal(createReplay.sessionId, 'sess_new')
  assert.equal(created.length, 1)

  // Prompt replay uses clientMessageId even without an explicit requestId.
  const promptBody = { clientMessageId: 'client-msg-1', content: [{ type: 'text', text: 'hello' }] }
  const prompt1 = signed(admin, { method: 'POST', path: `${BASE}/sessions/s1/prompt`, body: promptBody })
  assert.deepEqual(await send(sessions, prompt1), { ok: true, mode: 'sent' })
  const prompt2 = signed(admin, { method: 'POST', path: `${BASE}/sessions/s1/prompt`, body: promptBody })
  const promptReplay = await send(sessions, prompt2)
  assert.equal(promptReplay.replayed, true)
  assert.equal(promptReplay.mode, 'sent')
  assert.equal(prompted.length, 1)

  // Staged upload replay returns the cached receipt once.
  const uploadBody = { name: 'a.txt', data: Buffer.from('abc').toString('base64'), requestId: 'sess-upload-1' }
  const upload1 = signed(admin, { method: 'POST', path: `${BASE}/sessions/s1/upload`, body: uploadBody })
  assert.equal((await send(sessions, upload1)).receiptId, 'r-1')
  const upload2 = signed(admin, { method: 'POST', path: `${BASE}/sessions/s1/upload`, body: { name: 'b.txt', data: Buffer.from('xyz').toString('base64'), requestId: 'sess-upload-1' } })
  const uploadReplay = await send(sessions, upload2)
  assert.equal(uploadReplay.replayed, true)
  assert.equal(uploadReplay.receiptId, 'r-1')
  assert.equal(uploads.length, 1)

  // Workspace attach and session archive also replay once.
  const attachBody = { sessionId: 's1', requestId: 'ws-attach-1' }
  const attach1 = signed(admin, { method: 'POST', path: `${BASE}/workspaces/w1/attach`, body: attachBody })
  assert.equal((await send(workspaces, attach1)).ok, true)
  const attach2 = signed(admin, { method: 'POST', path: `${BASE}/workspaces/w1/attach`, body: attachBody })
  assert.equal((await send(workspaces, attach2)).replayed, true)
  assert.equal(attached.length, 1)

  const archiveBody = { archived: true }
  const archive1 = signed(admin, { method: 'POST', path: `${BASE}/sessions/s1/archive`, body: archiveBody, headers: { 'x-request-id': 'sess-archive-1' } })
  assert.equal((await send(sessions, archive1)).archived, true)
  const archive2 = signed(admin, { method: 'POST', path: `${BASE}/sessions/s1/archive`, body: archiveBody, headers: { 'x-request-id': 'sess-archive-1' } })
  const archiveReplay = await send(sessions, archive2)
  assert.equal(archiveReplay.replayed, true)
  assert.equal(archiveReplay.archived, true)
  assert.equal(archived.length, 1)
})
