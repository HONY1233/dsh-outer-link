import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-commands-'))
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
  const bodyBytes = body === undefined
    ? Buffer.alloc(0)
    : Buffer.from(JSON.stringify({
      v: 2,
      c: e2ee.seal(keys.up, Buffer.from(JSON.stringify(body), 'utf8'), e2ee.upAad(method, path)).toString('base64'),
    }), 'utf8')
  const canonical = e2ee.canonicalString({ method, path, query, ts, nonce, bodyBytes })
  return {
    keys,
    ts,
    nonce,
    path,
    method,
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
    },
  }
}

function openResponse(sig, response) {
  const envelope = JSON.parse(response.body())
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  return JSON.parse(e2ee.open(sig.keys.down, sealed, e2ee.downAad(sig.method, sig.path, sig.ts, sig.nonce)).toString('utf8'))
}

async function call(route, sig) {
  const res = mockResponse()
  await route.handler(mockRequest({
    method: sig.request.method,
    url: sig.request.url,
    headers: sig.request.headers,
    body: sig.bodyBytes,
  }), res)
  return res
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

test('commands route lists normalized descriptors through the gateway', async () => {
  const seen = []
  const gateway = {
    async invoke(request) {
      seen.push(request)
      return [
        { name: 'plan', description: 'Plan the task', input: { hint: 'goal' } },
        { name: '', description: 'drop' },
        { name: 'feedback', description: 'Send feedback' },
      ]
    },
  }
  const services = { sessionController: {}, typertGateway: gateway, connection: { browserPeer: { id: 'p' } } }
  const { ctx, routes } = context(services)
  apply(ctx, { instanceId: 'cmd1', discovery: { enabled: false }, rtc: { enabled: false } })
  const route = routes.find((item) => item.path === `${BASE}/commands`)
  assert.ok(route)
  const sig = signed(pairedDevice('viewer'), { path: `${BASE}/commands`, query: '?sessionId=s1' })
  const res = await call(route, sig)
  assert.equal(res.statusCode, 200)
  const body = openResponse(sig, res)
  assert.deepEqual(body.items, [
    { name: 'plan', description: 'Plan the task', input: { hint: 'goal' } },
    { name: 'feedback', description: 'Send feedback' },
  ])
  assert.equal(seen[0].namespace, 'commands')
  assert.equal(seen[0].method, 'list')
  assert.deepEqual(seen[0].args, { agentId: 's1' })
})

test('prompt dispatches a slash command and falls back for unknown commands', async () => {
  const prompts = []
  const calls = []
  const controller = {
    async state() { return { cursor: 0, running: false } },
    async prompt(request) { prompts.push(request) },
  }
  const gateway = {
    async invoke(request) {
      calls.push(request)
      if (request.method === 'execute' && request.args.line === '/plan x') return { kind: 'command-run' }
      return undefined
    },
  }
  const { ctx, routes } = context({ sessionController: controller, typertGateway: gateway })
  apply(ctx, { instanceId: 'cmd2', discovery: { enabled: false }, rtc: { enabled: false } })
  const sessions = routes.find((item) => item.path === `${BASE}/sessions`)
  const device = pairedDevice('operator')

  const known = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/prompt`,
    body: { clientMessageId: 'm1', content: [{ type: 'text', text: '/plan x' }] },
  })
  const knownRes = await call(sessions, known)
  assert.equal(knownRes.statusCode, 200)
  assert.equal(openResponse(known, knownRes).handledAs, 'command')
  assert.equal(prompts.length, 0)
  assert.deepEqual(calls[0].args, { agentId: 's1', line: '/plan x', submittedAttachments: [] })

  const unknown = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/prompt`,
    body: { clientMessageId: 'm2', content: [{ type: 'text', text: '/unknown' }] },
  })
  const unknownRes = await call(sessions, unknown)
  assert.equal(unknownRes.statusCode, 200)
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].content[0].text, '/unknown')
})
