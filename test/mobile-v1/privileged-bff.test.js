import assert from 'node:assert/strict'
import test from 'node:test'
import { createActivationGate } from '../../lib/mobile-v1/activation-gate.js'
import { PRIVILEGED_ENDPOINTS, createGatewayPrivilegedMethods, createPrivilegedBff } from '../../lib/mobile-v1/privileged-bff.js'

test('privileged BFF maps fixed endpoints and never revives llm.balance or command.execute', async () => {
  const calls = []
  const audits = []
  const service = createPrivilegedBff({
    audit: (record) => audits.push(record),
    methods: {
      'llm.listProviders': (payload) => { calls.push(['listProviders', payload]); return { providers: ['a'] } },
      'llm.balance': () => ({ forbidden: true }),
      'command.execute': () => ({ forbidden: true }),
      'host.openPath': (payload) => { calls.push(['openPath', payload]); return { opened: true } },
      'credentials.set': () => ({ saved: true }),
    },
    balanceSnapshot: () => ({ currency: 'USD', remaining: 4 }),
  })
  assert.ok(PRIVILEGED_ENDPOINTS.some((entry) => entry.official === 'llm.listProviders'))
  assert.ok(!PRIVILEGED_ENDPOINTS.some((entry) => entry.official === 'llm.balance'))
  assert.ok(!PRIVILEGED_ENDPOINTS.some((entry) => entry.official === 'command.execute'))

  const read = await service.call({ method: 'llm.listProviders', payload: { x: 1 }, actor: { scope: 'viewer' } })
  assert.deepEqual(read, { ok: true, value: { providers: ['a'] } })
  assert.deepEqual(audits.at(-1), { method: 'llm.listProviders', tier: 'readonly', operation: 'read' })

  const balance = service.balance()
  assert.deepEqual(balance, { ok: true, supported: true, snapshot: { currency: 'USD', remaining: 4 } })
  const noBalance = createPrivilegedBff({ audit: () => {} }).balance()
  assert.deepEqual(noBalance, { ok: true, supported: false, snapshot: null })

  const forbiddenBalance = await service.call({ method: 'llm.balance', actor: { scope: 'admin' } })
  assert.equal(forbiddenBalance.ok, false)
  assert.equal(forbiddenBalance.code, 'bad-request')
  const forbiddenCommand = await service.call({ method: 'command.execute', actor: { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'c1' } })
  assert.equal(forbiddenCommand.ok, false)
  assert.equal(forbiddenCommand.code, 'bad-request')
})

test('privileged writes require admin + six-step + confirmation + requestId + audit', async () => {
  const calls = []
  const audits = []
  const service = createPrivilegedBff({
    audit: (record) => audits.push(record),
    methods: {
      'host.openPath': (payload) => { calls.push(payload); return { opened: true } },
      'credentials.set': () => ({ saved: true }),
    },
  })
  assert.equal((await service.call({ method: 'host.openPath', actor: { scope: 'viewer', sixStepVerified: true, confirmed: true, requestId: 'r1' } })).code, 'SCOPE_DENIED')
  assert.equal((await service.call({ method: 'host.openPath', actor: { scope: 'admin', sixStepVerified: false, confirmed: true, requestId: 'r1' } })).code, 'UNAUTHORIZED')
  assert.equal((await service.call({ method: 'host.openPath', actor: { scope: 'admin', sixStepVerified: true, confirmed: false, requestId: 'r1' } })).code, 'confirmation-required')
  assert.equal((await service.call({ method: 'host.openPath', actor: { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: '' } })).code, 'requestId-required')
  assert.equal(calls.length, 0)

  const ok = await service.call({
    method: 'host.openPath',
    payload: { path: '/secret/path' },
    actor: { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r1' },
  })
  assert.deepEqual(ok, { ok: true, value: { opened: true } })
  assert.deepEqual(calls, [{ path: '/secret/path' }])
  assert.deepEqual(audits.at(-1), { method: 'host.openPath', tier: 'interactive', operation: 'write', requestId: 'r1' })

  const protectedCall = await service.call({
    method: 'credentials.set',
    actor: { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r2' },
  })
  assert.deepEqual(protectedCall, { ok: true, value: { saved: true } })
  assert.equal(audits.at(-1).tier, 'protected')
  assert.ok(!JSON.stringify(audits).includes('/secret/path'))
})

test('privileged handler write replay executes once by requestId and respects activation window', async () => {
  let calls = 0
  const gate = createActivationGate()
  let activating = false
  const service = createPrivilegedBff({
    audit: () => {},
    gate,
    phase: () => (activating ? 'activating' : 'connected'),
    methods: { 'agentPreset.copy': () => { calls += 1; return { copied: true } } },
  })
  const actor = { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'replay-1' }
  const first = await service.call({ method: 'agentPreset.copy', actor })
  assert.deepEqual(first, { ok: true, value: { copied: true }, replayed: false })
  const replay = await service.call({ method: 'agentPreset.copy', actor })
  assert.deepEqual(replay, { ok: true, value: { copied: true }, replayed: true })
  assert.equal(calls, 1)

  const token = gate.begin()
  const duringToken = { ...actor, requestId: 'during-1' }
  const during = await service.call({ method: 'agentPreset.copy', actor: duringToken })
  assert.equal(during.ok, false)
  assert.equal(during.status, 503)
  assert.equal(during.code, 'ACTIVATING')
  activating = true
  const phased = await service.call({ method: 'agentPreset.copy', actor: { ...actor, requestId: 'phase-1' } })
  assert.equal(phased.code, 'ACTIVATING')
  activating = false
  gate.commit(token)
  const retried = await service.call({ method: 'agentPreset.copy', actor: duringToken })
  assert.equal(retried.ok, true)
  assert.equal(calls, 2)

  const missing = await service.call({ method: 'host.openPath', actor })
  assert.equal(missing.ok, false)
  assert.equal(missing.status, 404)
})

test('privilegedStates marks absent host methods and locks tiers by scope', () => {
  const service = createPrivilegedBff({
    audit: () => {},
    methods: { 'llm.listProviders': () => [], 'host.openPath': () => ({}), 'credentials.set': () => ({}) },
  })
  const viewer = service.privilegedStates({ scope: 'viewer' })
  assert.equal(viewer.readonly['llm.listProviders'], 'available')
  assert.equal(viewer.readonly['llm.discoverModels'], 'absent')
  assert.equal(viewer.interactive['host.openPath'], 'locked')
  assert.equal(viewer.protected['credentials.*'], 'locked')
  assert.equal(viewer.protected['settings.*'], 'absent')
  const admin = service.privilegedStates({ scope: 'admin' })
  assert.equal(admin.interactive['host.openPath'], 'available')
  assert.equal(admin.protected['credentials.*'], 'available')
})

test('privileged routes authenticate devices, gate writes and seal responses', async () => {
  const { EventEmitter } = await import('node:events')
  const { randomBytes } = await import('node:crypto')
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-priv-routes-'))
  try {
    const e2ee = (await import('../../lib/mobile-v1/vendor/e2ee.cjs')).default
    const { normalizeConfig } = await import('../../lib/mobile-v1/config.js')
    const { registerPrivilegedRoutes } = await import('../../lib/mobile-v1/privileged-bff.js')
    const { DeviceStore } = await import('../../lib/mobile-v1/store.js')
    const config = normalizeConfig({ instanceId: 'privroute1' })
    const base = config.basePath
    const opCalls = []
    const audits = []
    const service = createPrivilegedBff({
      audit: (record) => audits.push(record),
      methods: {
        'llm.listProviders': () => ({ providers: ['p'] }),
        'agentPreset.read': (payload) => ({ echoed: payload }),
        'host.openPath': (payload) => { opCalls.push(payload); return { opened: true } },
        'settings.set': (payload) => ({ written: payload }),
      },
      balanceSnapshot: () => ({ remaining: 1 }),
    })
    const routes = []
    const ctx = {
      effect(factory) { return factory() },
      webServer: { register(route) { routes.push(route); return () => {} } },
    }
    registerPrivilegedRoutes(ctx, config, service, {
      verifySixStep: (req) => req.headers['x-test-six-step'] === 'yes',
    })
    const route = routes.find((item) => item.path === `${base}/privileged`)
    assert.ok(route)

    const makeDevice = (scope) => {
      const device = {
        deviceKey: randomBytes(32).toString('base64url'),
        keyId: randomBytes(8).toString('hex'),
        token: randomBytes(32).toString('base64url'),
      }
      new DeviceStore().create({ name: scope, keyId: device.keyId, deviceKey: device.deviceKey, credential: device.token, scope })
      return device
    }
    const viewer = makeDevice('viewer')
    const admin = makeDevice('admin')

    const mockResponse = () => {
      const chunks = []
      return {
        statusCode: 200,
        headers: {},
        headersSent: false,
        writeHead(status, headers = {}) { this.statusCode = status; this.headers = headers; this.headersSent = true },
        end(chunk) { if (chunk !== undefined) chunks.push(Buffer.from(chunk)) },
        body() { return Buffer.concat(chunks).toString('utf8') },
      }
    }
    const sign = (device, { method, path, query = '', body, headers = {} }) => {
      const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
      const ts = Date.now()
      const nonce = e2ee.b64url(randomBytes(16))
      const rawBodyText = body === undefined ? '' : JSON.stringify(body)
      const bodyBytes = body === undefined
        ? Buffer.alloc(0)
        : Buffer.from(JSON.stringify({ v: 2, c: e2ee.seal(keys.up, Buffer.from(rawBodyText, 'utf8'), e2ee.upAad(method, path)).toString('base64') }), 'utf8')
      const canonical = e2ee.canonicalString({ method, path, query, ts, nonce, bodyBytes })
      return {
        keys, ts, nonce, method, path: path + query, pathname: path, bodyBytes,
        headers: {
          ...headers,
          host: '127.0.0.1:3090',
          'content-length': String(bodyBytes.length),
          'x-dsh-key-id': device.keyId,
          'x-dsh-ts': String(ts),
          'x-dsh-nonce': nonce,
          'x-dsh-sig': e2ee.sign(keys.sig, canonical),
          'x-dsh-device-credential': device.token,
        },
      }
    }
    const invoke = async (routeHandler, signed) => {
      const req = new EventEmitter()
      req.method = signed.method
      req.url = signed.path
      req.headers = signed.headers
      req.socket = { remoteAddress: '127.0.0.1' }
      req.destroy = () => {}
      process.nextTick(() => {
        if (signed.bodyBytes.length > 0) req.emit('data', signed.bodyBytes)
        req.emit('end')
      })
      const res = mockResponse()
      await routeHandler(req, res)
      return res
    }
    const open = (signed, res) => {
      const envelope = JSON.parse(res.body())
      const sealed = Buffer.concat([Buffer.from(envelope.n, 'base64url'), Buffer.from(envelope.c, 'base64')])
      return JSON.parse(e2ee.open(signed.keys.down, sealed, e2ee.downAad(signed.method, signed.pathname ?? signed.path, signed.ts, signed.nonce)).toString('utf8'))
    }

    const read = sign(viewer, { method: 'GET', path: `${base}/privileged/providers` })
    const readRes = await invoke(route.handler, read)
    assert.equal(readRes.statusCode, 200)
    assert.deepEqual(open(read, readRes).value, { providers: ['p'] })

    const presetRead = sign(viewer, { method: 'GET', path: `${base}/privileged/presets/read`, query: '?agentPreset=review' })
    const presetRes = await invoke(route.handler, presetRead)
    assert.equal(presetRes.statusCode, 200)
    assert.deepEqual(open(presetRead, presetRes).value, { echoed: { agentPreset: 'review' } })

    const balanceRead = sign(viewer, { method: 'GET', path: `${base}/privileged/balance` })
    const balanceRes = await invoke(route.handler, balanceRead)
    assert.equal(balanceRes.statusCode, 200)
    assert.deepEqual(open(balanceRead, balanceRes), { ok: true, supported: true, snapshot: { remaining: 1 } })

    const viewerWrite = sign(viewer, { method: 'POST', path: `${base}/privileged/open-path`, body: { path: '/x', confirmed: true, requestId: 'r1' } })
    const viewerWriteRes = await invoke(route.handler, viewerWrite)
    assert.equal(viewerWriteRes.statusCode, 403)
    assert.equal(JSON.parse(viewerWriteRes.body()).error.code, 'SCOPE_DENIED')

    const adminNoSix = sign(admin, { method: 'POST', path: `${base}/privileged/open-path`, body: { path: '/x', confirmed: true, requestId: 'r1' } })
    const noSixRes = await invoke(route.handler, adminNoSix)
    assert.equal(noSixRes.statusCode, 401)

    const adminWrite = sign(admin, { method: 'POST', path: `${base}/privileged/open-path`, body: { path: '/x', confirmed: true, requestId: 'r1' }, headers: { 'x-test-six-step': 'yes' } })
    const adminWriteRes = await invoke(route.handler, adminWrite)
    assert.equal(adminWriteRes.statusCode, 200)
    assert.deepEqual(open(adminWrite, adminWriteRes).value, { opened: true })
    assert.deepEqual(opCalls, [{ path: '/x' }])
    assert.deepEqual(audits.at(-1), { method: 'host.openPath', tier: 'interactive', operation: 'write', requestId: 'r1' })

    const settingsWrite = sign(admin, {
      method: 'POST',
      path: `${base}/privileged/settings/write`,
      body: {
        ns: 'agent-preset-registry',
        ops: [{ op: 'set', path: ['selectedDefault'], value: 'review' }],
        confirmed: true,
        requestId: 'sw1',
      },
      headers: { 'x-test-six-step': 'yes' },
    })
    const settingsWriteRes = await invoke(route.handler, settingsWrite)
    assert.equal(settingsWriteRes.statusCode, 200)
    assert.deepEqual(open(settingsWrite, settingsWriteRes).value, {
      written: {
        ns: 'agent-preset-registry',
        ops: [{ op: 'set', path: ['selectedDefault'], value: 'review' }],
      },
    })
    assert.deepEqual(audits.at(-1), { method: 'settings.set', tier: 'protected', operation: 'write', requestId: 'sw1' })

    const unknown = sign(admin, { method: 'GET', path: `${base}/privileged/nope` })
    const unknownRes = await invoke(route.handler, unknown)
    assert.equal(unknownRes.statusCode, 404)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
})

test('gateway privileged methods reuse pinned Host wire shapes with peer and signal', async () => {
  const calls = []
  const peer = { id: 'browser-peer' }
  const ctx = {
    get(name) {
      if (name === 'typertGateway') {
        return {
          async invoke(request) {
            calls.push(request)
            return { echoed: request.method }
          },
        }
      }
      if (name === 'connection') return { browserPeer: peer }
      return null
    },
  }
  const methods = createGatewayPrivilegedMethods(ctx)
  assert.deepEqual(Object.keys(methods).sort(), ['agentPreset.read', 'llm.listProviders', 'settings.read', 'settings.set'])
  await methods['llm.listProviders']({ ignored: true })
  await methods['agentPreset.read']({ agentPreset: 'review' })
  await methods['settings.read']({})
  await methods['settings.set']({
    ns: 'agent-preset-registry',
    ops: [{ op: 'set', path: ['selectedDefault'], value: 'review' }],
    expectedRevision: 4,
  })
  assert.deepEqual(calls.map((call) => [call.namespace, call.method, call.args]), [
    ['llm', 'listProviders', {}],
    ['agentPresets', 'read', { agentPreset: 'review' }],
    ['settings', 'describe', {}],
    ['settings', 'mutate', {
      ns: 'agent-preset-registry',
      ops: [{ op: 'set', path: ['selectedDefault'], value: 'review' }],
      expectedRevision: 4,
    }],
  ])
  await assert.rejects(
    () => methods['settings.set']({ ns: 'x', ops: [{ op: 'set', path: ['a'] }] }),
    (error) => error.status === 400 && error.code === 'invalid-argument',
  )
  await assert.rejects(
    () => methods['settings.set']({ ns: '', ops: [{ op: 'set', path: ['a'], value: 1 }] }),
    (error) => error.status === 400,
  )
  assert.ok(calls.every((call) => call.peer === peer && call.signal instanceof AbortSignal))
  assert.deepEqual(createGatewayPrivilegedMethods({ get: () => null }), {})
})

test('v1 capabilities expose gateway-backed privileged diagnostics', async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-priv-diag-'))
  try {
    const { normalizeConfig } = await import('../../lib/mobile-v1/config.js')
    const { registerRoutes } = await import('../../lib/mobile-v1/routes.js')
    const routes = []
    const ctx = {
      get(name) {
        if (name === 'typertGateway') return { invoke: async () => [] }
        return null
      },
      effect(factory) { return factory() },
      webServer: { register(route) { routes.push(route); return () => {} } },
    }
    registerRoutes(ctx, normalizeConfig({ instanceId: 'privdiag1' }))
    const capabilities = routes.find((item) => item.path === '/api/mobile/v1/capabilities')
    assert.ok(capabilities)
    let body
    const res = {
      writeHead() {},
      end(text) { body = JSON.parse(text) },
    }
    await capabilities.handler({ method: 'GET', url: capabilities.path, headers: { host: '127.0.0.1:3090' }, socket: { remoteAddress: '127.0.0.1' } }, res)
    assert.equal(body.privilegedStates.readonly['llm.listProviders'], 'available')
    assert.equal(body.privilegedStates.readonly['agentPreset.read'], 'available')
    assert.equal(body.privilegedStates.readonly['settings.read'], 'available')
    assert.equal(body.privilegedStates.readonly['llm.discoverModels'], 'absent')
    assert.equal(body.privilegedStates.interactive['host.openPath'], 'absent')
    assert.equal(body.surfaceStates.privilegedSurfaces, 'available')
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
})
