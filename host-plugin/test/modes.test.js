import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../src/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-modes-'))

const { apply } = await import('../src/index.js')
const { DeviceStore } = await import('../src/store.js')

const BASE = '/api/mobile/v2'
const INSTANCE = 'modes1'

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

async function dispatch(services, signature, path = signature.request.url.split('?')[0]) {
  const routes = []
  const ctx = {
    get(name) {
      return services[name]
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
  apply(ctx, { instanceId: INSTANCE, discovery: { enabled: false }, rtc: { enabled: false }, ingress: { enabled: false } })
  const route = routes.find(
    (item) => (item.kind === 'exact' && item.path === path) ||
      (item.kind === 'prefix' && path.startsWith(item.path)),
  )
  const res = mockResponse()
  await route.handler(mockRequest(signature.request), res)
  return { status: res.statusCode, response: res, signature }
}

function presetsDouble(overrides = {}) {
  const calls = { select: [] }
  return {
    calls,
    async list() {
      return [
        { id: 'standard', order: 1 },
        { id: 'ptc', order: 2 },
        { id: 'custom', name: 'Custom', description: 'Mine', broken: 'internal path /secret' },
      ]
    },
    defaultId: 'standard',
    async select(agent, agentPreset) {
      calls.select.push([agent, agentPreset])
      return agentPreset
    },
    ...overrides,
  }
}

function controllerDouble({ result } = {}) {
  const calls = { resolveAgent: [] }
  return {
    calls,
    async resolveAgent(sessionId) {
      calls.resolveAgent.push(sessionId)
      return result ?? { agent: { id: sessionId } }
    },
  }
}

test('roster resolves built-in Chinese copy and hides host diagnostics', async () => {
  const presets = presetsDouble()
  const device = pairedDevice('viewer')
  const signature = signed(device, { method: 'GET', path: `${BASE}/agent-presets` })
  const { status, response } = await dispatch({ agentPresets: presets }, signature)
  const payload = openResponse(signature, 'GET', `${BASE}/agent-presets`, response)
  assert.equal(status, 200)
  assert.equal(payload.unavailable, false)
  assert.deepEqual(payload.items.map((item) => [item.id, item.name, item.isDefault, item.available]), [
    ['standard', '标准模式', true, true],
    ['ptc', 'PTC 模式', false, true],
    ['custom', 'Custom', false, false],
  ])
  assert.equal(JSON.stringify(payload).includes('secret'), false)
  assert.equal(payload.items[0].description, '处理代码、文件和资料，适合大多数任务。Agent 会按需使用检索、编辑和终端等工具。')
})

test('missing preset service reports unavailable instead of failing', async () => {
  const device = pairedDevice('viewer')
  const signature = signed(device, { method: 'GET', path: `${BASE}/agent-presets` })
  const { status, response } = await dispatch({}, signature)
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, 'GET', `${BASE}/agent-presets`, response), {
    ok: true,
    unavailable: true,
    items: [],
  })
})

test('admin switches a blank session preset', async () => {
  const presets = presetsDouble()
  const controller = controllerDouble()
  const device = pairedDevice('admin')
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/mode`,
    body: { agentPreset: 'ptc' },
  })
  const { status, response } = await dispatch(
    { agentPresets: presets, sessionController: controller },
    signature,
  )
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, 'POST', `${BASE}/sessions/s1/mode`, response), {
    ok: true,
    agentPreset: 'ptc',
  })
  assert.deepEqual(controller.calls.resolveAgent, ['s1'])
  assert.equal(presets.calls.select.length, 1)
  assert.equal(presets.calls.select[0][1], 'ptc')
})

test('operator cannot switch a session preset', async () => {
  const presets = presetsDouble()
  const controller = controllerDouble()
  const device = pairedDevice('operator')
  const signature = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/mode`,
    body: { agentPreset: 'ptc' },
  })
  const { status } = await dispatch(
    { agentPresets: presets, sessionController: controller },
    signature,
  )
  assert.equal(status, 403)
  assert.equal(controller.calls.resolveAgent.length, 0)
  assert.equal(presets.calls.select.length, 0)
})

test('locked and unknown preset errors use stable contract codes', async () => {
  for (const [hostCode, status, code] of [
    ['agent-preset/locked', 409, 'mode-locked'],
    ['agent-preset/not-found', 404, 'mode-not-found'],
    ['agent-preset/invalid', 404, 'mode-not-found'],
  ]) {
    const presets = presetsDouble({
      async select() {
        const error = new Error('host detail')
        error.code = hostCode
        throw error
      },
    })
    const device = pairedDevice('admin')
    const path = `${BASE}/sessions/s1/mode`
    const signature = signed(device, { method: 'POST', path, body: { agentPreset: 'x' } })
    const { status: actual, response } = await dispatch(
      { agentPresets: presets, sessionController: controllerDouble() },
      signature,
    )
    assert.equal(actual, status)
    // Error responses are plaintext JSON envelopes; read the error code.
    const envelope = JSON.parse(response.body())
    assert.equal(envelope.error.code, code)
  }
})

test('unknown session and missing services map to stable failures', async () => {
  const device = pairedDevice('admin')
  const path = `${BASE}/sessions/missing/mode`
  const signature = signed(device, { method: 'POST', path, body: { agentPreset: 'ptc' } })
  const error = new Error('not found')
  error.code = 'session/not-found'
  const { status, response } = await dispatch(
    { agentPresets: presetsDouble(), sessionController: controllerDouble({ result: { error } }) },
    signature,
  )
  assert.equal(status, 404)
  assert.equal(JSON.parse(response.body()).error.code, 'not-found')

  const missing = signed(device, { method: 'POST', path, body: { agentPreset: 'ptc' } })
  const unavailable = await dispatch({ sessionController: controllerDouble() }, missing)
  assert.equal(unavailable.status, 503)
  assert.equal(JSON.parse(unavailable.response.body()).error.code, 'modes-unavailable')
})
