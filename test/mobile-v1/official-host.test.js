import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { WebSocket } from 'ws'

import {
  OFFICIAL_DOWNLINKS,
  OFFICIAL_RPC_PATH,
  RPC_TAGS,
  errorResult,
  okResult,
} from '../../lib/mobile-v1/official.js'
import { createOfficialHost } from '../../lib/mobile-v1/official-host.js'

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}

function closeServer(server) {
  server.closeAllConnections?.()
  return new Promise((resolve) => server.close(resolve))
}

async function waitFor(messagePromises, predicate, timeoutMs = 1000) {
  const start = Date.now()
  let index = 0
  while (Date.now() - start < timeoutMs) {
    while (index < messagePromises.length) {
      const value = await Promise.race([
        messagePromises[index],
        new Promise((resolve) => setTimeout(() => resolve(null), 10)),
      ])
      index += 1
      if (value !== null && predicate(value)) return value
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('message not received')
}

test('official host enforces cookie exchange, dispatch, unknown methods and downlink 426', async () => {
  const secret = 'test-cookie-secret'
  const launchToken = 'launch-token-value'
  let host
  const server = http.createServer(async (req, res) => {
    if (req.url?.startsWith('/?') || req.url === '/') {
      if (host.handleIndexExchange(req, res)) return
      res.writeHead(404)
      res.end()
      return
    }
    const handled = await host.handleHttp(req, res)
    if (!handled && !res.headersSent) {
      res.writeHead(404)
      res.end()
    }
  })
  const port = await listen(server)
  const authority = `http://127.0.0.1:${port}`
  host = createOfficialHost({
    methods: {
      'session.list': (payload, context) => okResult({ payload, rpcId: context.rpcId }),
      'settings.mutate': () => okResult('never'),
    },
    cookie: { secret, authority, launchToken },
    requireCookie: true,
    serveIndexExchange: true,
    authorizeMethod: ({ method }) => (method === 'settings.mutate'
      ? { ok: false, code: 'SCOPE_DENIED', message: 'denied', details: { reason: 'policy' } }
      : { ok: true }),
  })
  const base = `http://127.0.0.1:${port}`
  try {
    assert.ok(host.methodNames().includes('host.describe'))
    assert.ok(!host.methodNames().includes('llm.balance'))

    const unauth = await fetch(`${base}${OFFICIAL_RPC_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'r0', method: 'host.describe' }),
    })
    assert.equal(unauth.status, 401)

    const exchange = await fetch(`${base}/?token=${launchToken}`, { redirect: 'manual' })
    assert.equal(exchange.status, 303)
    assert.equal(exchange.headers.get('location'), './')
    const setCookie = exchange.headers.get('set-cookie')
    assert.match(setCookie, /HttpOnly/)
    assert.match(setCookie, /SameSite=Strict/)
    const cookie = setCookie.split(';')[0]

    const wrongToken = await fetch(`${base}/?token=wrong`, { redirect: 'manual' })
    assert.equal(wrongToken.status, 401)

    const rpc = async (body) => {
      const response = await fetch(`${base}${OFFICIAL_RPC_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      })
      return { status: response.status, body: await response.json() }
    }
    const describe = await rpc({ type: 'client-request', rpcId: 'r1', method: 'host.describe', payload: {} })
    assert.equal(describe.status, 200)
    assert.equal(describe.body.result.ok, true)
    assert.equal(describe.body.result.value.ready, true)
    assert.ok(describe.body.result.value.methods.includes('host.describe'))

    const echo = await rpc({ type: 'client-request', rpcId: 'r2', method: 'session.list', payload: { a: 1 } })
    assert.deepEqual(echo.body.result, { ok: true, value: { payload: { a: 1 }, rpcId: 'r2' } })

    const unknown = await rpc({ type: 'client-request', rpcId: 'r3', method: 'llm.balance', payload: {} })
    assert.equal(unknown.status, 200)
    assert.equal(unknown.body.result.ok, false)
    assert.equal(unknown.body.result.error.code, 'bad-request')
    assert.equal(typeof unknown.body.result.error.details, 'object')

    const denied = await rpc({ type: 'client-request', rpcId: 'r4', method: 'settings.mutate', payload: {} })
    assert.equal(denied.body.result.ok, false)
    assert.equal(denied.body.result.error.code, 'SCOPE_DENIED')
    assert.deepEqual(denied.body.result.error.details, { reason: 'policy' })

    const badEnvelope = await rpc({ type: 'nope', rpcId: 'r5', method: 'session.list' })
    assert.equal(badEnvelope.body.result.error.code, 'bad-request')

    for (const path of [OFFICIAL_DOWNLINKS.mux, OFFICIAL_DOWNLINKS.host]) {
      const downlink = await fetch(`${base}${path}`, { headers: { cookie } })
      assert.equal(downlink.status, 426)
      const body = await downlink.json()
      assert.equal(body.error.code, 'upgrade-required')
    }

    const tampered = await fetch(`${base}${OFFICIAL_RPC_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${cookie}x` },
      body: JSON.stringify({ type: 'client-request', rpcId: 'r6', method: 'host.describe' }),
    })
    assert.equal(tampered.status, 401)
  } finally {
    await host.close()
    await closeServer(server)
  }
})

test('official host serves /connect for API operator cookies and accepts them on API and downlinks', async () => {
  const secret = 'connect-host-secret'
  const launchToken = 'connect-host-token'
  const peers = []
  let host
  const server = http.createServer(async (req, res) => {
    if (req.url?.startsWith('/connect')) {
      if (host.handleConnect(req, res)) return
      res.writeHead(404)
      res.end()
      return
    }
    if (req.url?.startsWith('/?') || req.url === '/') {
      if (host.handleIndexExchange(req, res)) return
      res.writeHead(404)
      res.end()
      return
    }
    const handled = await host.handleHttp(req, res)
    if (!handled && !res.headersSent) {
      res.writeHead(404)
      res.end()
    }
  })
  const port = await listen(server)
  const authority = `http://127.0.0.1:${port}`
  host = createOfficialHost({
    methods: {
      'session.list': (payload, context) => {
        peers.push(context.peer)
        return okResult({ payload, rpcId: context.rpcId })
      },
    },
    cookie: { secret, authority, launchToken },
    requireCookie: true,
    serveIndexExchange: true,
    serveConnect: true,
  })
  const base = `http://127.0.0.1:${port}`
  try {
    const invalidDeclaration = await fetch(`${base}/connect?token=${launchToken}&interactions=maybe`, { redirect: 'manual' })
    assert.equal(invalidDeclaration.status, 400)
    assert.equal(host.operatorCount(), 0)

    const invalidToken = await fetch(`${base}/connect?token=wrong`, { redirect: 'manual' })
    assert.equal(invalidToken.status, 401)
    assert.equal(host.operatorCount(), 0)

    const connect = await fetch(`${base}/connect?token=${launchToken}&interactions=answer`, { redirect: 'manual' })
    assert.equal(connect.status, 302)
    assert.equal(connect.headers.get('location'), './api/remote.mux')
    assert.equal(host.operatorCount(), 1)
    const setCookie = connect.headers.get('set-cookie')
    assert.match(setCookie, /HttpOnly/)
    assert.match(setCookie, /SameSite=Strict/)
    assert.doesNotMatch(setCookie, /Secure/)
    const apiCookie = setCookie.split(';')[0]

    const rpc = await fetch(`${base}${OFFICIAL_RPC_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: apiCookie },
      body: JSON.stringify({ type: 'client-request', rpcId: 'c1', method: 'session.list', payload: { ok: 1 } }),
    })
    assert.equal(rpc.status, 200)
    const body = await rpc.json()
    assert.equal(body.result.ok, true)
    assert.equal(peers.at(-1).operatorId.length > 0, true)
    assert.equal(peers.at(-1).interactions, 'answer')

    const downlink = await fetch(`${base}${OFFICIAL_DOWNLINKS.mux}`, { headers: { cookie: apiCookie } })
    assert.equal(downlink.status, 426)

    const browserExchange = await fetch(`${base}/?token=${launchToken}`, { redirect: 'manual' })
    assert.equal(browserExchange.status, 303)
    const browserCookie = browserExchange.headers.get('set-cookie').split(';')[0]
    const browserRpc = await fetch(`${base}${OFFICIAL_RPC_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: browserCookie },
      body: JSON.stringify({ type: 'client-request', rpcId: 'b1', method: 'host.describe', payload: {} }),
    })
    assert.equal(browserRpc.status, 200)
    const browserBody = await browserRpc.json()
    assert.equal(browserBody.result.ok, true)

    const renewedApi = host.renewSession({ headers: { cookie: apiCookie } })
    assert.equal(renewedApi.ok, true)
    assert.equal(renewedApi.kind, 'api')
    assert.equal(renewedApi.operatorId, peers.at(-1).operatorId)
    assert.equal(host.operatorCount(), 1)
    const renewedApiCookie = renewedApi.setCookie.split(';')[0]
    const renewedRpc = await fetch(`${base}${OFFICIAL_RPC_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: renewedApiCookie },
      body: JSON.stringify({ type: 'client-request', rpcId: 'c2', method: 'host.describe', payload: {} }),
    })
    assert.equal(renewedRpc.status, 200)
    assert.equal((await renewedRpc.json()).result.ok, true)

    const renewedBrowser = host.renewSession({ headers: { cookie: browserCookie } })
    assert.equal(renewedBrowser.ok, true)
    assert.equal(renewedBrowser.kind, 'browser')
    const renewedBrowserRpc = await fetch(`${base}${OFFICIAL_RPC_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: renewedBrowser.setCookie.split(';')[0] },
      body: JSON.stringify({ type: 'client-request', rpcId: 'b2', method: 'host.describe', payload: {} }),
    })
    assert.equal(renewedBrowserRpc.status, 200)
    assert.equal((await renewedBrowserRpc.json()).result.ok, true)
    assert.equal(host.renewSession({ headers: { cookie: 'other=x' } }).ok, false)
  } finally {
    await host.close()
    await closeServer(server)
  }
})

test('official host WebSocket downlinks broadcast sequenced frames and resolve four-quadrant replies', async () => {
  const secret = 'ws-secret'
  const launchToken = 'ws-launch'
  let host
  const server = http.createServer(async (req, res) => {
    const handled = await host.handleHttp(req, res)
    if (!handled && !res.headersSent) {
      res.writeHead(404)
      res.end()
    }
  })
  const port = await listen(server)
  const authority = `http://127.0.0.1:${port}`
  host = createOfficialHost({
    cookie: { secret, authority, launchToken },
    requireCookie: true,
  })
  server.on('upgrade', (req, socket, head) => host.handleUpgrade(req, socket, head))
  const base = `http://127.0.0.1:${port}`
  try {
    const { issueOfficialCookie } = await import('../../lib/mobile-v1/auth/official-cookie.js')
    const issued = issueOfficialCookie({ secret, authority })
    const cookieHeader = `${issued.name}=${issued.value}`

    const ws = new WebSocket(`ws://127.0.0.1:${port}${OFFICIAL_DOWNLINKS.mux}`, { headers: { cookie: cookieHeader } })
    const messages = []
    ws.on('message', (data) => messages.push(JSON.parse(String(data))))
    await new Promise((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
    })
    assert.equal(host.subscriberCount('mux'), 1)

    const first = host.broadcast('mux', { type: 'hello', payload: { n: 1 } })
    assert.equal(first.seq, 1)
    const second = host.broadcast('mux', { type: 'hello', payload: { n: 2 } })
    assert.equal(second.seq, 2)

    const request = host.sendServerRequest('mux', { rpcId: 'srv-1', method: 'askUser', payload: { q: 1 } })
    assert.equal(request.accepted, true)
    const serverRequestFrame = await waitFor(messages, (message) => message.type === RPC_TAGS.serverRequest)
    assert.equal(serverRequestFrame.rpcId, 'srv-1')
    assert.equal(serverRequestFrame.method, 'askUser')

    ws.send(JSON.stringify({ type: RPC_TAGS.clientResponse, rpcId: 'srv-1', payload: { answer: 'yes' } }))
    assert.deepEqual(await request.promise, { ok: true, value: { answer: 'yes' } })

    const unknownReply = host.receiveMessage('mux', { type: RPC_TAGS.clientResponse, rpcId: 'missing' })
    assert.equal(unknownReply.accepted, false)
    assert.equal(unknownReply.error.code, 'not-pending')

    ws.close()
    await new Promise((resolve) => ws.once('close', resolve))
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(host.subscriberCount('mux'), 0)
  } finally {
    await host.close()
    await closeServer(server)
  }
})

test('official host rejects unauthorized WebSocket upgrade', async () => {
  const secret = 'ws-secret'
  let host
  const server = http.createServer(async (req, res) => {
    const handled = await host.handleHttp(req, res)
    if (!handled && !res.headersSent) { res.writeHead(404); res.end() }
  })
  const port = await listen(server)
  const authority = `http://127.0.0.1:${port}`
  host = createOfficialHost({ cookie: { secret, authority, launchToken: 'x' }, requireCookie: true })
  server.on('upgrade', (req, socket, head) => host.handleUpgrade(req, socket, head))
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${OFFICIAL_DOWNLINKS.host}`)
    const result = await new Promise((resolve) => {
      ws.once('unexpected-response', (_req, res) => resolve({ kind: 'http', status: res.statusCode }))
      ws.once('error', (error) => resolve({ kind: 'error', message: error.message }))
    })
    assert.ok(result.kind === 'http' || result.kind === 'error')
    assert.equal(host.subscriberCount(), 0)
  } finally {
    await host.close()
    await closeServer(server)
  }
})
