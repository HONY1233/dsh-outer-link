import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-runtime-'))
const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')
const {
  normalizeCordisDirectory,
  normalizeGoalProjection,
  normalizeLspResult,
  normalizeSkill,
  normalizeSkills,
  parseCordisQuery,
  parseGoalAction,
  parseLspQuery,
} = await import('../../lib/mobile-v1/runtime-panels.js')
const { abandonedWorkflowRunIds, deriveWorkflowRuns, phaseKeyOf } = await import(
  '../../lib/mobile-v1/workflow-runs.js'
)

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
  const rawBodyText = body === undefined ? '' : JSON.stringify(body)
  const bodyBytes = body === undefined
    ? Buffer.alloc(0)
    : Buffer.from(JSON.stringify({ v: 2, c: e2ee.seal(keys.up, Buffer.from(rawBodyText, 'utf8'), e2ee.upAad(method, path)).toString('base64') }), 'utf8')
  const canonical = e2ee.canonicalString({ method, path, query, ts, nonce, bodyBytes })
  return {
    keys,
    ts,
    nonce,
    method,
    path: path + query,
    pathname: path,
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
      body: bodyBytes,
    },
  }
}

function openResponse(sig, response) {
  const envelope = JSON.parse(response.body())
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  const aadPath = sig.pathname ?? sig.path
  return JSON.parse(e2ee.open(sig.keys.down, sealed, e2ee.downAad(sig.method, aadPath, sig.ts, sig.nonce)).toString('utf8'))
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

async function callSigned(routes, path, { scope = 'admin', method = 'POST', query = '', body } = {}) {
  const route = routes.find((item) => item.path === `${BASE}${path}`)
  assert.ok(route, `missing route ${path}`)
  const sig = signed(pairedDevice(scope), { method, path: `${BASE}${path}`, query, body })
  const res = mockResponse()
  await route.handler(mockRequest({
    method,
    url: sig.request.url,
    headers: sig.request.headers,
    body: sig.bodyBytes,
  }), res)
  if (res.statusCode >= 400) return { status: res.statusCode, error: JSON.parse(res.body()) }
  return { status: res.statusCode, body: openResponse(sig, res) }
}

const GOAL = {
  goal: {
    id: 'goal-1',
    revision: 3,
    objective: 'Ship the runtime panel',
    phase: 'paused',
    maxGoalRounds: 8,
  },
  roundsStarted: 2,
  createdAt: 1000,
  updatedAt: 2000,
}

test('runtime normalizers keep bounded skills and validated goals', () => {
  assert.deepEqual(normalizeSkill({ name: 'release-notes', description: 'Write release notes', modelInvocable: true }), {
    name: 'release-notes',
    description: 'Write release notes',
    modelInvocable: true,
  })
  assert.equal(normalizeSkill({ name: '  ' }), null)
  const long = normalizeSkill({ name: 'x', description: 'y'.repeat(500) })
  assert.equal(long.description.length, 401)
  assert.equal(long.description.endsWith('…'), true)
  assert.deepEqual(
    normalizeSkills({ skills: [
      { name: 'a', description: 'one' },
      { name: 'a', description: 'duplicate' },
      { name: '' },
    ] }),
    [{ name: 'a', description: 'one', modelInvocable: false }],
  )
  const normalized = normalizeGoalProjection(GOAL)
  assert.equal(normalized.objective, 'Ship the runtime panel')
  assert.equal(normalized.phase, 'paused')
  assert.equal(normalizeGoalProjection({ goal: { ...GOAL.goal, revision: 0 } }), null)
  assert.equal(normalizeGoalProjection(null), null)

  const edit = parseGoalAction({
    sessionId: 's1',
    action: 'edit',
    ref: { id: 'goal-1', revision: 3 },
    objective: '  Updated objective ',
    maxGoalRounds: 12,
  })
  assert.equal(edit.ok, true)
  assert.deepEqual(edit.request, {
    sessionId: 's1',
    action: 'edit',
    ref: { id: 'goal-1', revision: 3 },
    objective: 'Updated objective',
    maxGoalRounds: 12,
  })
  assert.equal(parseGoalAction({ sessionId: 's1', action: 'edit', ref: { id: 'g', revision: 1 } }).ok, false)
  assert.equal(parseGoalAction({ sessionId: 's1', action: 'pause', ref: { id: 'g', revision: 0 } }).ok, false)
  assert.equal(parseGoalAction({ sessionId: 's1', action: 'create', ref: { id: 'g', revision: 1 } }).ok, false)
})

test('workflow derivation keeps phase identity, status evidence and abandoned runs', () => {
  assert.notEqual(phaseKeyOf(undefined), phaseKeyOf(''))
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'tool-workflow/run-start', data: { runId: 'run-1', name: 'survey' } },
    { seq: 3, type: 'tool-workflow/agent-start', data: { runId: 'run-1', seq: 0, label: 'worker', phase: 'survey', childId: 'c1' } },
    { seq: 4, type: 'tool-workflow/agent-end', data: { runId: 'run-1', seq: 0, outcome: 'completed' } },
    { seq: 5, type: 'turn/end', data: { turn: 1, reason: { kind: 'interrupted' } } },
  ]
  assert.deepEqual(abandonedWorkflowRunIds(events), ['run-1'])
  const [run] = deriveWorkflowRuns(events, { abandonedRunIds: abandonedWorkflowRunIds(events) })
  assert.equal(run.id, 'workflow-run-1')
  assert.equal(run.status, 'interrupted')
  assert.equal(run.phases[0].phase, 'survey')
  assert.equal(run.phases[0].members[0].status, 'completed')
  const [settled] = deriveWorkflowRuns([
    { event: { seq: 1, type: 'tool-workflow/run-start', data: { runId: 'r2', name: 'build' } } },
    { event: { seq: 2, type: 'tool-workflow/agent-start', data: { runId: 'r2', seq: 0, label: 'builder' } } },
    { event: { seq: 3, type: 'tool-workflow/run-end', data: { runId: 'r2', stopReason: 'error' } } },
  ])
  assert.equal(settled.status, 'failed')
  assert.equal(settled.phases[0].phase, null)
})

test('skills route prefers apiProxy, normalizes rows and degrades without services', async () => {
  const calls = []
  const { ctx, routes } = context({
    apiProxy: {
      skills: {
        list: async (request) => {
          calls.push(request)
          return { result: { ok: true, value: { skills: [
            { name: 'release', description: 'Release helper', modelInvocable: true },
            { name: 'release', description: 'duplicate' },
            { name: '' },
          ] } } }
        },
      },
    },
  })
  apply(ctx, { instanceId: 'runtime1', discovery: { enabled: false }, rtc: { enabled: false } })
  const response = await callSigned(routes, '/skills', { method: 'GET', query: '?sessionId=s1', scope: 'viewer' })
  assert.equal(response.status, 200)
  assert.deepEqual(response.body.skills, [
    { name: 'release', description: 'Release helper', modelInvocable: true },
  ])
  assert.deepEqual(calls, [{ rpcId: 'mobile-v1', method: 'skill.list', payload: { sessionId: 's1' } }])
  const missing = await callSigned(routes, '/skills', { method: 'GET', scope: 'viewer' })
  assert.equal(missing.status, 400)

  const { ctx: emptyCtx, routes: emptyRoutes } = context({})
  apply(emptyCtx, { instanceId: 'runtime2', discovery: { enabled: false }, rtc: { enabled: false } })
  const unavailable = await callSigned(emptyRoutes, '/skills', { method: 'GET', query: '?sessionId=s1', scope: 'viewer' })
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.error.error.code, 'skills-unavailable')
})

test('skills route falls back to the Typert gateway namespace', async () => {
  const calls = []
  const { ctx, routes } = context({
    typertGateway: {
      invoke: async (request) => {
        calls.push(request)
        return { skills: [{ name: 'plan', description: 'Plan work', modelInvocable: false }] }
      },
    },
    connection: { browserPeer: 'peer-1' },
  })
  apply(ctx, { instanceId: 'runtime3', discovery: { enabled: false }, rtc: { enabled: false } })
  const response = await callSigned(routes, '/skills', { method: 'GET', query: '?sessionId=s2', scope: 'viewer' })
  assert.equal(response.status, 200)
  assert.deepEqual(calls[0].namespace, 'skills')
  assert.deepEqual(calls[0].method, 'list')
  assert.deepEqual(calls[0].args, { request: { sessionId: 's2' } })
  assert.equal(calls[0].peer, 'peer-1')
})

test('goal actions forward apiProxy CAS shapes, map stale refs and enforce admin', async () => {
  const calls = []
  let stale = false
  const { ctx, routes } = context({
    apiProxy: {
      goals: {
        edit: async (request) => {
          calls.push(request)
          if (stale) {
            return { result: { ok: false, error: { code: 'internal', message: 'stale', details: { goalCode: 'GOAL_STALE_REVISION' } } } }
          }
          return { result: { ok: true, value: { ref: { id: 'goal-1', revision: 4 } } } }
        },
        pause: async (request) => {
          calls.push(request)
          return { result: { ok: true, value: { ref: { id: 'goal-1', revision: 4 } } } }
        },
        clear: async (request) => {
          calls.push(request)
          return { result: { ok: true, value: { cleared: true } } }
        },
      },
    },
  })
  apply(ctx, { instanceId: 'runtime4', discovery: { enabled: false }, rtc: { enabled: false } })
  const edit = await callSigned(routes, '/session/goal', {
    body: { sessionId: 's1', action: 'edit', ref: { id: 'goal-1', revision: 3 }, objective: 'Next' },
  })
  assert.equal(edit.status, 200)
  assert.deepEqual(edit.body.ref, { id: 'goal-1', revision: 4 })
  assert.deepEqual(calls[0], {
    rpcId: 'mobile-v1',
    method: 'goals.edit',
    payload: { sessionId: 's1', ref: { id: 'goal-1', revision: 3 }, objective: 'Next' },
  })

  const pause = await callSigned(routes, '/session/goal', {
    body: { sessionId: 's1', action: 'pause', ref: { id: 'goal-1', revision: 4 } },
  })
  assert.equal(pause.status, 200)
  assert.equal(calls[1].method, 'goals.pause')

  const clear = await callSigned(routes, '/session/goal', {
    body: { sessionId: 's1', action: 'clear', ref: { id: 'goal-1', revision: 5 } },
  })
  assert.equal(clear.status, 200)
  assert.equal(clear.body.cleared, true)

  stale = true
  const conflict = await callSigned(routes, '/session/goal', {
    body: { sessionId: 's1', action: 'edit', ref: { id: 'goal-1', revision: 3 }, maxGoalRounds: 9 },
  })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.error.error.code, 'goal-stale-revision')

  const operator = await callSigned(routes, '/session/goal', {
    scope: 'operator',
    body: { sessionId: 's1', action: 'pause', ref: { id: 'goal-1', revision: 4 } },
  })
  assert.equal(operator.status, 403)
  assert.equal(operator.error.error.code, 'scope-denied')

  const invalid = await callSigned(routes, '/session/goal', {
    body: { sessionId: 's1', action: 'edit', ref: { id: 'goal-1', revision: 4 } },
  })
  assert.equal(invalid.status, 400)
})

test('goal actions use the confirmed Typert args when apiProxy is absent', async () => {
  const calls = []
  const { ctx, routes } = context({
    typertGateway: {
      invoke: async (request) => {
        calls.push(request)
        if (request.method === 'edit') {
          return { id: 'goal-1', revision: 2, objective: 'Next', phase: 'active', maxGoalRounds: 5 }
        }
        if (request.method === 'clear') return { id: 'goal-1', revision: 3 }
        return { id: 'goal-1', revision: 2, objective: 'Next', phase: 'active', maxGoalRounds: 5 }
      },
    },
  })
  apply(ctx, { instanceId: 'runtime5', discovery: { enabled: false }, rtc: { enabled: false } })
  const edit = await callSigned(routes, '/session/goal', {
    body: { sessionId: 's1', action: 'edit', ref: { id: 'goal-1', revision: 1 }, objective: 'Next', maxGoalRounds: 5 },
  })
  assert.equal(edit.status, 200)
  assert.deepEqual(calls[0].namespace, 'goals')
  assert.deepEqual(calls[0].method, 'edit')
  assert.deepEqual(calls[0].args, {
    agentId: 's1',
    ref: { id: 'goal-1', revision: 1 },
    request: { objective: 'Next', maxGoalRounds: 5 },
  })
  const clear = await callSigned(routes, '/session/goal', {
    body: { sessionId: 's1', action: 'clear', ref: { id: 'goal-1', revision: 2 } },
  })
  assert.equal(clear.status, 200)
  assert.deepEqual(clear.body.ref, { id: 'goal-1', revision: 3 })
  assert.deepEqual(calls[1].args, { agentId: 's1', ref: { id: 'goal-1', revision: 2 } })
  const missing = await callSigned(routes, '/session/goal', {
    body: { sessionId: '', action: 'pause', ref: { id: 'goal-1', revision: 1 } },
  })
  assert.equal(missing.status, 400)
})

test('LSP query validates zero-based coordinates and normalizes the closed result union', () => {
  assert.deepEqual(parseLspQuery({
    operation: 'goToDefinition',
    filePath: 'src/a.ts',
    workspaceRoot: '/work',
    position: { line: 0, character: 4 },
  }), {
    ok: true,
    request: {
      operation: 'goToDefinition',
      filePath: 'src/a.ts',
      position: { line: 0, character: 4 },
      workspaceRoot: '/work',
    },
  })
  assert.equal(parseLspQuery({ operation: 'symbols', filePath: 'a', workspaceRoot: '/w', position: { line: 0, character: 0 } }).ok, false)
  assert.equal(parseLspQuery({ operation: 'hover', filePath: '', workspaceRoot: '/w', position: { line: 0, character: 0 } }).ok, false)
  assert.equal(parseLspQuery({ operation: 'hover', filePath: 'a', workspaceRoot: '/w', position: { line: -1, character: 0 } }).ok, false)

  const locations = normalizeLspResult({
    kind: 'locations',
    resolvedWorkspaceUri: 'file:///work',
    locations: [
      {
        uri: 'file:///work/src/a.ts',
        range: { start: { line: 0, character: 1 }, end: { line: 0, character: 5 } },
      },
      {
        uri: 'file:///outside/b.ts',
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 1 } },
      },
      { uri: 'file:///work/bad.ts', range: { start: null } },
    ],
  }, 'goToDefinition')
  assert.equal(locations.kind, 'locations')
  assert.equal(locations.locations.length, 2)
  assert.equal(locations.locations[0].displayPath, 'src/a.ts')
  assert.equal(locations.locations[1].displayPath, '/outside/b.ts')

  const hover = normalizeLspResult({ kind: 'hover', hover: { contents: 'const x: number', range: { start: { line: 1, character: 0 }, end: { line: 1, character: 1 } } } }, 'hover')
  assert.equal(hover.hover.contents, 'const x: number')
  assert.equal(normalizeLspResult({ kind: 'hover', hover: null }, 'hover').hover, null)
  assert.throws(() => normalizeLspResult({ kind: 'other' }, 'hover'), (error) => error.code === 'lsp-malformed')
})

test('LSP query route calls ctx.lsp.query and maps errors', async () => {
  const calls = []
  const { ctx, routes } = context({
    lsp: {
      query: async (request, signal) => {
        calls.push({ request, hasSignal: signal !== undefined })
        return {
          kind: 'locations',
          resolvedWorkspaceUri: 'file:///work',
          locations: [{
            uri: 'file:///work/src/a.ts',
            range: { start: { line: 0, character: 1 }, end: { line: 0, character: 4 } },
          }],
        }
      },
    },
  })
  apply(ctx, { instanceId: 'lsp1', discovery: { enabled: false }, rtc: { enabled: false } })
  const response = await callSigned(routes, '/lsp/query', {
    scope: 'viewer',
    method: 'POST',
    body: {
      operation: 'findReferences',
      filePath: 'src/a.ts',
      workspaceRoot: '/work',
      position: { line: 0, character: 2 },
    },
  })
  assert.equal(response.status, 200)
  assert.equal(response.body.kind, 'locations')
  assert.equal(response.body.locations[0].displayPath, 'src/a.ts')
  assert.deepEqual(calls[0].request, {
    operation: 'findReferences',
    filePath: 'src/a.ts',
    workspaceRoot: '/work',
    position: { line: 0, character: 2 },
  })
  assert.equal(calls[0].hasSignal, true)

  const bad = await callSigned(routes, '/lsp/query', {
    scope: 'viewer',
    method: 'POST',
    body: { operation: 'hover', filePath: 'src/a.ts', workspaceRoot: '/work', position: { line: 0 } },
  })
  assert.equal(bad.status, 400)
  const getOnQuery = await callSigned(routes, '/lsp/query', { scope: 'viewer', method: 'GET' })
  assert.equal(getOnQuery.status, 405)

  const { ctx: missingCtx, routes: missingRoutes } = context({})
  apply(missingCtx, { instanceId: 'lsp2', discovery: { enabled: false }, rtc: { enabled: false } })
  const missing = await callSigned(missingRoutes, '/lsp/query', {
    scope: 'viewer',
    method: 'POST',
    body: { operation: 'hover', filePath: 'src/a.ts', workspaceRoot: '/work', position: { line: 0, character: 0 } },
  })
  assert.equal(missing.status, 503)
  assert.equal(missing.error.error.code, 'lsp-unavailable')

  const { ctx: unsupportedCtx, routes: unsupportedRoutes } = context({
    lsp: {
      query: async () => {
        const error = new Error('unsupported')
        error.code = 'LSP_UNAVAILABLE'
        throw error
      },
    },
  })
  apply(unsupportedCtx, { instanceId: 'lsp3', discovery: { enabled: false }, rtc: { enabled: false } })
  const unavailable = await callSigned(unsupportedRoutes, '/lsp/query', {
    scope: 'viewer',
    method: 'POST',
    body: { operation: 'hover', filePath: 'src/a.ts', workspaceRoot: '/work', position: { line: 0, character: 0 } },
  })
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.error.error.code, 'lsp-unavailable')
})


test('Cordis inspect directory and query inputs are normalized and bounded', () => {
  const providers = normalizeCordisDirectory([
    {
      platform: 'host',
      id: 'Runtime',
      description: 'Version',
      methods: [
        {
          name: 'getVersion',
          description: 'Current version',
          inputSchema: { type: 'object', properties: {} },
          outputSchema: { type: 'object' },
        },
        { name: 'getVersion', description: 'duplicate' },
        { name: '', description: 'nameless' },
      ],
    },
    { platform: 'client', id: 'Page', description: 'Page state', methods: [] },
    { platform: 'other', id: 'Bad', description: 'ignored', methods: [] },
    { platform: 'host', id: 'Runtime', description: 'duplicate provider', methods: [] },
  ])
  assert.equal(providers.length, 2)
  assert.equal(providers[0].platform, 'host')
  assert.equal(providers[0].methods.length, 1)
  assert.equal(providers[0].methods[0].name, 'getVersion')
  assert.deepEqual(providers[0].methods[0].inputSchema, { type: 'object', properties: {} })

  const parsed = parseCordisQuery({
    sessionId: 's1',
    platform: 'host',
    provider: 'Service',
    method: 'listService',
    input: { service: 'fs' },
  })
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.request, {
    sessionId: 's1',
    platform: 'host',
    provider: 'Service',
    method: 'listService',
    input: { service: 'fs' },
  })
  assert.equal(parseCordisQuery({ sessionId: 's1', platform: 'host', provider: 'Runtime', method: 'getVersion' }).request.input, undefined)
  assert.equal(parseCordisQuery({ sessionId: 's1', platform: 'web', provider: 'A', method: 'B' }).ok, false)
  assert.equal(parseCordisQuery({ sessionId: 's1', platform: 'host', provider: '', method: 'B' }).ok, false)
  assert.equal(parseCordisQuery({ sessionId: 's1', platform: 'host', provider: 'A', method: 'B', input: { big: 'x'.repeat(20_000) } }).ok, false)
})

test('Cordis inspect routes list providers, query with a live agent and map errors', async () => {
  const calls = []
  const agent = { id: 's1' }
  const directory = [{
    platform: 'host',
    id: 'Runtime',
    description: 'Running version',
    methods: [{
      name: 'getVersion',
      description: 'Return version',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object' },
    }],
  }]
  const { ctx, routes } = context({
    cordisInspect: {
      list: () => directory,
      query: async (platform, provider, method, input, receivedAgent, signal) => {
        calls.push({ platform, provider, method, input, agent: receivedAgent, hasSignal: signal !== undefined })
        return { version: '0.5.183' }
      },
    },
    agents: { get: (id) => (id === 's1' ? agent : undefined) },
  })
  apply(ctx, { instanceId: 'cordis1', discovery: { enabled: false }, rtc: { enabled: false } })

  const list = await callSigned(routes, '/cordis/inspect', { scope: 'viewer', method: 'GET' })
  assert.equal(list.status, 200)
  assert.equal(list.body.providers.length, 1)
  assert.equal(list.body.providers[0].id, 'Runtime')

  const query = await callSigned(routes, '/cordis/inspect', {
    scope: 'viewer',
    method: 'POST',
    body: { sessionId: 's1', platform: 'host', provider: 'Runtime', method: 'getVersion' },
  })
  assert.equal(query.status, 200)
  assert.deepEqual(query.body, {
    ok: true,
    platform: 'host',
    provider: 'Runtime',
    method: 'getVersion',
    data: { version: '0.5.183' },
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].input, undefined)
  assert.equal(calls[0].agent, agent)
  assert.equal(calls[0].hasSignal, true)

  const offline = await callSigned(routes, '/cordis/inspect', {
    scope: 'viewer',
    method: 'POST',
    body: { sessionId: 'missing', platform: 'client', provider: 'Page', method: 'list' },
  })
  assert.equal(offline.status, 409)
  assert.equal(offline.error.error.code, 'cordis-agent-not-live')

  const invalid = await callSigned(routes, '/cordis/inspect', {
    scope: 'viewer',
    method: 'POST',
    body: { sessionId: 's1', platform: 'host', provider: 'Runtime', method: 'getVersion', input: { big: 'x'.repeat(20_000) } },
  })
  assert.equal(invalid.status, 400)

  const wrongMethod = await callSigned(routes, '/cordis/inspect', { scope: 'viewer', method: 'DELETE' })
  assert.equal(wrongMethod.status, 405)

  const { ctx: emptyCtx, routes: emptyRoutes } = context({})
  apply(emptyCtx, { instanceId: 'cordis2', discovery: { enabled: false }, rtc: { enabled: false } })
  const unavailable = await callSigned(emptyRoutes, '/cordis/inspect', { scope: 'viewer', method: 'GET' })
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.error.error.code, 'cordis-unavailable')

  const { ctx: clientCtx, routes: clientRoutes } = context({
    cordisInspect: {
      list: () => directory,
      query: async () => {
        const error = new Error('no page')
        error.code = 'INSPECT_CLIENT_UNAVAILABLE'
        throw error
      },
    },
    agents: { get: () => agent },
  })
  apply(clientCtx, { instanceId: 'cordis3', discovery: { enabled: false }, rtc: { enabled: false } })
  const noClient = await callSigned(clientRoutes, '/cordis/inspect', {
    scope: 'viewer',
    method: 'POST',
    body: { sessionId: 's1', platform: 'client', provider: 'Page', method: 'list' },
  })
  assert.equal(noClient.status, 503)
  assert.equal(noClient.error.error.code, 'cordis-client-unavailable')
})
