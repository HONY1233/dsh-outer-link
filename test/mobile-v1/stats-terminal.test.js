import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-stats-'))

const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')

const BASE = '/api/mobile/v1'
const INSTANCE = 'st1'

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
function pairedDevice(scope = 'viewer') {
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

function signed(device, { method, path, query = '', body, headers = {} }) {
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
    request: {
      method,
      url: `${path}${query}`,
      headers: {
        ...headers,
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

function controllerDouble(cwd = '') {
  return {
    async list() {
      return { items: [{ sessionId: 's1', title: 'one', cwd }] }
    },
  }
}

async function dispatch(controller, signature, { gateway, subprocess } = {}) {
  const routes = []
  const ctx = {
    get(name) {
      if (name === 'sessionController') return controller
      if (name === 'typertGateway') return gateway
      if (name === 'subprocess') return subprocess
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
  const route = routes.find((item) => item.path === `${BASE}/sessions`)
  const res = mockResponse()
  await route.handler(mockRequest(signature.request), res)
  return { status: res.statusCode, response: res, signature }
}

/** A PTY double: output is a real stream, writes are recorded. */
class FakeTerminal {
  constructor() {
    this.output = new PassThrough()
    this.writes = []
    this.terminated = false
    this.done = new Promise((resolve) => { this.settle = resolve })
  }

  write(data) {
    this.writes.push(data)
    return Promise.resolve()
  }

  async terminate() {
    this.terminated = true
    this.output.end()
    this.settle({ exitCode: 0, signal: null })
  }
}

test('stats read the session projections and expose each bucket', async () => {
  const calls = []
  const gateway = {
    async invoke(call) {
      calls.push(call)
      assert.equal(call.namespace, 'session')
      assert.equal(call.method, 'projections')
      assert.equal(call.args.request.sessionId, 's1')
      return {
        values: {
          sessionStats: { turns: 3, steps: 5, llmMs: 1200.4, toolMs: 800, ttftMs: 300, ttftSteps: 2, decodeMs: 900, decodeTokens: 42 },
          tokenUsage: { uncachedInputTokens: 100, outputTokens: 40, cacheReadTokens: 10, cacheWriteTokens: 5 },
          contextPressure: { pressureTokens: 155, projectedTokens: 160, contextWindow: 200000 },
        },
      }
    },
  }
  const signature = signed(pairedDevice('viewer'), { method: 'GET', path: `${BASE}/sessions/s1/stats` })
  const { status, response } = await dispatch(controllerDouble(), signature, { gateway })
  assert.equal(status, 200)
  assert.equal(calls.length, 1)
  assert.deepEqual(openResponse(signature, 'GET', `${BASE}/sessions/s1/stats`, response), {
    ok: true,
    sessionId: 's1',
    stats: { turns: 3, steps: 5, llmMs: 1200, toolMs: 800, ttftMs: 300, ttftSteps: 2, decodeMs: 900, decodeTokens: 42 },
    tokens: { uncachedInputTokens: 100, outputTokens: 40, cacheReadTokens: 10, cacheWriteTokens: 5, totalTokens: 155 },
    pressure: { pressureTokens: 155, projectedTokens: 160, contextWindow: 200000 },
  })
})

test('stats return null fields when the host lacks the projection unit', async () => {
  const signature = signed(pairedDevice('viewer'), { method: 'GET', path: `${BASE}/sessions/s1/stats` })
  const { status, response } = await dispatch(controllerDouble(), signature, { gateway: null })
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, 'GET', `${BASE}/sessions/s1/stats`, response), {
    ok: true,
    sessionId: 's1',
    stats: null,
    tokens: null,
    pressure: null,
  })
})

test('terminal commands require an admin device', async () => {
  const subprocess = { async spawnTerminal() { throw new Error('must not spawn') } }
  const signature = signed(pairedDevice('operator'), {
    method: 'POST',
    path: `${BASE}/sessions/s1/terminals`,
    body: { cols: 100, rows: 30 },
  })
  const { status } = await dispatch(controllerDouble(tmpdir()), signature, { subprocess })
  assert.equal(status, 403)
})

test('creates, writes to, reads and closes one session terminal', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-term-cwd-'))
  const fake = new FakeTerminal()
  const specs = []
  const subprocess = {
    async spawnTerminal(spec) {
      specs.push(spec)
      return fake
    },
  }
  const device = pairedDevice('admin')

  const created = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/terminals`,
    body: { cols: 120, rows: 40 },
  })
  const createResult = await dispatch(controllerDouble(cwd), created, { subprocess })
  assert.equal(createResult.status, 200)
  const createBody = openResponse(created, 'POST', `${BASE}/sessions/s1/terminals`, createResult.response)
  assert.equal(createBody.ok, true)
  assert.equal(createBody.terminal.running, true)
  assert.equal(createBody.terminal.cwd, cwd)
  assert.equal(specs.length, 1)
  assert.equal(specs[0].cwd, cwd)
  assert.equal(specs[0].cols, 120)
  assert.equal(specs[0].rows, 40)
  assert.deepEqual(specs[0].env.HISTFILE, '/dev/null')
  const terminalId = createBody.terminal.terminalId

  const listed = signed(device, { method: 'GET', path: `${BASE}/sessions/s1/terminals` })
  const listResult = await dispatch(controllerDouble(cwd), listed, { subprocess })
  const listBody = openResponse(listed, 'GET', `${BASE}/sessions/s1/terminals`, listResult.response)
  assert.deepEqual(listBody.items.map((item) => item.terminalId), [terminalId])

  const input = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/terminals/${terminalId}/input`,
    body: { text: 'echo hi' },
  })
  assert.equal((await dispatch(controllerDouble(cwd), input, { subprocess })).status, 200)
  assert.deepEqual(fake.writes, ['echo hi\n'])

  fake.output.write('\u001b[32mhi\u001b[0m\r\n')
  const outputPath = `${BASE}/sessions/s1/terminals/${terminalId}/output`
  const output = signed(device, { method: 'GET', path: outputPath, query: '?after=0' })
  const outputResult = await dispatch(controllerDouble(cwd), output, { subprocess })
  const outputBody = openResponse(output, 'GET', outputPath, outputResult.response)
  assert.equal(outputBody.chunks.map((chunk) => chunk.text).join(''), 'hi\n')
  assert.equal(outputBody.running, true)
  assert.equal(outputBody.truncated, false)
  assert.ok(outputBody.next >= 1)

  const close = signed(device, { method: 'DELETE', path: `${BASE}/sessions/s1/terminals/${terminalId}` })
  assert.equal((await dispatch(controllerDouble(cwd), close, { subprocess })).status, 200)
  assert.equal(fake.terminated, true)
})

test('terminal creation rejects a session without a working directory', async () => {
  const subprocess = { async spawnTerminal() { throw new Error('must not spawn') } }
  const signature = signed(pairedDevice('admin'), {
    method: 'POST',
    path: `${BASE}/sessions/s1/terminals`,
    body: {},
  })
  const { status } = await dispatch(controllerDouble(''), signature, { subprocess })
  assert.equal(status, 400)
})

test('terminal create, input and close replay once by requestId', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-term-replay-'))
  const fake = new FakeTerminal()
  const specs = []
  const subprocess = {
    async spawnTerminal(spec) {
      specs.push(spec)
      return fake
    },
  }
  const device = pairedDevice('admin')
  const controller = controllerDouble(cwd)

  const create1 = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/terminals`,
    body: { cols: 100, rows: 30, requestId: 'term-create-1' },
  })
  const createResult = await dispatch(controller, create1, { subprocess })
  const createBody = openResponse(create1, 'POST', `${BASE}/sessions/s1/terminals`, createResult.response)
  assert.equal(createResult.status, 200)
  const create2 = signed(device, {
    method: 'POST',
    path: `${BASE}/sessions/s1/terminals`,
    body: { cols: 100, rows: 30, requestId: 'term-create-1' },
  })
  const createReplay = openResponse(create2, 'POST', `${BASE}/sessions/s1/terminals`, (await dispatch(controller, create2, { subprocess })).response)
  assert.equal(createReplay.replayed, true)
  assert.equal(createReplay.terminal.terminalId, createBody.terminal.terminalId)
  assert.equal(specs.length, 1)

  const terminalId = createBody.terminal.terminalId
  const inputPath = `${BASE}/sessions/s1/terminals/${terminalId}/input`
  const input1 = signed(device, { method: 'POST', path: inputPath, body: { text: 'echo hi', requestId: 'term-input-1' } })
  assert.equal((await dispatch(controller, input1, { subprocess })).status, 200)
  const input2 = signed(device, { method: 'POST', path: inputPath, body: { text: 'echo hi', requestId: 'term-input-1' } })
  const inputReplay = openResponse(input2, 'POST', inputPath, (await dispatch(controller, input2, { subprocess })).response)
  assert.equal(inputReplay.replayed, true)
  assert.deepEqual(fake.writes, ['echo hi\n'])

  const deletePath = `${BASE}/sessions/s1/terminals/${terminalId}`
  const delete1 = signed(device, { method: 'DELETE', path: deletePath, headers: { 'x-request-id': 'term-delete-1' } })
  assert.equal((await dispatch(controller, delete1, { subprocess })).status, 200)
  const delete2 = signed(device, { method: 'DELETE', path: deletePath, headers: { 'x-request-id': 'term-delete-1' } })
  const deleteResult = await dispatch(controller, delete2, { subprocess })
  assert.equal(deleteResult.status, 200)
  assert.equal(openResponse(delete2, 'DELETE', deletePath, deleteResult.response).replayed, true)
  assert.equal(fake.terminated, true)
})
