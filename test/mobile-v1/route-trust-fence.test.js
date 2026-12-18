import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeConfig } from '../../lib/mobile-v1/config.js'
import { registerRoutes } from '../../lib/mobile-v1/routes.js'
import {
  checkOrigin,
  evaluateRequestTrust,
  parseHostHeader,
  parseRequestAuthority,
} from '../../lib/mobile-v1/trust-fence.js'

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

function mockRequest({ method = 'GET', url = `${BASE}/capabilities`, headers = {}, remoteAddress = '127.0.0.1' } = {}) {
  return {
    method,
    url,
    headers,
    socket: { remoteAddress },
    destroy() {},
  }
}

test('WHATWG default-port normalization and matching Origin', () => {
  assert.deepEqual(parseRequestAuthority('example.test', 'https'), {
    host: 'example.test',
    port: 443,
    hostPort: 'example.test:443',
    loopback: false,
  })
  assert.equal(parseRequestAuthority('example.test', 'http').hostPort, 'example.test:80')
  assert.equal(parseRequestAuthority('example.test:443', 'https').hostPort, 'example.test:443')
  assert.equal(parseRequestAuthority('https://example.test:443', 'https'), null)
  const authority = parseHostHeader('example.test:443')
  assert.equal(checkOrigin({ authority, origin: 'https://example.test', scheme: 'https' }).ok, true)
  assert.equal(checkOrigin({ authority, origin: 'https://example.test:443', scheme: 'https' }).ok, true)
  assert.equal(checkOrigin({ authority, origin: 'http://example.test', scheme: 'https' }).ok, false)
  assert.equal(checkOrigin({ authority, origin: 'null', scheme: 'https' }).ok, false)
})

test('full request trust evaluation rejects untrusted host, cross-site, and mismatched Origin', () => {
  const base = { headers: { host: '192.168.1.5:3090' }, socket: { remoteAddress: '192.168.1.5' } }
  assert.equal(evaluateRequestTrust(base).ok, false)
  assert.equal(evaluateRequestTrust(base).status, 403)
  assert.equal(evaluateRequestTrust({
    ...base,
    headers: { ...base.headers, 'x-forwarded-host': '127.0.0.1:3090', 'x-forwarded-for': '127.0.0.1' },
  }).ok, false)
  assert.equal(evaluateRequestTrust(base, { trustedHosts: ['192.168.1.5:3090'] }).ok, true)

  // iepose 100.x virtual addresses are not loopback or implicitly trusted.
  assert.equal(evaluateRequestTrust({
    headers: { host: '100.66.1.2:51887' },
    socket: { remoteAddress: '100.66.1.2' },
  }).ok, false)

  const loopback = { headers: { host: '127.0.0.1:3090' }, socket: { remoteAddress: '127.0.0.1' } }
  assert.equal(evaluateRequestTrust(loopback).ok, true)
  assert.equal(evaluateRequestTrust({
    ...loopback,
    headers: { ...loopback.headers, 'sec-fetch-site': 'cross-site' },
  }).reason, 'cross-site')
  assert.equal(evaluateRequestTrust({
    ...loopback,
    headers: { ...loopback.headers, origin: 'http://evil.test' },
  }).reason, 'origin-mismatch')
  assert.equal(evaluateRequestTrust({
    ...loopback,
    headers: { ...loopback.headers, origin: 'http://127.0.0.1:3090' },
  }).ok, true)
  assert.equal(evaluateRequestTrust({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }).ok, false)
})

test('every registered v1 route, including submodule routes, enforces the trust fence', async () => {
  const { ctx, routes } = fakeContext()
  registerRoutes(ctx, normalizeConfig({ instanceId: 'route1' }))
  const capabilities = routes.find((route) => route.path === `${BASE}/capabilities`)
  const sessions = routes.find((route) => route.path === `${BASE}/sessions`)
  assert.ok(capabilities)
  assert.ok(sessions)

  const rejected = mockResponse()
  await capabilities.handler(mockRequest({ headers: { host: 'evil.test:3090' } }), rejected)
  assert.equal(rejected.statusCode, 403)
  assert.equal(JSON.parse(rejected.body()).error.code, 'FORBIDDEN_ORIGIN')

  const crossSite = mockResponse()
  await capabilities.handler(mockRequest({
    headers: { host: '127.0.0.1:3090', 'sec-fetch-site': 'cross-site' },
  }), crossSite)
  assert.equal(crossSite.statusCode, 403)

  const ok = mockResponse()
  await capabilities.handler(mockRequest({ headers: { host: '127.0.0.1:3090' } }), ok)
  assert.equal(ok.statusCode, 200)
  assert.equal(JSON.parse(ok.body()).proto, 1)

  const sessionRejected = mockResponse()
  await sessions.handler(mockRequest({
    url: `${BASE}/sessions`,
    headers: { host: 'evil.test:3090' },
  }), sessionRejected)
  assert.equal(sessionRejected.statusCode, 403)
  assert.equal(JSON.parse(sessionRejected.body()).error.code, 'FORBIDDEN_ORIGIN')
})

test('trustedHosts config accepts exact host:port and rejects loose entries', async () => {
  const { ctx, routes } = fakeContext()
  registerRoutes(ctx, normalizeConfig({ instanceId: 'route2', trustedHosts: ['192.168.1.5:3090'] }))
  const capabilities = routes.find((route) => route.path === `${BASE}/capabilities`)
  const res = mockResponse()
  await capabilities.handler(mockRequest({
    headers: { host: '192.168.1.5:3090' },
    remoteAddress: '192.168.1.5',
  }), res)
  assert.equal(res.statusCode, 200)
  assert.throws(
    () => normalizeConfig({ instanceId: 'bad', trustedHosts: ['https://example.test:443'] }),
    /trustedHosts/,
  )
  assert.throws(
    () => normalizeConfig({ instanceId: 'bad', trustedHosts: 'example.test:443' }),
    /trustedHosts must be an array/,
  )
})
