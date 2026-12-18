import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../src/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-test-'))

const { apply, normalizeConfig } = await import('../src/index.js')
const { issuePairing } = await import('../src/pairing.js')
const { registerRoutes } = await import('../src/routes.js')

const BASE = '/api/mobile/v1'
const INSTANCE = 'test1'

/** Fake Cordis context that records effects and route registrations. */
function fakeContext() {
  const routes = []
  const upgrades = []
  const disposers = []
  return {
    routes,
    upgrades,
    ctx: {
      effect(factory) {
        const dispose = factory()
        disposers.push(dispose)
        return dispose
      },
      on() {
        return () => true
      },
      webServer: {
        port: 3090,
        register(route) {
          routes.push(route)
          return () => {}
        },
        registerUpgrade(route) {
          upgrades.push(route)
          return () => {
            const index = upgrades.indexOf(route)
            if (index >= 0) upgrades.splice(index, 1)
          }
        },
      },
    },
  }
}

/** Minimal ServerResponse double. */
function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    writeHead(status, headers) {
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

/** IncomingMessage double that emits its body once read. */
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

/** Invoke one registered route and read its JSON response. */
async function call(route, requestOptions) {
  const res = mockResponse()
  await route.handler(mockRequest(requestOptions), res)
  return { status: res.statusCode, body: JSON.parse(res.body()), headers: res.headers }
}

/** Register the plugin once for the whole file. */
const { ctx, routes, upgrades } = fakeContext()
apply(ctx, { instanceId: INSTANCE, instanceName: 'WSL Dev' })
const route = (suffix) => routes.find((item) => item.path === `${BASE}${suffix}`)

/** Build one sealed pairing claim for a known ticket. */
function sealedClaim({ pairKey, deviceKey, keyId, name = 'Pixel' }) {
  const plain = JSON.stringify({ deviceKey, keyId, device: { name, platform: 'android' } })
  return e2ee.seal(pairKey, Buffer.from(plain, 'utf8'), e2ee.pairAad(INSTANCE)).toString('base64')
}

/** Open a paired response envelope. */
function openResponse(keys, method, path, ts, nonce, wire) {
  const envelope = JSON.parse(wire)
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  return JSON.parse(e2ee.open(keys.down, sealed, e2ee.downAad(method, path, ts, nonce)).toString('utf8'))
}

/** Build a signed v1 request for an authenticated route. */
function signedRequest({ deviceKey, keyId, token, method, path, body }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  let wire = Buffer.alloc(0)
  if (body !== undefined) {
    const sealedBody = e2ee.seal(keys.up, Buffer.from(JSON.stringify(body), 'utf8'), e2ee.upAad(method, path))
    wire = Buffer.from(JSON.stringify({ v: 2, c: sealedBody.toString('base64') }), 'utf8')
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
        'x-dsh-key-id': keyId,
        'x-dsh-ts': String(ts),
        'x-dsh-nonce': nonce,
        'x-dsh-sig': e2ee.sign(keys.sig, canonical),
        'x-dsh-device-credential': token,
      },
      body: wire,
    },
  }
}

test('registers the public and device routes', () => {
  assert.deepEqual(routes.map((item) => `${item.kind}:${item.path}`).sort(), [
    `exact:${BASE}/agent-presets`,
    `exact:${BASE}/capabilities`,
    `exact:${BASE}/connection`,
    `exact:${BASE}/connection/rehandshake`,
    `exact:${BASE}/health`,
    `exact:${BASE}/pair/claim`,
    `prefix:/api/mobile-gateway/panel`,
    `prefix:${BASE}/approvals`,
    `prefix:${BASE}/devices`,
    `prefix:${BASE}/plugins`,
    `prefix:${BASE}/questions`,
    `prefix:${BASE}/sessions`,
    `prefix:${BASE}/workspaces`,
  ])
  assert.ok(routes.every((item) => item.auth === 'anonymous'))
})

test('health reports the service identity', async () => {
  const { status, body } = await call(route('/health'))
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.service, 'dsh-mobile')
})

test('connection probe authenticates the device and reports scope', async () => {
  const { DeviceStore } = await import('../src/store.js')
  const deviceKey = randomBytes(32).toString('base64url')
  const keyId = randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('base64url')
  const store = new DeviceStore()
  const created = store.create({ name: 'Probe', keyId, deviceKey, credential: token, scope: 'viewer' })
  try {
    const probeReq = signedRequest({
      deviceKey, keyId, token, method: 'GET', path: `${BASE}/connection`,
    })
    const probe = await call(route('/connection'), probeReq.request)
    assert.equal(probe.status, 200)
    const body = openResponse(
      probeReq.keys, 'GET', `${BASE}/connection`, probeReq.ts, probeReq.nonce, JSON.stringify(probe.body),
    )
    assert.equal(body.ok, true)
    assert.equal(body.scope, 'viewer')
    assert.equal(typeof body.serverTime, 'number')

    const missing = await call(route('/connection'), { method: 'GET', url: `${BASE}/connection` })
    assert.equal(missing.status, 401)
    assert.equal(missing.body.error.code, 'unpaired')
  } finally {
    store.remove(created.deviceId)
  }
})

test('rehandshake authenticates a viewer and refreshes server time', async () => {
  const { DeviceStore } = await import('../src/store.js')
  const deviceKey = randomBytes(32).toString('base64url')
  const keyId = randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('base64url')
  const store = new DeviceStore()
  const created = store.create({ name: 'Handshake', keyId, deviceKey, credential: token, scope: 'viewer' })
  try {
    const request = signedRequest({
      deviceKey, keyId, token, method: 'POST', path: `${BASE}/connection/rehandshake`,
    })
    const response = await call(route('/connection/rehandshake'), request.request)
    assert.equal(response.status, 200)
    const body = openResponse(
      request.keys, 'POST', `${BASE}/connection/rehandshake`, request.ts, request.nonce, JSON.stringify(response.body),
    )
    assert.equal(body.ok, true)
    assert.equal(body.scope, 'viewer')
    assert.equal(typeof body.serverTime, 'number')
    assert.equal(typeof body.contract, 'string')

    const get = signedRequest({
      deviceKey, keyId, token, method: 'GET', path: `${BASE}/connection/rehandshake`,
    })
    const wrong = await call(route('/connection/rehandshake'), get.request)
    assert.equal(wrong.status, 405)
  } finally {
    store.remove(created.deviceId)
  }
})

test('idempotency cache replays once and rejects body mismatch', async () => {
  const { idempotent, clearIdempotencyCache } = await import('../src/idempotency.js')
  clearIdempotencyCache()
  let calls = 0
  const context = {
    req: { headers: { 'idempotency-key': 'idem-test-1' } },
    deviceId: 'dev_1',
    method: 'POST',
    path: `${BASE}/sessions`,
    body: { workspaceId: 'w1' },
  }
  const first = await idempotent(context, async () => ({ ok: true, value: ++calls }))
  const second = await idempotent(context, async () => ({ ok: true, value: ++calls }))
  assert.deepEqual(first, second)
  assert.equal(calls, 1)
  await assert.rejects(
    () => idempotent({ ...context, body: { workspaceId: 'w2' } }, async () => ({ ok: true })),
    (error) => error.status === 409,
  )
  // A different device or path is a different scope.
  await idempotent({ ...context, deviceId: 'dev_2' }, async () => ({ ok: true, value: ++calls }))
  assert.equal(calls, 2)
})

test('capabilities match the frozen contract shape', async () => {
  const { status, body } = await call(route('/capabilities'))
  assert.equal(status, 200)
  assert.equal(body.proto, 1)
  assert.deepEqual(body.features, ['sessions', 'stream', 'prompt', 'cancel', 'approvals', 'questions', 'tools', 'create', 'rename', 'search', 'models', 'workspaces', 'files', 'attachments', 'stats', 'git', 'terminal', 'plugins', 'pluginContent', 'sessionLifecycle', 'agentPresets', 'pluginGroups', 'connectionSummary', 'sessionRepair', 'rehandshake', 'p2p'])
  assert.deepEqual(body.host, { instanceId: INSTANCE, name: 'WSL Dev' })
  assert.deepEqual(body.limits, { messagePage: 50, attachmentBytes: 26_214_400, eventBatch: 200 })
  assert.deepEqual(body.lines, [])
})

test('capabilities expose host lines as read-only data', async () => {
  const { ctx, routes } = fakeContext()
  registerRoutes(ctx, normalizeConfig({ instanceId: 'lines1' }), {
    hostLines: () => [{
      url: 'https://blue-fox.trycloudflare.com',
      name: 'Cloudflare',
      transport: 'http',
      source: 'host',
    }],
  })
  const capabilities = routes.find((item) => item.path.endsWith('/capabilities'))
  assert.ok(capabilities)
  const { status, body } = await call(capabilities)
  assert.equal(status, 200)
  assert.deepEqual(body.lines, [{
    url: 'https://blue-fox.trycloudflare.com',
    name: 'Cloudflare',
    transport: 'http',
    source: 'host',
  }])
})

test('rejects methods other than GET and HEAD', async () => {
  const { status, body, headers } = await call(route('/health'), { method: 'POST' })
  assert.equal(status, 405)
  assert.equal(headers.Allow, 'GET, HEAD')
  assert.equal(body.error.code, 'invalid-argument')
})

test('fails loud on malformed config', () => {
  assert.throws(() => normalizeConfig({ basePath: 'api/mobile' }), /basePath/)
  assert.throws(() => normalizeConfig({ limits: { messagePage: 0 } }), /limits\.messagePage/)
  assert.throws(() => normalizeConfig({ instanceId: 'has space' }), /instanceId/)
  assert.throws(() => normalizeConfig({ cloudflare: { mode: 'dns' } }), /cloudflare\.mode/)
  assert.throws(() => normalizeConfig({ cloudflare: { enabled: true, mode: 'named' } }), /cloudflare\.token/)
  assert.throws(
    () => normalizeConfig({ cloudflare: { enabled: true, mode: 'named', token: 't' } }),
    /cloudflare\.hostname/,
  )
})

test('persists generated instanceId across restarts and honors explicit config', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-mobile-instance-test-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const off = { discovery: { enabled: false }, rtc: { enabled: false } }
    const first = fakeContext()
    apply(first.ctx, off)
    const capA = first.routes.find((item) => item.path === `${BASE}/capabilities`)
    const { body: bodyA } = await call(capA)
    const generated = bodyA.host.instanceId
    assert.match(generated, /^[0-9a-f]{8}$/)
    const path = join(home, 'storages', 'dsh-mobile-gateway', 'instance.json')
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).instanceId, generated)

    const second = fakeContext()
    apply(second.ctx, off)
    const capB = second.routes.find((item) => item.path === `${BASE}/capabilities`)
    const { body: bodyB } = await call(capB)
    assert.equal(bodyB.host.instanceId, generated)
    assert.notEqual(bodyA.host.instanceId, '')

    const explicit = fakeContext()
    apply(explicit.ctx, { ...off, instanceId: 'explicit1' })
    const capC = explicit.routes.find((item) => item.path === `${BASE}/capabilities`)
    const { body: bodyC } = await call(capC)
    assert.equal(bodyC.host.instanceId, 'explicit1')
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).instanceId, generated)
  } finally {
    process.env.DSH_HOME = previous
  }
})

test('cross-end vectors still match the Android implementation', () => {
  const vector = JSON.parse(readFileSync(new URL('./vectors/e2ee-vectors.json', import.meta.url), 'utf8'))
  const input = vector.inputs
  const expect = vector.expect
  const ticket = Buffer.from(input.ticket, 'hex')
  const deviceKey = Buffer.from(input.deviceKey, 'hex')
  const pairNonce = Buffer.from(input.pairNonce, 'hex')
  const bodyNonce = Buffer.from(input.bodyNonce, 'hex')
  const downNonce = Buffer.from(input.downNonce, 'hex')
  const paramsNonce = Buffer.from(input.paramsNonce, 'hex')
  const nonce = e2ee.b64url(bodyNonce)

  const pairKey = e2ee.derivePairKey(ticket, input.instanceId)
  assert.equal(pairKey.toString('hex'), expect.pairKey)
  const keys = e2ee.deriveSessionKeys(deviceKey)
  assert.equal(keys.up.toString('hex'), expect.keyUp)
  assert.equal(keys.down.toString('hex'), expect.keyDown)
  assert.equal(keys.sig.toString('hex'), expect.keySig)

  assert.equal(
    e2ee.sealWithNonce(pairKey, pairNonce, Buffer.from(input.pairPlain), e2ee.pairAad(input.instanceId)).toString('hex'),
    expect.pairSealed,
  )
  assert.equal(
    e2ee.sealWithNonce(keys.up, bodyNonce, Buffer.from(input.bodyPlain), e2ee.upAad(input.requestMethod, input.requestPath)).toString('hex'),
    expect.upSealed,
  )
  assert.equal(
    e2ee.sealWithNonce(keys.down, downNonce, Buffer.from(input.responsePlain), e2ee.downAad(input.requestMethod, input.requestPath, input.requestTs, nonce)).toString('hex'),
    expect.downSealed,
  )
  assert.equal(
    e2ee.sealWithNonce(keys.up, paramsNonce, Buffer.from(input.paramsPlain), e2ee.paramsAad(input.requestTs, nonce)).toString('hex'),
    expect.paramsSealed,
  )

  const canonical = e2ee.canonicalString({
    method: input.requestMethod,
    path: input.requestPath,
    query: input.requestQuery,
    ts: input.requestTs,
    nonce,
    bodyBytes: Buffer.from(JSON.stringify({ v: 2, c: Buffer.from(expect.upSealed, 'hex').toString('base64') }), 'utf8'),
  })
  assert.equal(canonical, expect.canonical)
  assert.equal(e2ee.sign(keys.sig, canonical), expect.signature)
})

test('pairs a device, lists it, and revokes it', async () => {
  const deviceKey = randomBytes(32).toString('base64url')
  const keyId = randomBytes(8).toString('hex')
  const issued = issuePairing({ instanceId: INSTANCE, urls: ['http://127.0.0.1:3090'] })
  assert.match(issued.uri, /^dshpair:\/\/v1\?data=/)
  const pairKey = e2ee.derivePairKey(Buffer.from(issued.ticket, 'base64url'), INSTANCE)
  const claimBody = Buffer.from(JSON.stringify({ sealed: sealedClaim({ pairKey, deviceKey, keyId }) }))

  const claim = await call(route('/pair/claim'), {
    method: 'POST',
    url: `${BASE}/pair/claim`,
    headers: { 'content-length': String(claimBody.length) },
    body: claimBody,
  })
  assert.equal(claim.status, 200)
  assert.equal(claim.body.ok, true)
  assert.equal(claim.body.proto, 1)

  const payload = JSON.parse(e2ee.open(
    pairKey,
    Buffer.from(claim.body.sealed, 'base64'),
    e2ee.pairAad(INSTANCE),
  ).toString('utf8'))
  assert.equal(typeof payload.token, 'string')
  assert.equal(payload.proto, 1)

  const auditPath = join(process.env.DSH_HOME, 'storages', 'dsh-mobile-gateway', 'audit.jsonl')
  const auditRows = () => readFileSync(auditPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const claimAudit = auditRows().findLast((row) => row.action === 'pair-claim')
  assert.ok(claimAudit)
  assert.equal(claimAudit.targetId, payload.deviceId)
  assert.equal(claimAudit.deviceId, '')
  assert.equal(claimAudit.result, 'ok')
  assert.equal('enabled' in claimAudit, false)
  assert.ok(!readFileSync(auditPath, 'utf8').includes(payload.token))

  // The ticket is single-use.
  const again = await call(route('/pair/claim'), {
    method: 'POST',
    url: `${BASE}/pair/claim`,
    headers: { 'content-length': '512' },
    body: Buffer.from(JSON.stringify({ sealed: 'AAAA' })),
  })
  assert.equal(again.status, 400)
  assert.equal(again.body.error.code, 'pairing-retired')

  const listReq = signedRequest({
    deviceKey, keyId, token: payload.token, method: 'GET', path: `${BASE}/devices`,
  })
  const list = await call(route('/devices'), { ...listReq.request, body: listReq.request.body })
  assert.equal(list.status, 200)
  const listBody = openResponse(listReq.keys, 'GET', `${BASE}/devices`, listReq.ts, listReq.nonce, JSON.stringify(list.body))
  assert.equal(listBody.items.length, 1)
  assert.equal(listBody.items[0].current, true)

  const patchName = signedRequest({
    deviceKey, keyId, token: payload.token, method: 'PATCH', path: `${BASE}/devices/${payload.deviceId}`, body: { name: 'Renamed' },
  })
  const renamed = await call(route('/devices'), patchName.request)
  assert.equal(renamed.status, 200)
  const renamedBody = openResponse(patchName.keys, 'PATCH', `${BASE}/devices/${payload.deviceId}`, patchName.ts, patchName.nonce, JSON.stringify(renamed.body))
  assert.equal(renamedBody.device.name, 'Renamed')
  const renameAudit = auditRows().findLast((row) => row.action === 'device-rename')
  assert.ok(renameAudit)
  assert.equal(renameAudit.deviceId, payload.deviceId)
  assert.equal(renameAudit.targetId, payload.deviceId)
  assert.ok(!readFileSync(auditPath, 'utf8').includes('Renamed'))

  const patchScope = signedRequest({
    deviceKey, keyId, token: payload.token, method: 'PATCH', path: `${BASE}/devices/${payload.deviceId}`, body: { scope: 'admin' },
  })
  const refused = await call(route('/devices'), patchScope.request)
  assert.equal(refused.status, 403)
  assert.equal(refused.body.error.code, 'scope-denied')

  const delReq = signedRequest({
    deviceKey, keyId, token: payload.token, method: 'DELETE', path: `${BASE}/devices/${payload.deviceId}`,
  })
  const del = await call(route('/devices'), delReq.request)
  assert.equal(del.status, 200)
  const delBody = openResponse(delReq.keys, 'DELETE', `${BASE}/devices/${payload.deviceId}`, delReq.ts, delReq.nonce, JSON.stringify(del.body))
  assert.equal(delBody.ok, true)
  const revokeAudit = auditRows().findLast((row) => row.action === 'device-revoke')
  assert.ok(revokeAudit)
  assert.equal(revokeAudit.deviceId, payload.deviceId)
  assert.equal(revokeAudit.targetId, payload.deviceId)

  const afterReq = signedRequest({
    deviceKey, keyId, token: payload.token, method: 'GET', path: `${BASE}/devices`,
  })
  const after = await call(route('/devices'), afterReq.request)
  assert.equal(after.status, 401)
  assert.equal(after.body.error.code, 'unpaired')
})

test('viewer devices cannot rename or revoke even themselves', async () => {
  const { DeviceStore } = await import('../src/store.js')
  const deviceKey = randomBytes(32).toString('base64url')
  const keyId = randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('base64url')
  const store = new DeviceStore()
  const created = store.create({ name: 'ReadOnly', keyId, deviceKey, credential: token, scope: 'viewer' })
  try {
    const rename = signedRequest({
      deviceKey, keyId, token, method: 'PATCH', path: `${BASE}/devices/${created.deviceId}`, body: { name: 'Nope' },
    })
    const renamed = await call(route('/devices'), rename.request)
    assert.equal(renamed.status, 403)
    assert.equal(renamed.body.error.code, 'scope-denied')

    const del = signedRequest({
      deviceKey, keyId, token, method: 'DELETE', path: `${BASE}/devices/${created.deviceId}`,
    })
    const removed = await call(route('/devices'), del.request)
    assert.equal(removed.status, 403)
    assert.equal(removed.body.error.code, 'scope-denied')
    assert.equal(store.list().some((item) => item.deviceId === created.deviceId), true)
  } finally {
    store.remove(created.deviceId)
  }
})

test('registers the RTC signaling upgrade route at /rtc/ws', () => {
  const upgrade = upgrades.find((item) => item.path === '/rtc/ws')
  assert.ok(upgrade, 'rtc upgrade route missing')
  assert.equal(upgrade.auth, 'anonymous')
  assert.equal(typeof upgrade.handler, 'function')
})

test('normalizes RTC defaults and rejects malformed config', () => {
  const config = normalizeConfig({})
  assert.equal(config.rtc.enabled, true)
  assert.deepEqual(config.rtc.iceServers, [])
  assert.equal(config.rtc.relayOnly, false)
  assert.equal(config.rtc.upstream, '')
  assert.throws(() => normalizeConfig({ rtc: { relayOnly: 'yes' } }), /rtc\.enabled and rtc\.relayOnly/)
  assert.throws(() => normalizeConfig({ rtc: { iceServers: 'turn:x' } }), /rtc\.iceServers/)
})

test('signaling upgrades require a live device credential', async () => {
  const { authorizeUpgrade } = await import('../src/rtc/register.js')
  const { DeviceStore } = await import('../src/store.js')
  const store = new DeviceStore()
  const token = `ws-token-${randomBytes(8).toString('hex')}`
  store.create({
    name: 'ws-test',
    keyId: randomBytes(8).toString('hex'),
    deviceKey: 'device-key',
    credential: token,
  })

  assert.equal(authorizeUpgrade({ headers: {} }, store).status, 401)
  assert.equal(
    authorizeUpgrade({ headers: { 'x-dsh-device-credential': 'not-a-device' } }, store).reason,
    'unknown-device',
  )
  assert.equal(authorizeUpgrade({ headers: { 'x-dsh-device-credential': token } }, store).ok, true)
  assert.equal(authorizeUpgrade({ headers: { authorization: `Bearer ${token}` } }, store).ok, true)
})
