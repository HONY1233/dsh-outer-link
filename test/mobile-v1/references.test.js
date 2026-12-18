import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-refs-'))
const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')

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

function mockRequest({ method = 'GET', url = '/', headers = {} } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3090', ...headers }
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroy = () => {}
  process.nextTick(() => req.emit('end'))
  return req
}

let device = null
function pairedDevice() {
  if (device !== null) return device
  device = {
    deviceKey: randomBytes(32).toString('base64url'),
    keyId: randomBytes(8).toString('hex'),
    token: randomBytes(32).toString('base64url'),
  }
  new DeviceStore().create({ name: 'Pixel', keyId: device.keyId, deviceKey: device.deviceKey, credential: device.token, scope: 'viewer' })
  return device
}

function signed(pair, { path, query = '' }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(pair.deviceKey, 'base64url'))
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
        'x-dsh-key-id': pair.keyId,
        'x-dsh-ts': String(ts),
        'x-dsh-nonce': nonce,
        'x-dsh-sig': e2ee.sign(keys.sig, canonical),
        'x-dsh-device-credential': pair.token,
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

test('file references forward exact wire args and normalize candidates', async () => {
  const calls = []
  const gateway = {
    async invoke(request) {
      calls.push(request)
      return [
        { path: 'src/main.dart', kind: 'file' },
        { path: 'src', kind: 'directory' },
        { path: 'bad', kind: 'other' },
      ]
    },
  }
  const { ctx, routes } = context({ sessionController: {}, typertGateway: gateway })
  apply(ctx, { instanceId: 'ref1', discovery: { enabled: false }, rtc: { enabled: false } })
  const route = routes.find((item) => item.path === `${BASE}/file-references`)
  assert.ok(route)
  const sig = signed(pairedDevice(), { path: `${BASE}/file-references`, query: '?sessionId=s1&query=main' })
  const res = mockResponse()
  await route.handler(mockRequest({ url: sig.request.url, headers: sig.request.headers }), res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(openResponse(sig, res), {
    ok: true,
    items: [{ path: 'src/main.dart', kind: 'file' }, { path: 'src', kind: 'directory' }],
  })
  assert.deepEqual(calls[0].args, { agentId: 's1', query: 'main' })
  assert.equal(calls[0].namespace, 'fileReferences')
  assert.equal(calls[0].method, 'list')
})

test('missing reference service degrades to reference-unavailable', async () => {
  const { ctx, routes } = context({ sessionController: {} })
  apply(ctx, { instanceId: 'ref2', discovery: { enabled: false }, rtc: { enabled: false } })
  const route = routes.find((item) => item.path === `${BASE}/session-references`)
  const sig = signed(pairedDevice(), { path: `${BASE}/session-references`, query: '?sessionId=s1' })
  const res = mockResponse()
  await route.handler(mockRequest({ url: sig.request.url, headers: sig.request.headers }), res)
  assert.equal(res.statusCode, 503)
  assert.match(res.body(), /reference-unavailable/)
})
