import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { createActivationGate, sharedActivationGate } from '../../lib/mobile-v1/activation-gate.js'
import { normalizeConfig } from '../../lib/mobile-v1/config.js'
import { registerRoutes } from '../../lib/mobile-v1/routes.js'

const BASE = '/api/mobile/v1'

function fakeContext() {
  const routes = []
  return {
    routes,
    ctx: {
      webServer: {
        register(route) { routes.push(route); return () => {} },
        registerUpgrade() { return () => {} },
      },
      effect(factory) { return factory() },
      on() { return () => true },
      logger: { error() {}, warn() {}, info() {}, debug() {} },
    },
  }
}

function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    writeHead(status, headers = {}) {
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

function mockRequest({ method = 'GET', url = '/', headers = {}, withBody = false } = {}) {
  if (withBody) {
    const req = new EventEmitter()
    req.method = method
    req.url = url
    req.headers = { host: '127.0.0.1:3090', ...headers }
    req.socket = { remoteAddress: '127.0.0.1' }
    req.destroy = () => {}
    process.nextTick(() => req.emit('end'))
    return req
  }
  return {
    method,
    url,
    headers: { host: '127.0.0.1:3090', ...headers },
    socket: { remoteAddress: '127.0.0.1' },
    destroy() {},
  }
}

test('shared activation gate is a process singleton', () => {
  assert.equal(sharedActivationGate(), sharedActivationGate())
})

test('activating window rejects management/admin writes with retryable ACTIVATING 503 but allows approvals and chunks', async () => {
  const { ctx, routes } = fakeContext()
  const gate = createActivationGate()
  registerRoutes(ctx, normalizeConfig({ instanceId: 'actroute1' }), { activationGate: gate })
  const sessions = routes.find((route) => route.path === `${BASE}/sessions`)
  const plugins = routes.find((route) => route.path === `${BASE}/plugins`)
  const approvals = routes.find((route) => route.path === `${BASE}/approvals`)
  const claim = routes.find((route) => route.path === `${BASE}/pair/claim`)
  assert.ok(sessions && plugins && approvals && claim)

  const token = gate.begin()
  assert.equal(gate.state(), 'activating')

  for (const [route, request] of [
    [sessions, mockRequest({ method: 'POST', url: `${BASE}/sessions/s1/prompt` })],
    [sessions, mockRequest({ method: 'POST', url: `${BASE}/sessions/s1/rename` })],
    [sessions, mockRequest({ method: 'POST', url: `${BASE}/sessions` })],
    [plugins, mockRequest({ method: 'POST', url: `${BASE}/plugins/p1/enabled` })],
    [claim, mockRequest({ method: 'POST', url: `${BASE}/pair/claim` })],
  ]) {
    const res = mockResponse()
    await route.handler(request, res)
    assert.equal(res.statusCode, 503)
    const body = JSON.parse(res.body())
    assert.equal(body.error.code, 'ACTIVATING')
    assert.equal(body.error.retryable, true)
    assert.equal(body.error.details.reuseRequestId, true)
  }

  const approval = mockResponse()
  await approvals.handler(mockRequest({
    method: 'POST',
    url: `${BASE}/approvals/apr1`,
    withBody: true,
  }), approval)
  assert.equal(approval.statusCode, 401, 'approval write must pass the activation gate')
  assert.equal(JSON.parse(approval.body()).error.code, 'unpaired')

  const chunk = mockResponse()
  await sessions.handler(mockRequest({
    method: 'POST',
    url: `${BASE}/sessions/s1/upload`,
    withBody: true,
  }), chunk)
  assert.equal(chunk.statusCode, 503, 'chunk transfer must pass the activation gate')
  assert.equal(JSON.parse(chunk.body()).error.code, 'host-error', 'chunk reaches the session handler instead of ACTIVATING')

  assert.equal(gate.commit(token), true)
  assert.equal(gate.state(), 'active')
  const after = mockResponse()
  await plugins.handler(mockRequest({ method: 'POST', url: `${BASE}/plugins/p1/enabled`, withBody: true }), after)
  assert.equal(after.statusCode, 401, 'management writes resume after activation commits')
})
