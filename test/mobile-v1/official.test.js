import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_UNARY_TIMEOUT_MS,
  NO_TIMEOUT_METHODS,
  OFFICIAL_DOWNLINKS,
  OFFICIAL_RPC_MAP_SOURCE,
  OFFICIAL_RPC_METHODS,
  OFFICIAL_RPC_METHOD_GROUPS,
  OFFICIAL_RPC_PATH,
  OfficialRpcError,
  RPC_TAGS,
  assertDetails,
  createOfficialDispatcher,
  createQuadrantBridge,
  errorResult,
  handleOfficialHttp,
  okResult,
  parseClientRequest,
  validateRpcResult,
} from '../../lib/mobile-v1/official.js'

function fakeResponse() {
  return {
    status: null,
    headers: null,
    body: '',
    writeHead(status, headers) { this.status = status; this.headers = headers },
    end(text = '') { this.body += text },
  }
}

test('official method baseline matches upstream rpc-map snapshot', () => {
  assert.equal(OFFICIAL_RPC_MAP_SOURCE.commit, 'a2981207b059fcc701806b31c0c141aa3e241374')
  assert.equal(OFFICIAL_RPC_METHODS.length, 53)
  assert.equal(new Set(OFFICIAL_RPC_METHODS).size, 53)
  assert.ok(OFFICIAL_RPC_METHOD_GROUPS.session.includes('session.create'))
  assert.ok(OFFICIAL_RPC_METHOD_GROUPS.host.includes('host.pickDirectory'))
  assert.ok(OFFICIAL_RPC_METHOD_GROUPS.command.includes('command.execute'))
  assert.ok(!OFFICIAL_RPC_METHODS.includes('llm.balance'))
  assert.throws(
    () => parseClientRequest({ type: 'client-request', rpcId: 'r0', method: 'llm.balance', payload: {} }),
    (error) => error.code === 'bad-request' && error.details.method === 'llm.balance',
  )
})

test('official envelope parse and result validation require details', () => {
  assert.deepEqual(parseClientRequest({ type: 'client-request', rpcId: 'r1', method: 'host.describe', payload: {} }), {
    type: 'client-request', rpcId: 'r1', method: 'host.describe', payload: {},
  })
  assert.throws(() => parseClientRequest({ type: 'nope', rpcId: 'r1', method: 'x' }), /client-request/)
  assert.throws(() => assertDetails(null), /details must be an object/)
  assert.throws(() => validateRpcResult({ ok: false, error: { code: 'x', message: 'y' } }), /details/)
  assert.throws(() => validateRpcResult({ ok: true }), /value/)
  assert.deepEqual(okResult(3), { ok: true, value: 3 })
  assert.deepEqual(errorResult('X', 'msg'), { ok: false, error: { code: 'X', message: 'msg', details: {} } })
  assert.equal(new OfficialRpcError('X', 'msg').toError().details && typeof new OfficialRpcError('X', 'msg').toError().details, 'object')
})

test('dispatcher returns success and error envelopes with stable rpcId', async () => {
  const dispatch = createOfficialDispatcher({
    methods: {
      'host.describe': async (payload) => okResult({ echo: payload }),
      'session.list': () => errorResult('UNAUTHORIZED', 'needs handshake', { reason: 'cookie' }),
      'settings.mutate': () => { throw new OfficialRpcError('SCOPE_DENIED', 'no scope', { scope: 'admin' }) },
    },
  })
  const ok = await dispatch({ type: 'client-request', rpcId: 'r1', method: 'host.describe', payload: { a: 1 } })
  assert.equal(ok.type, RPC_TAGS.serverResponse)
  assert.equal(ok.rpcId, 'r1')
  assert.deepEqual(ok.result, { ok: true, value: { echo: { a: 1 } } })

  const fail = await dispatch({ type: 'client-request', rpcId: 'r2', method: 'session.list' })
  assert.deepEqual(fail.result, { ok: false, error: { code: 'UNAUTHORIZED', message: 'needs handshake', details: { reason: 'cookie' } } })

  const thrown = await dispatch({ type: 'client-request', rpcId: 'r3', method: 'settings.mutate' })
  assert.equal(thrown.result.ok, false)
  assert.equal(thrown.result.error.code, 'SCOPE_DENIED')
  assert.deepEqual(thrown.result.error.details, { scope: 'admin' })

  const unknown = await dispatch({ type: 'client-request', rpcId: 'r4', method: 'nope' })
  assert.equal(unknown.result.ok, false)
  assert.equal(unknown.result.error.code, 'bad-request')
  assert.equal(typeof unknown.result.error.details, 'object')

  const malformed = await dispatch({ type: 'bad', rpcId: 'r5', method: 'host.describe' })
  assert.equal(malformed.result.ok, false)
  assert.deepEqual(malformed.result.error.details, {})
})

test('unary timeout applies except host.pickDirectory and command.execute', async () => {
  assert.equal(DEFAULT_UNARY_TIMEOUT_MS, 30_000)
  assert.ok(NO_TIMEOUT_METHODS.has('host.pickDirectory'))
  assert.ok(NO_TIMEOUT_METHODS.has('command.execute'))
  const dispatch = createOfficialDispatcher({
    timeoutMs: 15,
    methods: {
      'llm.models': () => new Promise((resolve) => setTimeout(() => resolve(okResult('late')), 40)),
      'host.pickDirectory': () => new Promise((resolve) => setTimeout(() => resolve(okResult('/picked')), 30)),
      'command.execute': () => new Promise((resolve) => setTimeout(() => resolve(okResult(0)), 30)),
    },
  })
  const timedOut = await dispatch({ type: 'client-request', rpcId: 't1', method: 'llm.models' })
  assert.equal(timedOut.result.ok, false)
  assert.equal(timedOut.result.error.code, 'timeout')
  assert.equal(timedOut.result.error.details.timeoutMs, 15)

  const pick = await dispatch({ type: 'client-request', rpcId: 't2', method: 'host.pickDirectory' })
  assert.deepEqual(pick.result, { ok: true, value: '/picked' })
  const command = await dispatch({ type: 'client-request', rpcId: 't3', method: 'command.execute' })
  assert.deepEqual(command.result, { ok: true, value: 0 })
})

test('four-quadrant bridge tracks server-request replies and rejects mismatched peers', async () => {
  const bridge = createQuadrantBridge({ timeoutMs: 1000, idFactory: () => 'generated-1' })
  const incoming = bridge.receive({ type: 'server-request', method: 'askUser', payload: { q: 1 } }, 'peer-a')
  assert.equal(incoming.accepted, true)
  assert.equal(incoming.rpcId, 'generated-1')
  assert.equal(bridge.pendingCount(), 1)

  const foreign = bridge.respond({ type: 'client-response', rpcId: 'generated-1', payload: { a: 1 } }, 'peer-b')
  assert.equal(foreign.accepted, false)
  assert.equal(foreign.error.code, 'forbidden-origin')

  const accepted = bridge.respond({ type: 'client-response', rpcId: 'generated-1', payload: { answer: 'yes' } }, 'peer-a')
  assert.deepEqual(accepted, { accepted: true, rpcId: 'generated-1' })
  assert.deepEqual(await incoming.promise, { ok: true, value: { answer: 'yes' } })
  assert.equal(bridge.pendingCount(), 0)

  const unknown = bridge.respond({ type: 'client-response', rpcId: 'missing' }, 'peer-a')
  assert.equal(unknown.accepted, false)
  assert.equal(unknown.error.code, 'not-pending')

  const notServer = bridge.receive({ type: 'client-response', rpcId: 'x' }, 'peer-a')
  assert.equal(notServer.accepted, false)
})

test('official HTTP entry: POST /api/ only, GET downlink gets 426', async () => {
  const downlink = fakeResponse()
  assert.equal(await handleOfficialHttp({ method: 'GET', url: OFFICIAL_DOWNLINKS.mux }, downlink), true)
  assert.equal(downlink.status, 426)
  assert.equal(JSON.parse(downlink.body).ok, false)

  const hostDownlink = fakeResponse()
  assert.equal(await handleOfficialHttp({ method: 'GET', url: OFFICIAL_DOWNLINKS.host }, hostDownlink), true)
  assert.equal(hostDownlink.status, 426)

  const getRpc = fakeResponse()
  assert.equal(await handleOfficialHttp({ method: 'GET', url: OFFICIAL_RPC_PATH }, getRpc), true)
  assert.equal(getRpc.status, 405)
  assert.equal(getRpc.headers.allow, 'POST')

  const dispatch = createOfficialDispatcher({ methods: { 'host.describe': () => okResult({ ready: true }) } })
  const post = fakeResponse()
  assert.equal(await handleOfficialHttp(
    { method: 'POST', url: OFFICIAL_RPC_PATH },
    post,
    { dispatcher: dispatch, readBody: async () => ({ type: 'client-request', rpcId: 'h1', method: 'host.describe' }) },
  ), true)
  assert.equal(post.status, 200)
  assert.deepEqual(JSON.parse(post.body), { type: 'server-response', rpcId: 'h1', result: { ok: true, value: { ready: true } } })

  assert.equal(await handleOfficialHttp({ method: 'GET', url: '/api/other' }, fakeResponse()), false)
})
