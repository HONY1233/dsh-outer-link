import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-test-'))

const { apply, normalizeConfig } = await import('../../lib/mobile-v1/index.js')
const { issuePairing } = await import('../../lib/mobile-v1/pairing.js')
const { registerRoutes } = await import('../../lib/mobile-v1/routes.js')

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
  req.headers = { host: '127.0.0.1:3090', ...headers }
  req.socket = { remoteAddress: '127.0.0.1' }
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

/** Build a signed v2 request for an authenticated route. */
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
    `exact:${BASE}/capabilities`,
    `exact:${BASE}/commands`,
    `exact:${BASE}/connection`,
    `exact:${BASE}/connection/rehandshake`,
    `exact:${BASE}/cordis/inspect`,
    `exact:${BASE}/feedback/messages`,
    `exact:${BASE}/feedback/messages/delete`,
    `exact:${BASE}/feedback/messages/put`,
    `exact:${BASE}/feedback/session`,
    `exact:${BASE}/file-references`,
    `exact:${BASE}/health`,
    `exact:${BASE}/lsp/query`,
    `exact:${BASE}/pair/claim`,
    `exact:${BASE}/permission-presets`,
    `exact:${BASE}/schedule/catalog`,
    `exact:${BASE}/schedule/create`,
    `exact:${BASE}/schedule/delete`,
    `exact:${BASE}/schedule/history`,
    `exact:${BASE}/schedule/list`,
    `exact:${BASE}/schedule/pause`,
    `exact:${BASE}/schedule/resume`,
    `exact:${BASE}/schedule/run`,
    `exact:${BASE}/schedule/update`,
    `exact:${BASE}/schedule/view`,
    `exact:${BASE}/session-references`,
    `exact:${BASE}/session/goal`,
    `exact:${BASE}/skills`,
    `exact:${BASE}/stream`,
    `prefix:${BASE}/approvals`,
    `prefix:${BASE}/devices`,
    `prefix:${BASE}/files`,
    `prefix:${BASE}/plugins`,
    `prefix:${BASE}/privileged`,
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

test('capabilities match the frozen contract shape', async () => {
  const { status, body } = await call(route('/capabilities'))
  assert.equal(status, 200)
  assert.equal(body.proto, 1)
  assert.deepEqual(body.features, ['sessions', 'stream', 'prompt', 'cancel', 'approvals', 'questions', 'tools', 'create', 'rename', 'search', 'models', 'workspaces', 'files', 'attachments', 'stats', 'git', 'terminal', 'plugins', 'pluginContent', 'sessionLifecycle', 'agentPresets', 'connectionSummary', 'rehandshake', 'p2p'])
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

  const connReq = signedRequest({
    deviceKey, keyId, token: payload.token, method: 'GET', path: `${BASE}/connection`,
  })
  const conn = await call(route('/connection'), connReq.request)
  assert.equal(conn.status, 200)
  const connBody = openResponse(connReq.keys, 'GET', `${BASE}/connection`, connReq.ts, connReq.nonce, JSON.stringify(conn.body))
  assert.equal(connBody.ok, true)
  assert.equal(connBody.scope, 'operator')
  assert.equal(typeof connBody.serverTime, 'number')
  assert.equal(typeof connBody.contract, 'string')

  const missingConn = await call(route('/connection'), { method: 'GET', url: `${BASE}/connection` })
  assert.equal(missingConn.status, 401)
  assert.equal(missingConn.body.error.code, 'unpaired')

  const rehandshakeReq = signedRequest({
    deviceKey, keyId, token: payload.token, method: 'POST', path: `${BASE}/connection/rehandshake`,
  })
  const rehandshake = await call(route('/connection/rehandshake'), rehandshakeReq.request)
  assert.equal(rehandshake.status, 200)
  const rehandshakeBody = openResponse(rehandshakeReq.keys, 'POST', `${BASE}/connection/rehandshake`, rehandshakeReq.ts, rehandshakeReq.nonce, JSON.stringify(rehandshake.body))
  assert.equal(rehandshakeBody.ok, true)
  assert.equal(rehandshakeBody.scope, 'operator')
  assert.equal(typeof rehandshakeBody.serverTime, 'number')
  assert.equal(rehandshakeBody.contract, connBody.contract)

  const patchName = signedRequest({
    deviceKey, keyId, token: payload.token, method: 'PATCH', path: `${BASE}/devices/${payload.deviceId}`, body: { name: 'Renamed' },
  })
  const renamed = await call(route('/devices'), patchName.request)
  assert.equal(renamed.status, 200)
  const renamedBody = openResponse(patchName.keys, 'PATCH', `${BASE}/devices/${payload.deviceId}`, patchName.ts, patchName.nonce, JSON.stringify(renamed.body))
  assert.equal(renamedBody.device.name, 'Renamed')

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

  const afterReq = signedRequest({
    deviceKey, keyId, token: payload.token, method: 'GET', path: `${BASE}/devices`,
  })
  const after = await call(route('/devices'), afterReq.request)
  assert.equal(after.status, 401)
  assert.equal(after.body.error.code, 'unpaired')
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
  const { authorizeUpgrade } = await import('../../lib/mobile-v1/rtc/register.js')
  const { DeviceStore } = await import('../../lib/mobile-v1/store.js')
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
