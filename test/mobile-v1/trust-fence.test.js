import test from 'node:test'
import assert from 'node:assert/strict'

import {
  IGNORED_PROXY_HEADERS,
  checkBindHost,
  checkOrigin,
  checkTrustFence,
  cookiePathFor,
  isLoopbackHost,
  normalizeTrustedHosts,
  parseHostHeader,
} from '../../lib/mobile-v1/trust-fence.js'

test('host header parsing requires explicit port and rejects sloppy forms', () => {
  assert.deepEqual(parseHostHeader('127.0.0.1:3090'), { host: '127.0.0.1', port: 3090, hostPort: '127.0.0.1:3090', loopback: true })
  assert.deepEqual(parseHostHeader('[::1]:3090'), { host: '::1', port: 3090, hostPort: '[::1]:3090', loopback: true })
  assert.equal(parseHostHeader('localhost:3090').loopback, true)
  assert.equal(parseHostHeader('example.test:443').loopback, false)
  for (const bad of ['localhost', 'example.test:0', 'example.test:70000', 'http://x:1', 'a b:1', '[::1]', 'a:1:2', '', null]) {
    assert.equal(parseHostHeader(bad), null)
  }
})

test('wildcard binds stay unsupported', () => {
  assert.equal(checkBindHost('0.0.0.0').ok, false)
  assert.equal(checkBindHost('::').ok, false)
  assert.equal(checkBindHost('*').ok, false)
  assert.deepEqual(checkBindHost('127.0.0.1'), { ok: true, host: '127.0.0.1' })
})

test('trust fence accepts loopback, exact trustedHosts, and rejects untrusted hosts', () => {
  assert.equal(checkTrustFence({ hostHeader: '127.0.0.1:3090', remoteAddress: '127.0.0.1' }).ok, true)
  assert.equal(checkTrustFence({ hostHeader: 'localhost:3090', remoteAddress: '::1' }).ok, true)
  assert.equal(checkTrustFence({ hostHeader: '192.168.1.5:3090', remoteAddress: '192.168.1.5' }).ok, false)
  assert.equal(checkTrustFence({
    hostHeader: '192.168.1.5:3090',
    remoteAddress: '192.168.1.5',
    trustedHosts: ['192.168.1.5:3090'],
  }).ok, true)
  assert.equal(checkTrustFence({
    hostHeader: '192.168.1.5:3091',
    remoteAddress: '192.168.1.5',
    trustedHosts: ['192.168.1.5:3090'],
  }).ok, false)
  assert.equal(checkTrustFence({ hostHeader: '127.0.0.1:3090', remoteAddress: '10.0.0.9', allowLoopback: false }).ok, false)
  assert.equal(checkTrustFence({ hostHeader: 'evil.test:3090', remoteAddress: '127.0.0.1' }).ok, false)
  assert.equal(checkTrustFence({ hostHeader: '0.0.0.0:3090' }).code, 'FORBIDDEN_ORIGIN')
  assert.equal(checkTrustFence({ hostHeader: 'x:3090', bindHost: '0.0.0.0' }).ok, false)
  assert.equal(IGNORED_PROXY_HEADERS.includes('x-forwarded-host'), true)
})

test('forwarding headers cannot widen the fence because they are not inputs', () => {
  const headers = { 'x-forwarded-host': 'evil.test', 'x-forwarded-for': '127.0.0.1' }
  assert.equal(Object.keys(headers).some((key) => IGNORED_PROXY_HEADERS.includes(key)), true)
  const decision = checkTrustFence({ hostHeader: 'evil.test:3090', remoteAddress: '192.168.1.9' })
  assert.equal(decision.ok, false)
  assert.equal(decision.code, 'FORBIDDEN_ORIGIN')
})

test('origin is a constraint against validated authority, not a trust source', () => {
  const authority = parseHostHeader('127.0.0.1:3090')
  assert.equal(checkOrigin({ authority, scheme: 'http' }).ok, true)
  assert.equal(checkOrigin({ authority, origin: 'http://127.0.0.1:3090', scheme: 'http' }).ok, true)
  assert.equal(checkOrigin({ authority, origin: 'https://evil.test', scheme: 'http' }).ok, false)
  assert.equal(checkOrigin({ authority, origin: 'http://127.0.0.1:3090', scheme: 'https' }).ok, false)
})

test('cookie path is "/" for loopback and basePath for external TLS lines', () => {
  assert.equal(cookiePathFor({ loopback: true, basePath: '/mobile' }), '/')
  assert.equal(cookiePathFor({ loopback: false, basePath: '/mobile/' }), '/mobile')
  assert.equal(cookiePathFor({ loopback: false, basePath: '/' }), '/')
  assert.throws(() => cookiePathFor({ loopback: false, basePath: 'mobile' }), /basePath/)
})

test('trustedHosts normalization keeps exact host:port only and rejects wildcard/scheme', () => {
  assert.deepEqual(normalizeTrustedHosts(['Example.Test:443', 'example.test:443', '[::1]:3090']), ['example.test:443', '[::1]:3090'])
  assert.throws(() => normalizeTrustedHosts(['https://example.test:443']), /host:port/)
  assert.throws(() => normalizeTrustedHosts(['0.0.0.0:3090']), /host:port/)
  assert.equal(isLoopbackHost('127.0.0.6'), true)
  assert.equal(isLoopbackHost('128.0.0.1'), false)
})
