import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-feedback-'))
const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')
const {
  normalizeMessageFeedbackItem,
  normalizeMessageFeedbackList,
  parseMessageFeedbackDelete,
  parseMessageFeedbackPut,
  parseSessionFeedback,
} = await import('../../lib/mobile-v1/feedback.js')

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

function signed(device, { method = 'GET', path, query = '', body }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  const rawBodyText = body === undefined ? '' : JSON.stringify(body)
  const bodyBytes = body === undefined
    ? Buffer.alloc(0)
    : Buffer.from(JSON.stringify({ v: 2, c: e2ee.seal(keys.up, Buffer.from(rawBodyText, 'utf8'), e2ee.upAad(method, path)).toString('base64') }), 'utf8')
  const canonical = e2ee.canonicalString({ method, path, query, ts, nonce, bodyBytes })
  return {
    keys,
    ts,
    nonce,
    method,
    path: path + query,
    pathname: path,
    bodyBytes,
    request: {
      method,
      url: `${path}${query}`,
      headers: {
        'content-length': String(bodyBytes.length),
        'x-dsh-key-id': device.keyId,
        'x-dsh-ts': String(ts),
        'x-dsh-nonce': nonce,
        'x-dsh-sig': e2ee.sign(keys.sig, canonical),
        'x-dsh-device-credential': device.token,
      },
      body: bodyBytes,
    },
  }
}

function openResponse(sig, response) {
  const envelope = JSON.parse(response.body())
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  const aadPath = sig.pathname ?? sig.path
  return JSON.parse(e2ee.open(sig.keys.down, sealed, e2ee.downAad(sig.method, aadPath, sig.ts, sig.nonce)).toString('utf8'))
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

async function callSigned(routes, path, { scope = 'admin', method = 'POST', query = '', body } = {}) {
  const route = routes.find((item) => item.path === `${BASE}${path}`)
  assert.ok(route, `missing route ${path}`)
  const sig = signed(pairedDevice(scope), { method, path: `${BASE}${path}`, query, body })
  const res = mockResponse()
  await route.handler(mockRequest({
    method,
    url: sig.request.url,
    headers: sig.request.headers,
    body: sig.bodyBytes,
  }), res)
  if (res.statusCode >= 400) return { status: res.statusCode, error: JSON.parse(res.body()) }
  return { status: res.statusCode, body: openResponse(sig, res) }
}

async function callGet(routes, path, query = '', scope = 'viewer') {
  return callSigned(routes, path, { scope, method: 'GET', query })
}

const ITEM = {
  messageId: 'msg-1',
  rating: 'positive',
  note: 'clear answer',
  version: 'v-1',
  createdAt: 1000,
  updatedAt: 1100,
}

test('feedback normalizers drop malformed items and validate payloads', () => {
  assert.deepEqual(normalizeMessageFeedbackItem({ ...ITEM, note: undefined }), {
    messageId: 'msg-1',
    rating: 'positive',
    version: 'v-1',
    createdAt: 1000,
    updatedAt: 1100,
  })
  assert.equal(normalizeMessageFeedbackItem({ ...ITEM, rating: 'neutral' }), null)
  assert.equal(normalizeMessageFeedbackItem({ ...ITEM, messageId: '' }), null)
  assert.equal(normalizeMessageFeedbackItem({ ...ITEM, version: '' }), null)
  const list = normalizeMessageFeedbackList({ items: [ITEM, { ...ITEM, note: 'dupe' }, { messageId: '' }, null] })
  assert.deepEqual(list.map((row) => row.messageId), ['msg-1'])
  assert.equal(list[0].note, 'clear answer')

  assert.equal(parseMessageFeedbackPut({ sessionId: 's1', messageId: 'm1', rating: 'positive' }).request.ifVersion, null)
  assert.equal(parseMessageFeedbackPut({ sessionId: 's1', messageId: 'm1', rating: 'positive', note: 7 }).ok, false)
  assert.equal(parseMessageFeedbackPut({ sessionId: 's1', messageId: 'm1', rating: 'neutral' }).ok, false)
  assert.equal(parseMessageFeedbackDelete({ sessionId: 's1', messageId: 'm1', ifVersion: 'v-1' }).ok, true)
  assert.equal(parseMessageFeedbackDelete({ sessionId: 's1', messageId: 'm1', ifVersion: null }).ok, false)
  assert.equal(parseSessionFeedback({ sessionId: 's1', category: 'other' }).ok, true)
  assert.equal(parseSessionFeedback({ sessionId: 's1', category: 'unknown' }).ok, false)
  assert.equal(parseSessionFeedback({ sessionId: 's1', text: 1 }).ok, false)
})

test('message feedback list forwards exact gateway args and seals normalized items', async () => {
  const calls = []
  const gateway = {
    async invoke(request) {
      calls.push(request)
      return { ok: true, value: { items: [ITEM, { ...ITEM, version: '' }, { ...ITEM, messageId: 'msg-2', rating: 'negative' }] } }
    },
  }
  const { ctx, routes } = context({ typertGateway: gateway, connection: { browserPeer: { id: 'p' } } })
  apply(ctx, { instanceId: 'fb1', discovery: { enabled: false }, rtc: { enabled: false } })

  const response = await callGet(routes, '/feedback/messages', '?sessionId=s1')
  assert.equal(response.status, 200)
  assert.equal(response.body.ok, true)
  assert.equal(response.body.sessionId, 's1')
  assert.deepEqual(response.body.items.map((item) => item.messageId), ['msg-1', 'msg-2'])
  assert.equal(response.body.items[0].version, 'v-1')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].namespace, 'messageFeedback')
  assert.equal(calls[0].method, 'list')
  assert.deepEqual(calls[0].args, { request: { sessionId: 's1' } })
  assert.deepEqual(calls[0].peer, { id: 'p' })

  const missing = await callGet(routes, '/feedback/messages', '')
  assert.equal(missing.status, 400)
  const getOnWrite = await callGet(routes, '/feedback/messages/put')
  assert.equal(getOnWrite.status, 405)
})

test('message feedback list maps session-not-found and missing gateway to explicit failures', async () => {
  const gateway = {
    async invoke() {
      return { ok: false, error: { code: 'session-not-found', sessionId: 'nope' } }
    },
  }
  const first = context({ typertGateway: gateway })
  apply(first.ctx, { instanceId: 'fb2', discovery: { enabled: false }, rtc: { enabled: false } })
  const missing = await callGet(first.routes, '/feedback/messages', '?sessionId=nope')
  assert.equal(missing.status, 404)
  assert.equal(missing.error.error.code, 'feedback-session-not-found')

  const second = context({})
  apply(second.ctx, { instanceId: 'fb3', discovery: { enabled: false }, rtc: { enabled: false } })
  const unavailable = await callGet(second.routes, '/feedback/messages', '?sessionId=s1')
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.error.error.code, 'feedback-unavailable')

  const third = context({
    typertGateway: {
      async invoke() {
        const error = new Error('no such method')
        error.code = 'gateway/method-unavailable'
        throw error
      },
    },
  })
  apply(third.ctx, { instanceId: 'fb4', discovery: { enabled: false }, rtc: { enabled: false } })
  const thirdResult = await callGet(third.routes, '/feedback/messages', '?sessionId=s1')
  assert.equal(thirdResult.status, 503)
  assert.equal(thirdResult.error.error.code, 'feedback-unavailable')
})

test('message feedback put validates payload, requires admin and forwards CAS request', async () => {
  const calls = []
  const gateway = {
    async invoke(request) {
      calls.push(request)
      if (request.args.request.messageId === 'conflict') {
        return { ok: false, error: { code: 'version-conflict', current: null } }
      }
      if (request.args.request.messageId === 'missing') {
        return { ok: false, error: { code: 'target-not-found', sessionId: 's1', messageId: 'missing' } }
      }
      if (request.args.request.messageId === 'long') {
        return { ok: false, error: { code: 'note-too-large', maxBytes: 10, actualBytes: 20 } }
      }
      return { ok: true, value: { ...ITEM, messageId: request.args.request.messageId, rating: request.args.request.rating } }
    },
  }
  const { ctx, routes } = context({ typertGateway: gateway })
  apply(ctx, { instanceId: 'fb5', discovery: { enabled: false }, rtc: { enabled: false } })

  const created = await callSigned(routes, '/feedback/messages/put', {
    body: { sessionId: 's1', messageId: 'msg-1', rating: 'negative', note: 'fix this', ifVersion: null },
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.item.rating, 'negative')
  assert.equal(created.body.item.version, 'v-1')
  assert.equal(calls[0].namespace, 'messageFeedback')
  assert.equal(calls[0].method, 'put')
  assert.deepEqual(calls[0].args, {
    request: { sessionId: 's1', messageId: 'msg-1', rating: 'negative', note: 'fix this', ifVersion: null },
  })

  const updated = await callSigned(routes, '/feedback/messages/put', {
    body: { sessionId: 's1', messageId: 'msg-1', rating: 'positive', ifVersion: 'v-1' },
  })
  assert.equal(updated.status, 200)
  assert.equal(calls[1].args.request.ifVersion, 'v-1')
  assert.equal(Object.hasOwn(calls[1].args.request, 'note'), false)

  const conflict = await callSigned(routes, '/feedback/messages/put', {
    body: { sessionId: 's1', messageId: 'conflict', rating: 'positive', ifVersion: 'old' },
  })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.error.error.code, 'feedback-version-conflict')

  const target = await callSigned(routes, '/feedback/messages/put', {
    body: { sessionId: 's1', messageId: 'missing', rating: 'positive', ifVersion: null },
  })
  assert.equal(target.status, 404)
  assert.equal(target.error.error.code, 'feedback-target-not-found')

  const long = await callSigned(routes, '/feedback/messages/put', {
    body: { sessionId: 's1', messageId: 'long', rating: 'positive', note: 'too long', ifVersion: null },
  })
  assert.equal(long.status, 400)
  assert.equal(long.error.error.code, 'feedback-note-too-large')

  const viewer = await callSigned(routes, '/feedback/messages/put', {
    scope: 'operator',
    body: { sessionId: 's1', messageId: 'msg-1', rating: 'positive', ifVersion: null },
  })
  assert.equal(viewer.status, 403)
  assert.equal(viewer.error.error.code, 'scope-denied')

  const bad = await callSigned(routes, '/feedback/messages/put', {
    body: { sessionId: 's1', messageId: 'msg-1', rating: 'positive', ifVersion: '' },
  })
  assert.equal(bad.status, 400)
})

test('message feedback delete forwards version and stays idempotent on absence', async () => {
  const calls = []
  const gateway = {
    async invoke(request) {
      calls.push(request)
      if (request.args.request.messageId === 'conflict') {
        return { ok: false, error: { code: 'version-conflict', current: { ...ITEM } } }
      }
      return { ok: true, value: { absent: true } }
    },
  }
  const { ctx, routes } = context({ typertGateway: gateway })
  apply(ctx, { instanceId: 'fb6', discovery: { enabled: false }, rtc: { enabled: false } })

  const deleted = await callSigned(routes, '/feedback/messages/delete', {
    body: { sessionId: 's1', messageId: 'absent', ifVersion: 'v-9' },
  })
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.ok, true)
  assert.equal(deleted.body.absent, true)
  assert.deepEqual(calls[0].args, {
    request: { sessionId: 's1', messageId: 'absent', ifVersion: 'v-9' },
  })

  const conflict = await callSigned(routes, '/feedback/messages/delete', {
    body: { sessionId: 's1', messageId: 'conflict', ifVersion: 'old' },
  })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.error.error.code, 'feedback-version-conflict')

  const missingVersion = await callSigned(routes, '/feedback/messages/delete', {
    body: { sessionId: 's1', messageId: 'msg-1' },
  })
  assert.equal(missingVersion.status, 400)
})

test('session feedback record forwards trimmed shape and maps missing service', async () => {
  const calls = []
  const gateway = {
    async invoke(request) {
      calls.push(request)
      if (request.args.request.sessionId === 'missing') {
        return { ok: false, error: { code: 'session-not-found', sessionId: 'missing' } }
      }
      return { ok: true, value: { recorded: true } }
    },
  }
  const { ctx, routes } = context({ typertGateway: gateway })
  apply(ctx, { instanceId: 'fb7', discovery: { enabled: false }, rtc: { enabled: false } })

  const recorded = await callSigned(routes, '/feedback/session', {
    body: { sessionId: 's1', text: 'slow response', category: 'service-stability' },
  })
  assert.equal(recorded.status, 200)
  assert.equal(recorded.body.ok, true)
  assert.equal(recorded.body.recorded, true)
  assert.equal(calls[0].namespace, 'sessionFeedback')
  assert.equal(calls[0].method, 'record')
  assert.deepEqual(calls[0].args, {
    request: { sessionId: 's1', text: 'slow response', category: 'service-stability' },
  })

  const bare = await callSigned(routes, '/feedback/session', { body: { sessionId: 's2' } })
  assert.equal(bare.status, 200)
  assert.deepEqual(calls[1].args, { request: { sessionId: 's2' } })

  const missing = await callSigned(routes, '/feedback/session', {
    body: { sessionId: 'missing', text: 'x' },
  })
  assert.equal(missing.status, 404)
  assert.equal(missing.error.error.code, 'feedback-session-not-found')

  const badCategory = await callSigned(routes, '/feedback/session', {
    body: { sessionId: 's1', category: 'nope' },
  })
  assert.equal(badCategory.status, 400)

  const noGateway = context({})
  apply(noGateway.ctx, { instanceId: 'fb8', discovery: { enabled: false }, rtc: { enabled: false } })
  const unavailable = await callSigned(noGateway.routes, '/feedback/session', { body: { sessionId: 's1' } })
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.error.error.code, 'feedback-unavailable')
})
