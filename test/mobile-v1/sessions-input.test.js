import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-input-'))

const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')

const BASE = '/api/mobile/v1'
const INSTANCE = 'input1'

/** Minimal ServerResponse double. */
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

/** IncomingMessage double that emits its body once read. */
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

/** A device row plus the secrets needed to sign for it. */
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

/** Build one signed v2 request. */
function signed(device, { method, path, body }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  let wire = Buffer.alloc(0)
  if (body !== undefined) {
    const sealed = e2ee.seal(keys.up, Buffer.from(JSON.stringify(body), 'utf8'), e2ee.upAad(method, path))
    wire = Buffer.from(JSON.stringify({ v: 2, c: sealed.toString('base64') }), 'utf8')
  }
  const canonical = e2ee.canonicalString({ method, path, query: '', ts, nonce, bodyBytes: wire })
  return {
    keys,
    ts,
    nonce,
    request: {
      method,
      url: path,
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

/** Open one sealed response envelope. */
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

/** Register the plugin around one controller and issue one request. */
async function dispatch(controller, signature) {
  const routes = []
  const ctx = {
    get(name) {
      return name === 'sessionController' ? controller : undefined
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
  const route = routes.find((item) => item.path === `${BASE}/sessions`)
  const res = mockResponse()
  await route.handler(mockRequest(signature.request), res)
  return res
}

/** Controller double recording the calls this slice makes. */
function fakeController({ running = false, prompt, cancel } = {}) {
  const calls = { create: [], prompt: [], cancel: [], state: 0 }
  return {
    calls,
    async create(request) {
      calls.create.push(request)
      return { sessionId: 's_new' }
    },
    async state() {
      calls.state += 1
      return { cursor: 7, running }
    },
    async prompt(request) {
      calls.prompt.push(request)
      if (prompt !== undefined) await prompt(request)
      return { accepted: true }
    },
    cancel(request) {
      calls.cancel.push(request)
      if (cancel !== undefined) cancel(request)
      return { accepted: true }
    },
  }
}

/** One text prompt body. */
function promptBody(overrides = {}) {
  return {
    clientMessageId: `cm_${randomBytes(6).toString('hex')}`,
    content: [{ type: 'text', text: '看看这个仓库' }],
    ...overrides,
  }
}

test('an admin device creates a session', async () => {
  const controller = fakeController()
  const body = { cwd: '/home/user/project', agentPreset: 'default' }
  const signature = signed(pairedDevice('admin'), { method: 'POST', path: `${BASE}/sessions`, body })
  const res = await dispatch(controller, signature)
  const payload = openResponse(signature, 'POST', `${BASE}/sessions`, res)

  assert.deepEqual(payload, { ok: true, sessionId: 's_new' })
  assert.deepEqual(controller.calls.create, [{ cwd: '/home/user/project', agentPreset: 'default' }])
})

test('an admin creates a session inside a registered workspace without cwd', async () => {
  const controller = fakeController()
  const body = { workspaceId: 'ws-main', agentPreset: 'ptc' }
  const signature = signed(pairedDevice('admin'), { method: 'POST', path: `${BASE}/sessions`, body })
  const res = await dispatch(controller, signature)
  const payload = openResponse(signature, 'POST', `${BASE}/sessions`, res)

  assert.deepEqual(payload, { ok: true, sessionId: 's_new' })
  assert.deepEqual(controller.calls.create, [{ workspaceId: 'ws-main', agentPreset: 'ptc' }])
  assert.equal('cwd' in controller.calls.create[0], false)
})

test('an operator device cannot create a session', async () => {
  const controller = fakeController()
  const signature = signed(pairedDevice(), { method: 'POST', path: `${BASE}/sessions`, body: {} })
  const res = await dispatch(controller, signature)

  assert.equal(res.statusCode, 403)
  assert.equal(controller.calls.create.length, 0)
})

test('admits an idle auto prompt as sent', async () => {
  const controller = fakeController()
  const body = promptBody()
  const signature = signed(pairedDevice(), { method: 'POST', path: `${BASE}/sessions/s1/prompt`, body })
  const res = await dispatch(controller, signature)
  const payload = openResponse(signature, 'POST', `${BASE}/sessions/s1/prompt`, res)

  assert.deepEqual(payload, { ok: true, mode: 'sent' })
  assert.deepEqual(controller.calls.prompt, [{
    requestId: body.clientMessageId,
    sessionId: 's1',
    mode: 'queue',
    content: [{ type: 'text', text: '看看这个仓库' }],
  }])
})

test('reports queued while running and steers on request', async () => {
  const controller = fakeController({ running: true })
  const device = pairedDevice()

  const auto = promptBody()
  const autoSig = signed(device, { method: 'POST', path: `${BASE}/sessions/s2/prompt`, body: auto })
  const autoRes = await dispatch(controller, autoSig)
  assert.equal(openResponse(autoSig, 'POST', `${BASE}/sessions/s2/prompt`, autoRes).mode, 'queued')
  assert.equal(controller.calls.prompt.at(-1).mode, 'queue')

  const steer = promptBody({ mode: 'steer' })
  const steerSig = signed(device, { method: 'POST', path: `${BASE}/sessions/s2/prompt`, body: steer })
  const steerRes = await dispatch(controller, steerSig)
  assert.equal(openResponse(steerSig, 'POST', `${BASE}/sessions/s2/prompt`, steerRes).mode, 'steered')
  assert.equal(controller.calls.prompt.at(-1).mode, 'steer')
})

test('rejects malformed prompts before touching the Host', async () => {
  const controller = fakeController()
  const device = pairedDevice()
  const cases = [
    promptBody({ clientMessageId: undefined }),
    promptBody({ clientMessageId: 'x'.repeat(65) }),
    promptBody({ content: [] }),
    promptBody({ content: [{ type: 'image', ref: 'x' }] }),
    promptBody({ content: [{ type: 'text', text: 'x'.repeat(100_001) }] }),
    promptBody({ mode: 'later' }),
  ]
  for (const body of cases) {
    const signature = signed(device, { method: 'POST', path: `${BASE}/sessions/s3/prompt`, body })
    const res = await dispatch(controller, signature)
    assert.equal(res.statusCode, 400, `expected 400 for ${JSON.stringify(body).slice(0, 80)}`)
    assert.equal(JSON.parse(res.body()).error.code, 'invalid-argument')
  }
  assert.equal(controller.calls.prompt.length, 0)
})

test('viewer devices cannot prompt', async () => {
  const controller = fakeController()
  const signature = signed(pairedDevice('viewer'), {
    method: 'POST', path: `${BASE}/sessions/s4/prompt`, body: promptBody(),
  })
  const res = await dispatch(controller, signature)
  assert.equal(res.statusCode, 403)
  assert.equal(JSON.parse(res.body()).error.code, 'scope-denied')
  assert.equal(controller.calls.prompt.length, 0)
})

test('cancel reports whether a turn was running', async () => {
  const device = pairedDevice()

  const running = fakeController({ running: true })
  const runSig = signed(device, { method: 'POST', path: `${BASE}/sessions/s5/cancel` })
  const runRes = await dispatch(running, runSig)
  assert.deepEqual(openResponse(runSig, 'POST', `${BASE}/sessions/s5/cancel`, runRes), { ok: true, cancelled: true })
  assert.deepEqual(running.calls.cancel, [{ sessionId: 's5' }])

  const idle = fakeController({ running: false })
  const idleSig = signed(device, { method: 'POST', path: `${BASE}/sessions/s5/cancel` })
  const idleRes = await dispatch(idle, idleSig)
  assert.deepEqual(openResponse(idleSig, 'POST', `${BASE}/sessions/s5/cancel`, idleRes), { ok: true, cancelled: false })
})

test('maps Host failures onto contract errors', async () => {
  const device = pairedDevice()

  const missing = fakeController({
    prompt() {
      throw Object.assign(new Error('session "s6" not found'), { code: 'session/not-found', isDSHRemoteError: true })
    },
  })
  const missSig = signed(device, { method: 'POST', path: `${BASE}/sessions/s6/prompt`, body: promptBody() })
  const missRes = await dispatch(missing, missSig)
  assert.equal(missRes.statusCode, 404)
  assert.equal(JSON.parse(missRes.body()).error.code, 'not-found')

  const busy = fakeController({
    prompt() {
      throw Object.assign(new Error('prompt rejected'), { code: 'session/agent-busy', isDSHRemoteError: true })
    },
  })
  const busySig = signed(device, { method: 'POST', path: `${BASE}/sessions/s6/prompt`, body: promptBody() })
  const busyRes = await dispatch(busy, busySig)
  assert.equal(busyRes.statusCode, 409)
  assert.equal(JSON.parse(busyRes.body()).error.retryable, true)
  assert.equal(JSON.parse(busyRes.body()).error.details.reason, 'session/agent-busy')
})

test('input routes are POST-only', async () => {
  const signature = signed(pairedDevice(), { method: 'GET', path: `${BASE}/sessions/s7/prompt` })
  const res = await dispatch(fakeController(), signature)
  assert.equal(res.statusCode, 405)
  assert.equal(res.headers.Allow, 'POST')
})
