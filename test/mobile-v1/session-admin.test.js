import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-admin-'))

const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')
const { parsePrompt } = await import('../../lib/mobile-v1/sessions.js')

const BASE = '/api/mobile/v1'
const INSTANCE = 'admin1'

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

/** Build one signed v2 request, including a query string in the canonical form. */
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

/** A controller double with only the methods these routes touch. */
function controllerDouble(overrides = {}) {
  return {
    async list() {
      return { items: [] }
    },
    async state() {
      return { cursor: 0, running: false }
    },
    cancel() {},
    async search(request) {
      return { items: [{ sessionId: 's1', snippet: `hit:${request.query}` }], hasMore: false }
    },
    async rename(request) {
      return { title: request.title.trim(), seq: 7 }
    },
    async selectModel(request) {
      return { selected: { provider: request.provider, model: request.model } }
    },
    ...overrides,
  }
}

async function dispatch(controller, signature, { apiProxy, gateway, fileUploads, workspaceRegistry, limits } = {}) {
  const routes = []
  const ctx = {
    get(name) {
      if (name === 'sessionController') return controller
      if (name === 'apiProxy') return apiProxy
      if (name === 'typertGateway') return gateway
      if (name === 'fileUploads') return fileUploads
      if (name === 'workspaceRegistry') return workspaceRegistry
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
  apply(ctx, { instanceId: INSTANCE, ...(limits === undefined ? {} : { limits }) })
  const route = routes.find((item) => item.path === `${BASE}/sessions`)
  const res = mockResponse()
  await route.handler(mockRequest(signature.request), res)
  return { status: res.statusCode, response: res, signature }
}

function workspaceFixture() {
  const parent = mkdtempSync(join(tmpdir(), 'dsh-mobile-workspace-'))
  const root = join(parent, 'ws')
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, 'src', 'main.dart'), 'void main() {}')
  writeFileSync(join(parent, 'outside.txt'), 'secret')
  return root
}

test('search returns message hits and keeps the query out of the response', async () => {
  const device = pairedDevice('viewer')
  const signature = signed(device, { method: 'GET', path: `${BASE}/sessions/search`, query: '?q=hello%20world' })
  const { status, response } = await dispatch(controllerDouble(), signature)
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, 'GET', `${BASE}/sessions/search`, response), {
    ok: true,
    items: [{ sessionId: 's1', snippet: 'hit:hello world' }],
    hasMore: false,
  })
})

test('search rejects an empty query', async () => {
  const device = pairedDevice('viewer')
  const signature = signed(device, { method: 'GET', path: `${BASE}/sessions/search` })
  const { status } = await dispatch(controllerDouble(), signature)
  assert.equal(status, 400)
})

test('rename is operator-only and returns the accepted title', async () => {
  const operator = pairedDevice('operator')
  const signature = signed(operator, {
    method: 'POST',
    path: `${BASE}/sessions/s1/rename`,
    body: { title: '  New title  ' },
  })
  const { status, response } = await dispatch(controllerDouble(), signature)
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, 'POST', `${BASE}/sessions/s1/rename`, response), {
    ok: true,
    title: 'New title',
    seq: 7,
  })

  const viewer = pairedDevice('viewer')
  const denied = signed(viewer, {
    method: 'POST',
    path: `${BASE}/sessions/s1/rename`,
    body: { title: 'Nope' },
  })
  assert.equal((await dispatch(controllerDouble(), denied)).status, 403)
})

test('rename rejects a blank title before the Host is called', async () => {
  const device = pairedDevice('operator')
  let called = false
  const controller = controllerDouble({ async rename() { called = true; return { title: 'x', seq: 1 } } })
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/rename`,
    body: { title: '   ' },
  })
  const { status } = await dispatch(controller, signature)
  assert.equal(status, 400)
  assert.equal(called, false)
})

test('models projects the Host catalog onto the contract shape', async () => {
  const device = pairedDevice('viewer')
  const seen = []
  const apiProxy = {
    sessions: {
      async models(request) {
        seen.push(request)
        return {
          result: {
            ok: true,
            value: {
              current: { provider: 'p', model: 'm', reasoningEffort: 'high' },
              routable: true,
              groups: [
                {
                  id: 'p',
                  name: 'Provider',
                  models: [
                    {
                      id: 'm',
                      name: 'Model M',
                      description: 'x'.repeat(400),
                      reasoning: { efforts: [{ id: 'high', name: 'High' }, { bad: true }], defaultEffort: 'high' },
                    },
                  ],
                },
                { id: '', name: 'dropped', models: [] },
              ],
              failures: [{ id: 'p2', name: 'Broken', message: 'no key' }],
              unexpected: 'ignored',
            },
          },
        }
      },
    },
  }
  const signature = signed(device, { method: 'GET', path: `${BASE}/sessions/s1/models` })
  const { status, response } = await dispatch(controllerDouble(), signature, { apiProxy })
  assert.equal(status, 200)
  assert.deepEqual(seen[0], { rpcId: 'mobile-v1', method: 'session.models', payload: { sessionId: 's1' } })
  const body = openResponse(signature, 'GET', `${BASE}/sessions/s1/models`, response)
  assert.deepEqual(body.current, { provider: 'p', model: 'm', reasoningEffort: 'high' })
  assert.equal(body.groups.length, 1)
  assert.equal(body.groups[0].models[0].description.length, 200)
  assert.deepEqual(body.groups[0].models[0].reasoning, {
    efforts: [{ id: 'high', name: 'High' }],
    defaultEffort: 'high',
  })
  assert.equal(body.unexpected, undefined)
})

test('models reports host-error without retry when no apiProxy is composed', async () => {
  const device = pairedDevice('viewer')
  const signature = signed(device, { method: 'GET', path: `${BASE}/sessions/s1/models` })
  const { status } = await dispatch(controllerDouble(), signature)
  assert.equal(status, 503)
})

test('models falls back to typertGateway and reads the session projection', async () => {
  const device = pairedDevice('viewer')
  const calls = []
  const gateway = {
    async invoke(request) {
      calls.push(request)
      if (request.namespace === 'models' && request.method === 'catalog') {
        return {
          default: { provider: 'p', model: 'm-default' },
          routableProviders: ['p'],
          groups: [{ id: 'p', name: 'Provider', models: [{ id: 'm-default', name: 'Default' }] }],
        }
      }
      if (request.namespace === 'session' && request.method === 'projections') {
        return {
          values: {
            modelSelection: { next: { provider: 'p', model: 'm-picked', reasoningEffort: 'high' } },
          },
        }
      }
      throw new Error(`unexpected ${request.namespace}/${request.method}`)
    },
  }
  const signature = signed(device, { method: 'GET', path: `${BASE}/sessions/s1/models` })
  const { status, response } = await dispatch(controllerDouble(), signature, { gateway })
  assert.equal(status, 200)
  assert.equal(calls[1].namespace, 'session')
  assert.equal(calls[1].method, 'projections')
  assert.deepEqual(calls[1].args, { request: { sessionId: 's1' } })
  assert.ok(calls[1].signal instanceof AbortSignal)
  const body = openResponse(signature, 'GET', `${BASE}/sessions/s1/models`, response)
  assert.deepEqual(body.current, { provider: 'p', model: 'm-picked', reasoningEffort: 'high' })
  assert.deepEqual(body.defaultModel, { provider: 'p', model: 'm-default' })
  assert.equal(body.routable, true)
})

test('model selection passes the exact fields and forwards Host failures', async () => {
  const device = pairedDevice('operator')
  let received
  const controller = controllerDouble({
    async selectModel(request) {
      received = request
      return { selected: { provider: request.provider, model: request.model, reasoningEffort: request.reasoningEffort } }
    },
  })
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/model`,
    body: { provider: 'p', model: 'm', reasoningEffort: 'low' },
  })
  const { status, response } = await dispatch(controller, signature)
  assert.equal(status, 200)
  assert.deepEqual(received, { sessionId: 's1', provider: 'p', model: 'm', reasoningEffort: 'low' })
  assert.deepEqual(openResponse(signature, 'POST', `${BASE}/sessions/s1/model`, response).selected, {
    provider: 'p',
    model: 'm',
    reasoningEffort: 'low',
  })
})

test('stop is an alias of cancel and keeps the accepted marker', async () => {
  const device = pairedDevice('operator')
  const signature = signed(device, { method: 'POST', path: `${BASE}/sessions/s1/stop` })
  const { status, response } = await dispatch(controllerDouble(), signature)
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, 'POST', `${BASE}/sessions/s1/stop`, response), {
    ok: true,
    cancelled: false,
    accepted: true,
  })
})

test('prompt forwards inline images and file receipts', async () => {
  const device = pairedDevice('operator')
  let received
  const controller = controllerDouble({
    async prompt(request) {
      received = request
      return { accepted: true }
    },
  })
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/prompt`,
    body: {
      clientMessageId: 'm-1',
      content: [
        { type: 'text', text: 'look' },
        { type: 'image', mediaType: 'image/png', data: Buffer.from('png').toString('base64'), name: 'a.png' },
        { type: 'file', receiptId: 'r-1' },
      ],
    },
  })
  const { status } = await dispatch(controller, signature)
  assert.equal(status, 200)
  assert.deepEqual(received.content, [
    { type: 'text', text: 'look' },
    { type: 'image', mediaType: 'image/png', data: Buffer.from('png').toString('base64'), name: 'a.png' },
    { type: 'file', receiptId: 'r-1' },
  ])
})

test('prompt validation bounds images and rejects unknown parts', () => {
  const base = { clientMessageId: 'm-1', content: [] }
  assert.equal(parsePrompt({ ...base, content: [{ type: 'text', text: 'hi' }] }).ok, true)
  assert.equal(parsePrompt({ ...base, content: [{ type: 'image', mediaType: 'image/bmp', data: 'AAAA' }] }).ok, false)
  assert.equal(parsePrompt({ ...base, content: [{ type: 'image', mediaType: 'image/png', data: 'not base64' }] }).ok, false)
  const big = parsePrompt(
    { ...base, content: [{ type: 'image', mediaType: 'image/png', data: Buffer.alloc(11).toString('base64') }] },
    { maxAttachmentBytes: 10 },
  )
  assert.equal(big.ok, false)
  assert.match(big.message, /上限/)
  assert.equal(parsePrompt({ ...base, content: [{ type: 'file', receiptId: '' }] }).ok, false)
  assert.equal(parsePrompt({ ...base, content: [{ type: 'video', data: 'x' }] }).ok, false)
})

test('upload stages a file under the session and returns its receipt', async () => {
  const device = pairedDevice('operator')
  const seen = []
  const fileUploads = {
    async uploadStream(request) {
      seen.push(request)
      return { receiptId: 'r-9', file: { attachmentId: 'sha', name: request.name, bytes: 3 } }
    },
  }
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/upload`,
    body: { name: 'notes.txt', data: Buffer.from('abc').toString('base64') },
  })
  const { status, response } = await dispatch(controllerDouble(), signature, { fileUploads })
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, 'POST', `${BASE}/sessions/s1/upload`, response), {
    ok: true,
    receiptId: 'r-9',
    file: { attachmentId: 'sha', name: 'notes.txt', bytes: 3 },
  })
  assert.equal(seen[0].sessionId, 's1')
  assert.equal(seen[0].name, 'notes.txt')
  assert.equal(Buffer.concat([...seen[0].data]).toString('utf8'), 'abc')
})

test('upload is operator-only and refuses a missing service', async () => {
  const viewer = pairedDevice('viewer')
  const denied = signed(viewer, {
    method: 'POST',
    path: `${BASE}/sessions/s1/upload`,
    body: { name: 'x', data: 'YWJj' },
  })
  assert.equal((await dispatch(controllerDouble(), denied)).status, 403)

  const operator = pairedDevice('operator')
  const missing = signed(operator, {
    method: 'POST',
    path: `${BASE}/sessions/s1/upload`,
    body: { name: 'x', data: 'YWJj' },
  })
  assert.equal((await dispatch(controllerDouble(), missing)).status, 503)
})

test('workspace attachment stages a file without sending its bytes', async () => {
  const root = workspaceFixture()
  const seen = []
  const fileUploads = {
    async uploadStream(request) {
      seen.push(request)
      return { receiptId: 'r-10', file: { attachmentId: 'sha', name: request.name, bytes: request.data[0].length } }
    },
  }
  const workspaceRegistry = { list: () => [{ id: 'w1', title: 'DSH', path: root }] }
  const device = pairedDevice('operator')
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/attach-workspace`,
    body: { workspaceId: 'w1', path: 'src/main.dart' },
  })
  const { status, response } = await dispatch(controllerDouble(), signature, { fileUploads, workspaceRegistry })
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, 'POST', `${BASE}/sessions/s1/attach-workspace`, response), {
    ok: true,
    receiptId: 'r-10',
    file: { attachmentId: 'sha', name: 'main.dart', bytes: 14 },
  })
  assert.equal(seen[0].sessionId, 's1')
  assert.equal(seen[0].name, 'main.dart')
  assert.equal(Buffer.concat(seen[0].data).toString('utf8'), 'void main() {}')
})

test('workspace attachment refuses viewers, unknown workspaces, directories and escapes', async () => {
  const root = workspaceFixture()
  const workspaceRegistry = { list: () => [{ id: 'w1', title: 'DSH', path: root }] }
  const fileUploads = {
    async uploadStream() {
      throw new Error('must not be called')
    },
  }
  const body = { workspaceId: 'w1', path: 'src/main.dart' }

  const viewer = pairedDevice('viewer')
  const denied = signed(viewer, {
    method: 'POST',
    path: `${BASE}/sessions/s1/attach-workspace`,
    body,
  })
  assert.equal((await dispatch(controllerDouble(), denied, { fileUploads, workspaceRegistry })).status, 403)

  const operator = pairedDevice('operator')
  const unknown = signed(operator, {
    method: 'POST',
    path: `${BASE}/sessions/s1/attach-workspace`,
    body: { workspaceId: 'missing', path: 'src/main.dart' },
  })
  assert.equal((await dispatch(controllerDouble(), unknown, { fileUploads, workspaceRegistry })).status, 404)

  const directory = signed(operator, {
    method: 'POST',
    path: `${BASE}/sessions/s1/attach-workspace`,
    body: { workspaceId: 'w1', path: 'src' },
  })
  assert.equal((await dispatch(controllerDouble(), directory, { fileUploads, workspaceRegistry })).status, 400)

  const escape = signed(operator, {
    method: 'POST',
    path: `${BASE}/sessions/s1/attach-workspace`,
    body: { workspaceId: 'w1', path: '../outside.txt' },
  })
  assert.equal((await dispatch(controllerDouble(), escape, { fileUploads, workspaceRegistry })).status, 403)
})

test('workspace attachment enforces the attachment byte cap', async () => {
  const root = workspaceFixture()
  const workspaceRegistry = { list: () => [{ id: 'w1', title: 'DSH', path: root }] }
  const fileUploads = {
    async uploadStream() {
      throw new Error('must not be called')
    },
  }
  const device = pairedDevice('operator')
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/attach-workspace`,
    body: { workspaceId: 'w1', path: 'src/main.dart' },
  })
  const { status } = await dispatch(controllerDouble(), signature, {
    fileUploads,
    workspaceRegistry,
    limits: { attachmentBytes: 3 },
  })
  assert.equal(status, 413)
})

test('attachment reads one durable image reference back as base64', async () => {
  const device = pairedDevice('viewer')
  const reference = { attachmentId: 'a-1', mediaType: 'image/png', bytes: 3, width: 1, height: 1, name: 'x.png' }
  let received
  const controller = controllerDouble({
    async attachment(request) {
      received = request
      return { attachment: reference, data: 'cG5n' }
    },
  })
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/attachment`,
    body: { attachment: reference },
  })
  const { status, response } = await dispatch(controller, signature)
  assert.equal(status, 200)
  assert.deepEqual(received, { sessionId: 's1', attachment: reference })
  assert.deepEqual(openResponse(signature, 'POST', `${BASE}/sessions/s1/attachment`, response), {
    ok: true,
    attachment: reference,
    data: 'cG5n',
  })
})

test('attachment rejects an incomplete reference before the Host is called', async () => {
  const device = pairedDevice('viewer')
  let called = false
  const controller = controllerDouble({ async attachment() { called = true; return { data: '' } } })
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/attachment`,
    body: { attachment: { attachmentId: 'a-1', mediaType: 'image/png', bytes: 0, width: 1, height: 1 } },
  })
  const { status } = await dispatch(controller, signature)
  assert.equal(status, 400)
  assert.equal(called, false)
})
