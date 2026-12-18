import test from 'node:test'
import assert from 'node:assert/strict'

import { createFeatureEndpointGate, legacyV1RequiredFeatures } from '../../lib/mobile-v1/capability-gates.js'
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
    writeHead(status, headers = {}) {
      this.statusCode = status
      Object.assign(this.headers, headers)
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(Buffer.from(chunk))
    },
    body() {
      return Buffer.concat(chunks).toString('utf8')
    },
  }
}

function mockRequest({ method = 'GET', url = '/', headers = {} } = {}) {
  return {
    method,
    url,
    headers: { host: '127.0.0.1:3090', ...headers },
    socket: { remoteAddress: '127.0.0.1' },
    destroy() {},
  }
}

test('v1 endpoint policy maps route families to frozen feature names', () => {
  const required = (path, method = 'GET') => legacyV1RequiredFeatures({ basePath: BASE, path, method })
  assert.deepEqual(required(`${BASE}/health`), [])
  assert.deepEqual(required(`${BASE}/capabilities`), [])
  assert.deepEqual(required(`${BASE}/devices/dev_0123456789abcdef`), [])
  assert.deepEqual(required(`${BASE}/sessions`), ['sessions'])
  assert.deepEqual(required(`${BASE}/sessions`, 'POST'), ['create'])
  assert.deepEqual(required(`${BASE}/sessions/search`), ['search'])
  assert.deepEqual(required(`${BASE}/sessions/s1`), ['sessions'])
  assert.deepEqual(required(`${BASE}/sessions/s1/messages`), ['sessions'])
  assert.deepEqual(required(`${BASE}/sessions/s1/stream`), ['stream'])
  assert.deepEqual(required(`${BASE}/sessions/s1/prompt`), ['prompt'])
  assert.deepEqual(required(`${BASE}/sessions/s1/stop`), ['cancel'])
  assert.deepEqual(required(`${BASE}/sessions/s1/rename`), ['rename'])
  assert.deepEqual(required(`${BASE}/sessions/s1/pin`), ['sessionLifecycle'])
  assert.deepEqual(required(`${BASE}/sessions/s1/archive`), ['sessionLifecycle'])
  assert.deepEqual(required(`${BASE}/sessions/s1/models`), ['models'])
  assert.deepEqual(required(`${BASE}/sessions/s1/upload`), ['attachments'])
  assert.deepEqual(required(`${BASE}/sessions/s1/attach-workspace`), ['attachments'])
  assert.deepEqual(required(`${BASE}/sessions/s1/attachment`), ['attachments'])
  assert.deepEqual(required(`${BASE}/sessions/s1/stats`), ['stats'])
  assert.deepEqual(required(`${BASE}/sessions/s1/terminals`), ['terminal'])
  assert.deepEqual(required(`${BASE}/sessions/s1/terminals/t1/input`), ['terminal'])
  assert.deepEqual(required(`${BASE}/sessions/s1/plugin-content`), ['pluginContent'])
  assert.deepEqual(required(`${BASE}/sessions/s1/plugin-content/jobs/j1/output`), ['pluginContent'])
  assert.deepEqual(required(`${BASE}/workspaces`), ['workspaces'])
  assert.deepEqual(required(`${BASE}/workspaces/w1/files`), ['files'])
  assert.deepEqual(required(`${BASE}/workspaces/w1/file`), ['files'])
  assert.deepEqual(required(`${BASE}/workspaces/w1/git/diff`), ['git'])
  assert.deepEqual(required(`${BASE}/plugins`), ['plugins'])
  assert.deepEqual(required(`${BASE}/plugins/p1/enabled`, 'POST'), ['plugins'])
  assert.deepEqual(required(`${BASE}/approvals/apr1`, 'POST'), ['approvals'])
  assert.deepEqual(required(`${BASE}/questions/q1`, 'POST'), ['questions'])
  assert.deepEqual(required(`${BASE}/connection`), ['connectionSummary'])
  assert.deepEqual(required(`${BASE}/connection/rehandshake`, 'POST'), ['rehandshake'])
  assert.deepEqual(required(`${BASE}/stream`), ['stream'])
  assert.deepEqual(required(`${BASE}/commands`), ['tools'])
  assert.deepEqual(required(`${BASE}/skills`), ['tools'])
  assert.deepEqual(required(`${BASE}/session/goal`, 'POST'), ['tools'])
  assert.deepEqual(required(`${BASE}/lsp/query`, 'POST'), ['tools'])
  assert.deepEqual(required(`${BASE}/cordis/inspect`), ['tools'])
  assert.deepEqual(required(`${BASE}/schedule/list`), ['tools'])
  assert.deepEqual(required(`${BASE}/feedback/messages`), ['tools'])
  assert.deepEqual(required(`${BASE}/permission-presets`), ['tools'])
  assert.deepEqual(required(`${BASE}/file-references`), ['prompt'])
  assert.deepEqual(required(`${BASE}/session-references`), ['prompt'])
  assert.deepEqual(required(`${BASE}/privileged/presets/read`), ['agentPresets'])
  assert.deepEqual(required(`${BASE}/privileged/presets/copy`, 'POST'), ['agentPresets'])
  assert.deepEqual(required(`${BASE}/privileged/presets/open-document`, 'POST'), ['agentPresets'])
  assert.deepEqual(required(`${BASE}/privileged/presets/remove`, 'POST'), ['agentPresets'])
  assert.deepEqual(required(`${BASE}/privileged/providers`), ['models'])
  assert.deepEqual(required(`${BASE}/privileged/providers/configurable`), ['models'])
  assert.deepEqual(required(`${BASE}/privileged/models/discover`), ['models'])
  assert.deepEqual(required('/api/other/sessions'), [])
})

test('feature endpoint gate rejects missing capabilities with 409 capability-disabled', () => {
  const gate = createFeatureEndpointGate(['sessions', 'stream'], { basePath: BASE })
  assert.deepEqual(gate.check({ path: `${BASE}/sessions`, method: 'GET' }), {
    ok: true,
    required: ['sessions'],
  })
  assert.deepEqual(gate.check({ path: `${BASE}/sessions/s1/stream`, method: 'GET' }), {
    ok: true,
    required: ['stream'],
  })
  const denied = gate.check({ path: `${BASE}/sessions/s1/prompt`, method: 'POST' })
  assert.equal(denied.ok, false)
  assert.equal(denied.status, 409)
  assert.equal(denied.code, 'capability-disabled')
  assert.equal(denied.retryable, false)
  assert.deepEqual(denied.missing, ['prompt'])
  assert.equal(gate.check({ path: `${BASE}/capabilities`, method: 'GET' }).ok, true)
})

test('registered v1 routes reject disabled feature endpoints before auth or handler mutation', async () => {
  const { ctx, routes } = fakeContext()
  registerRoutes(ctx, normalizeConfig({ instanceId: 'feature1', features: ['sessions', 'plugins'] }))
  const sessions = routes.find((route) => route.path === `${BASE}/sessions`)
  const workspaces = routes.find((route) => route.path === `${BASE}/workspaces`)
  const capabilities = routes.find((route) => route.path === `${BASE}/capabilities`)
  const approvals = routes.find((route) => route.path === `${BASE}/approvals`)
  const plugins = routes.find((route) => route.path === `${BASE}/plugins`)
  assert.ok(sessions && workspaces && capabilities && approvals && plugins)

  const prompt = mockResponse()
  await sessions.handler(mockRequest({
    method: 'POST',
    url: `${BASE}/sessions/s1/prompt`,
  }), prompt)
  assert.equal(prompt.statusCode, 409)
  assert.equal(JSON.parse(prompt.body()).error.code, 'capability-disabled')

  const create = mockResponse()
  await sessions.handler(mockRequest({ method: 'POST', url: `${BASE}/sessions` }), create)
  assert.equal(create.statusCode, 409)
  assert.equal(JSON.parse(create.body()).error.code, 'capability-disabled')

  const file = mockResponse()
  await workspaces.handler(mockRequest({ url: `${BASE}/workspaces/w1/file` }), file)
  assert.equal(file.statusCode, 409)
  assert.equal(JSON.parse(file.body()).error.code, 'capability-disabled')

  const approval = mockResponse()
  await approvals.handler(mockRequest({ method: 'POST', url: `${BASE}/approvals/apr1` }), approval)
  assert.equal(approval.statusCode, 409)
  assert.equal(JSON.parse(approval.body()).error.code, 'capability-disabled')

  const cap = mockResponse()
  await capabilities.handler(mockRequest({ url: `${BASE}/capabilities` }), cap)
  assert.equal(cap.statusCode, 200)
  assert.deepEqual(JSON.parse(cap.body()).features, ['sessions', 'plugins', 'p2p'])

  // Enabled feature endpoints are not blocked by the capability gate; they
  // reach their normal authentication path (401 unpaired).
  const enabled = mockResponse()
  await plugins.handler(mockRequest({ url: `${BASE}/plugins` }), enabled)
  assert.equal(enabled.statusCode, 401)
  assert.equal(JSON.parse(enabled.body()).error.code, 'unpaired')
})

test('connection endpoints require connectionSummary and rehandshake features', async () => {
  const { ctx, routes } = fakeContext()
  registerRoutes(ctx, normalizeConfig({ instanceId: 'feature2', features: ['sessions'], rtc: { enabled: false } }))
  const connection = routes.find((route) => route.path === `${BASE}/connection`)
  const rehandshake = routes.find((route) => route.path === `${BASE}/connection/rehandshake`)
  assert.ok(connection && rehandshake)

  const probe = mockResponse()
  await connection.handler(mockRequest({ url: `${BASE}/connection` }), probe)
  assert.equal(probe.statusCode, 409)
  const probeBody = JSON.parse(probe.body())
  assert.equal(probeBody.error.code, 'capability-disabled')
  assert.deepEqual(probeBody.error.details.missing, ['connectionSummary'])

  const rehandshakeRes = mockResponse()
  await rehandshake.handler(mockRequest({ method: 'POST', url: `${BASE}/connection/rehandshake` }), rehandshakeRes)
  assert.equal(rehandshakeRes.statusCode, 409)
  const rehandshakeBody = JSON.parse(rehandshakeRes.body())
  assert.equal(rehandshakeBody.error.code, 'capability-disabled')
  assert.deepEqual(rehandshakeBody.error.details.missing, ['rehandshake'])
})
