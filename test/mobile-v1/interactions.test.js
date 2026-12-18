import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-interactions-'))

const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')
const { pendingApprovalCount, pendingInteractions, subscribe } = await import('../../lib/mobile-v1/interactions.js')
const { streamSession } = await import('../../lib/mobile-v1/sessions.js')

const BASE = '/api/mobile/v1'
const INSTANCE = 'int1'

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

/** Controller double; interactions never touch it. */
function fakeController() {
  return {
    async state() {
      return { cursor: 1, running: false }
    },
  }
}

/** Register the plugin and expose the two captured waterfall listeners. */
function setup(options = {}) {
  const routes = []
  const handlers = new Map()
  const ctx = {
    get(name) {
      if (name === 'sessionController') return fakeController()
      if (name === 'workspaceRegistry') return options.workspaceRegistry
      return undefined
    },
    effect(factory) {
      return factory()
    },
    on(name, listener) {
      handlers.set(name, listener)
      return () => true
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
  }
  apply(ctx, { instanceId: INSTANCE }, options.answererState === undefined ? {} : { diagnostics: { answererState: options.answererState } })
  return { routes, handlers }
}

/** POST one answer to the mounted interaction route. */
async function postAnswer(routes, device, mount, rpcId, body) {
  const path = `${BASE}/${mount}/${rpcId}`
  const signature = signed(device, { method: 'POST', path, body })
  const route = routes.find((item) => item.path === `${BASE}/${mount}`)
  const res = mockResponse()
  await route.handler(mockRequest(signature.request), res)
  return { res, signature, path }
}

/** A downstream promise that never settles. */
function never() {
  return new Promise(() => {})
}

test('asks the phone and resolves an approval', async () => {
  const { handlers, routes } = setup({ answererState: 'available' })
  const device = pairedDevice()
  const frames = []
  const off = subscribe('s1', (frame) => frames.push(frame))

  const answer = handlers.get('approval/request')(
    { agent: { session: { id: 's1' } }, toolName: 'bash', reason: '会删除临时文件' },
    never,
  )
  const asked = frames.find((frame) => frame.type === 'approval/requested')
  assert.ok(asked, 'the phone must see the card')
  assert.equal(asked.data.sessionId, 's1')
  assert.equal(asked.data.toolName, 'bash')
  assert.equal(asked.data.reason, '会删除临时文件')
  assert.equal(asked.data.approvalId, asked.data.rpcId)

  const pending = pendingInteractions('s1')
  assert.equal(pending.length, 1)
  assert.equal(pending[0].rpcId, asked.data.rpcId)

  const { res, signature, path } = await postAnswer(routes, device, 'approvals', asked.data.rpcId, {
    sessionId: 's1', outcome: 'allowed-once',
  })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(openResponse(signature, 'POST', path, res), { ok: true })
  assert.equal(await answer, 'allowed-once')
  assert.ok(frames.some((frame) => frame.type === 'approval/resolved' && frame.data.outcome === 'allowed-once'))
  assert.deepEqual(pendingInteractions('s1'), [])

  const again = await postAnswer(routes, device, 'approvals', asked.data.rpcId, {
    sessionId: 's1', outcome: 'rejected',
  })
  assert.equal(again.res.statusCode, 409)
  assert.equal(JSON.parse(again.res.body()).error.code, 'not-pending')
  off()
})

test('delegates when no phone is watching', async () => {
  const { handlers } = setup()
  const frames = []
  const answer = await handlers.get('approval/request')(
    { agent: { session: { id: 's2' } }, toolName: 'bash' },
    async () => 'rejected',
  )
  assert.equal(answer, 'rejected')
  assert.deepEqual(frames, [])
  assert.deepEqual(pendingInteractions('s2'), [])
})

test('a desktop answer wins and closes the phone card', async () => {
  const { handlers } = setup()
  const frames = []
  const off = subscribe('s3', (frame) => frames.push(frame))
  const answer = await handlers.get('approval/request')(
    { agent: { session: { id: 's3' } }, toolName: 'write' },
    async () => 'allowed-once',
  )
  assert.equal(answer, 'allowed-once')
  assert.ok(frames.some((frame) => frame.type === 'approval/resolved' && frame.data.outcome === 'allowed-once'))
  assert.deepEqual(pendingInteractions('s3'), [])
  off()
})

test('viewer devices can see but not answer', async () => {
  const { handlers, routes } = setup()
  const device = pairedDevice('viewer')
  const frames = []
  const off = subscribe('s4', (frame) => frames.push(frame))
  const answer = handlers.get('approval/request')(
    { agent: { session: { id: 's4' } }, toolName: 'bash' },
    never,
  )
  const asked = frames.find((frame) => frame.type === 'approval/requested')
  const { res } = await postAnswer(routes, device, 'approvals', asked.data.rpcId, {
    sessionId: 's4', outcome: 'allowed-once',
  })
  assert.equal(res.statusCode, 403)
  assert.equal(JSON.parse(res.body()).error.code, 'scope-denied')
  off()
  void answer
})

test('answers a question by call id and rejects incomplete batches', async () => {
  const { handlers, routes } = setup({ answererState: 'available' })
  const device = pairedDevice()
  const frames = []
  const off = subscribe('s5', (frame) => frames.push(frame))
  const answer = handlers.get('user-questions/request')(
    {
      agent: { session: { id: 's5' } },
      questions: [{
        id: 'q1',
        question: '走哪条路？',
        options: [{ label: '快' }, { label: '稳', description: '多花两分钟' }],
      }],
      wait: { callId: 'call_1' },
    },
    never,
  )
  const asked = frames.find((frame) => frame.type === 'question/requested')
  assert.ok(asked)
  assert.equal(asked.data.rpcId, 'call_1')
  assert.equal(asked.data.questions[0].options[1].description, '多花两分钟')

  const incomplete = await postAnswer(routes, device, 'questions', 'call_1', {
    sessionId: 's5', answer: { answers: [] },
  })
  assert.equal(incomplete.res.statusCode, 400)
  assert.equal(pendingInteractions('s5').length, 1)

  const { res, signature, path } = await postAnswer(routes, device, 'questions', 'call_1', {
    sessionId: 's5', answer: { answers: [{ id: 'q1', selected: ['稳'] }] },
  })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(openResponse(signature, 'POST', path, res), { ok: true })
  assert.deepEqual(await answer, { answers: [{ id: 'q1', selected: ['稳'] }] })
  assert.ok(frames.some((frame) => frame.type === 'question/resolved' && frame.data.rpcId === 'call_1'))
  off()
})

test('rejects an answer for the wrong session', async () => {
  const { handlers, routes } = setup({ answererState: 'available' })
  const device = pairedDevice()
  const frames = []
  const off = subscribe('s6', (frame) => frames.push(frame))
  handlers.get('approval/request')(
    { agent: { session: { id: 's6' } }, toolName: 'bash' },
    never,
  )
  const asked = frames.find((frame) => frame.type === 'approval/requested')
  const { res } = await postAnswer(routes, device, 'approvals', asked.data.rpcId, {
    sessionId: 'other', outcome: 'rejected',
  })
  assert.equal(res.statusCode, 409)
  assert.equal(JSON.parse(res.body()).error.code, 'not-pending')
  off()
})

/** Wait until a predicate holds, yielding between checks. */
async function until(predicate) {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error('condition not reached')
}

/** Split SSE wire text into decrypted logical frames. */
function framesOf(text, keys, path, ts, nonce) {
  const frames = []
  for (const chunk of text.split('\n\n')) {
    const dataLine = chunk.split('\n').find((line) => line.startsWith('data: '))
    if (dataLine === undefined) continue
    const envelope = JSON.parse(dataLine.slice(6))
    const sealed = Buffer.concat([
      Buffer.from(envelope.n, 'base64url'),
      Buffer.from(envelope.c, 'base64'),
    ])
    frames.push(JSON.parse(e2ee.open(
      keys.down,
      sealed,
      e2ee.sseAad(path, ts, nonce, frames.length + 1),
    ).toString('utf8')))
  }
  return frames
}

test('the baseline carries pending cards and live frames reuse the watermark', async () => {
  const { handlers } = setup()
  const device = pairedDevice()
  const sessionId = 's7'
  const frames = []
  const off = subscribe(sessionId, (frame) => frames.push(frame))

  // One approval is already pending when the phone (re)connects.
  const approval = handlers.get('approval/request')(
    { agent: { session: { id: sessionId } }, toolName: 'bash' },
    never,
  )
  const asked = frames.find((frame) => frame.type === 'approval/requested')
  assert.ok(asked)

  const path = `${BASE}/sessions/${sessionId}/stream`
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(12))
  const req = new EventEmitter()
  req.destroy = () => {}
  const wire = { text: '', ended: false }
  const res = {
    headersSent: false,
    writeHead() {
      this.headersSent = true
    },
    write(chunk) {
      wire.text += chunk
    },
    end() {
      wire.ended = true
    },
  }
  const controller = {
    async state() {
      return { cursor: 5, running: false }
    },
    async *follow(_request, signal) {
      yield { type: 'snapshot', cursor: 5 }
      // End the stream when the test closes the request.
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    },
  }

  const done = streamSession(controller, req, res, { keys, request: { ts, nonce } }, sessionId, path)
  await until(() => wire.text.includes('data: '))
  const baseline = framesOf(wire.text, keys, path, ts, nonce)[0]
  assert.equal(baseline.type, 'baseline')
  assert.equal(baseline.seq, 5)
  assert.equal(baseline.data.pendingInteractions.length, 1)
  assert.equal(baseline.data.pendingInteractions[0].rpcId, asked.data.rpcId)
  assert.equal(typeof baseline.data.pendingApprovals, 'number')
  assert.ok(baseline.data.pendingApprovals >= 1)

  // A second card arrives while streaming: it carries the current watermark.
  const question = handlers.get('user-questions/request')(
    {
      agent: { session: { id: sessionId } },
      questions: [{ id: 'q1', question: '继续吗？' }],
      wait: { callId: 'call_7' },
    },
    never,
  )
  await until(() => wire.text.split('\n\n').filter((chunk) => chunk.includes('data: ')).length >= 2)
  const all = framesOf(wire.text, keys, path, ts, nonce)
  const requested = all.find((frame) => frame.type === 'question/requested')
  assert.ok(requested)
  assert.equal(requested.seq, 5)
  assert.equal(requested.data.rpcId, 'call_7')

  req.emit('close')
  await done
  assert.equal(wire.ended, true)
  off()
  void approval
  void question
})

test('stub host keeps interaction cards read-only and returns not-pending on answer', async () => {
  const { handlers, routes } = setup()
  const device = pairedDevice()
  const frames = []
  const off = subscribe('s-stub', (frame) => frames.push(frame))
  const approval = handlers.get('approval/request')(
    { agent: { session: { id: 's-stub' } }, toolName: 'bash' },
    never,
  )
  const asked = frames.find((frame) => frame.type === 'approval/requested')
  assert.ok(asked)
  const denied = await postAnswer(routes, device, 'approvals', asked.data.rpcId, {
    sessionId: 's-stub', outcome: 'allowed-once',
  })
  assert.equal(denied.res.statusCode, 409)
  assert.equal(JSON.parse(denied.res.body()).error.code, 'not-pending')
  assert.equal(pendingInteractions('s-stub').length, 1)
  assert.ok(!frames.some((frame) => frame.type === 'approval/resolved'))
  off()
  void approval
})

test('duplicate question rpcId does not overwrite the live pending card', async () => {
  const { handlers, routes } = setup({ answererState: 'available' })
  const device = pairedDevice()
  const frames = []
  const off = subscribe('s-dup', (frame) => frames.push(frame))
  const request = {
    agent: { session: { id: 's-dup' } },
    questions: [{ id: 'q1', question: '继续吗？' }],
    wait: { callId: 'dup_call' },
  }
  const first = handlers.get('user-questions/request')(request, never)
  const second = handlers.get('user-questions/request')(request, async () => 'downstream')
  assert.equal(await second, 'downstream')
  assert.equal(frames.filter((frame) => frame.type === 'question/requested').length, 1)
  assert.equal(pendingInteractions('s-dup').length, 1)
  assert.equal(pendingInteractions('s-dup')[0].rpcId, 'dup_call')
  const { res } = await postAnswer(routes, device, 'questions', 'dup_call', {
    sessionId: 's-dup', answer: { answers: [{ id: 'q1', selected: [] }] },
  })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(await first, { answers: [{ id: 'q1', selected: [] }] })
  off()
})

test('archiving a session emits approval/expired and settles the waiting waterfall', async () => {
  let archived = null
  const registry = {
    archivedSessionIds: [],
    async archiveSession(sessionId) { archived = sessionId },
    async unarchiveSession() {},
    async pinSession() {},
    async unpinSession() {},
  }
  const { handlers, routes } = setup({ answererState: 'available', workspaceRegistry: registry })
  const device = pairedDevice()
  const frames = []
  const off = subscribe('s-arch', (frame) => frames.push(frame))
  const approval = handlers.get('approval/request')(
    { agent: { session: { id: 's-arch' } }, toolName: 'bash' },
    never,
  )
  const asked = frames.find((frame) => frame.type === 'approval/requested')
  assert.ok(asked)
  assert.equal(pendingInteractions('s-arch').length, 1)

  const path = `${BASE}/sessions/s-arch/archive`
  const signature = signed(device, { method: 'POST', path, body: { archived: true } })
  const route = routes.find((item) => item.path === `${BASE}/sessions`)
  const res = mockResponse()
  await route.handler(mockRequest({
    method: 'POST',
    url: path,
    headers: signature.request.headers,
    body: signature.request.body,
  }), res)
  assert.equal(res.statusCode, 200)
  assert.equal(archived, 's-arch')
  assert.deepEqual(pendingInteractions('s-arch'), [])
  const expired = frames.find((frame) => frame.type === 'approval/expired')
  assert.ok(expired)
  assert.equal(expired.data.approvalId, asked.data.rpcId)
  assert.equal(await approval, 'cancelled')
  const refused = await postAnswer(routes, device, 'approvals', asked.data.rpcId, {
    sessionId: 's-arch', outcome: 'allowed-once',
  })
  assert.equal(refused.res.statusCode, 409)
  assert.equal(JSON.parse(refused.res.body()).error.code, 'not-pending')
  off()
})

test('one device answer converges all streams and duplicate answers get not-pending', async () => {
  const { handlers, routes } = setup({ answererState: 'available' })
  const operator = pairedDevice('operator')
  const admin = pairedDevice('admin')
  const firstFrames = []
  const secondFrames = []
  const offFirst = subscribe('s-multi', (frame) => firstFrames.push(frame))
  const offSecond = subscribe('s-multi', (frame) => secondFrames.push(frame))
  const approval = handlers.get('approval/request')(
    { agent: { session: { id: 's-multi' } }, toolName: 'bash' },
    never,
  )
  const asked = firstFrames.find((frame) => frame.type === 'approval/requested')
  assert.ok(asked)
  assert.ok(secondFrames.some((frame) => frame.type === 'approval/requested' && frame.data.rpcId === asked.data.rpcId))

  const winner = await postAnswer(routes, operator, 'approvals', asked.data.rpcId, {
    sessionId: 's-multi', outcome: 'allowed-once',
  })
  assert.equal(winner.res.statusCode, 200)
  assert.equal(await approval, 'allowed-once')
  const resolvedFirst = firstFrames.filter((frame) => frame.type === 'approval/resolved' && frame.data.approvalId === asked.data.rpcId)
  const resolvedSecond = secondFrames.filter((frame) => frame.type === 'approval/resolved' && frame.data.approvalId === asked.data.rpcId)
  assert.equal(resolvedFirst.length, 1)
  assert.equal(resolvedSecond.length, 1)
  assert.equal(resolvedSecond[0].data.outcome, 'allowed-once')

  const late = await postAnswer(routes, admin, 'approvals', asked.data.rpcId, {
    sessionId: 's-multi', outcome: 'rejected',
  })
  assert.equal(late.res.statusCode, 409)
  assert.equal(JSON.parse(late.res.body()).error.code, 'not-pending')
  offFirst()
  offSecond()
})


test('baseline pendingApprovals is a cross-session approval total and excludes questions', async () => {
  const { handlers } = setup()
  const device = pairedDevice()
  const framesA = []
  const framesB = []
  const offA = subscribe('s-count-a', (frame) => framesA.push(frame))
  const offB = subscribe('s-count-b', (frame) => framesB.push(frame))
  const before = pendingApprovalCount()
  const approvalA = handlers.get('approval/request')(
    { agent: { session: { id: 's-count-a' } }, toolName: 'bash' },
    never,
  )
  const approvalB = handlers.get('approval/request')(
    { agent: { session: { id: 's-count-b' } }, toolName: 'write' },
    never,
  )
  const afterApprovals = pendingApprovalCount()
  assert.equal(afterApprovals, before + 2)
  const question = handlers.get('user-questions/request')(
    { agent: { session: { id: 's-count-a' } }, questions: [{ id: 'q1', question: '继续吗？' }], wait: { callId: 'count_call' } },
    never,
  )
  assert.equal(pendingApprovalCount(), afterApprovals, 'questions never count in pendingApprovals')
  assert.ok(framesA.some((frame) => frame.type === 'approval/requested'))
  assert.ok(framesB.some((frame) => frame.type === 'approval/requested'))

  const path = `${BASE}/sessions/s-count-a/stream`
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(12))
  const req = new EventEmitter()
  req.destroy = () => {}
  const wire = { text: '' }
  const res = {
    headersSent: false,
    writeHead() { this.headersSent = true },
    write(chunk) { wire.text += chunk },
    end() {},
  }
  const controller = {
    async state() { return { cursor: 5, running: false } },
    async *follow(_request, signal) {
      yield { type: 'snapshot', cursor: 5 }
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    },
  }
  const done = streamSession(controller, req, res, { keys, request: { ts, nonce } }, 's-count-a', path)
  await until(() => wire.text.includes('data: '))
  const baseline = framesOf(wire.text, keys, path, ts, nonce)[0]
  assert.equal(baseline.data.pendingApprovals, afterApprovals)
  assert.equal(baseline.data.pendingInteractions.length, 2)
  req.emit('close')
  await done
  offA()
  offB()
  void approvalA
  void approvalB
  void question
})
