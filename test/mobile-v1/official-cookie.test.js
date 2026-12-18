import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CONNECT_PATH,
  COOKIE_NAME_PREFIX,
  authorizeConnectDecision,
  authorizeIndexDecision,
  cookieNameForAuthority,
  createLaunchToken,
  issueOfficialCookie,
  normalizeAuthority,
  peerState,
  renewOfficialCookieDecision,
  verifyApiCookie,
  verifyOfficialCookie,
  verifySixStepCookie,
} from '../../lib/mobile-v1/auth/official-cookie.js'

const SECRET = 'test-cookie-secret'
const AUTHORITY = normalizeAuthority({ scheme: 'http', host: '127.0.0.1', port: 3090 })
const NOW = 1_800_000_000_000

function cookieHeaderFromSetCookie(setCookie) {
  return setCookie.split(';')[0]
}

test('authority normalization and deterministic cookie names', () => {
  assert.equal(normalizeAuthority({ scheme: 'http', host: 'LOCALHOST', port: 3090 }), 'http://localhost:3090')
  assert.equal(normalizeAuthority({ host: 'example.test', port: 443 }), 'https://example.test:443')
  assert.ok(cookieNameForAuthority(AUTHORITY).startsWith(COOKIE_NAME_PREFIX))
  assert.equal(cookieNameForAuthority(AUTHORITY), cookieNameForAuthority(AUTHORITY))
  assert.notEqual(cookieNameForAuthority(AUTHORITY), cookieNameForAuthority('http://127.0.0.1:3091'))
})

test('issued cookie is host-only, HttpOnly, SameSite=Strict, Path=/ with 30-day max age', () => {
  const cookie = issueOfficialCookie({ secret: SECRET, authority: AUTHORITY, now: NOW })
  const attrs = cookie.attributes.join('; ')
  assert.match(attrs, /Path=\//)
  assert.match(attrs, /Max-Age=2592000/)
  assert.match(attrs, /HttpOnly/)
  assert.match(attrs, /SameSite=Strict/)
  assert.doesNotMatch(attrs, /Domain=/)
  assert.doesNotMatch(attrs, /Secure/)
  assert.equal(cookie.expiresAt - cookie.issuedAt, 30 * 86_400)

  const verified = verifyOfficialCookie({ secret: SECRET, authority: AUTHORITY, cookieHeader: `${cookie.name}=${cookie.value}`, now: NOW + 1000 })
  assert.equal(verified.ok, true)
  assert.equal(verified.state, 'valid')
  assert.equal(typeof verified.jti, 'string')
  assert.ok(verified.jti.length > 0)
})

test('cookie verification fails closed on wrong secret, authority, expiry and revocation', () => {
  const cookie = issueOfficialCookie({ secret: SECRET, authority: AUTHORITY, now: NOW })
  const header = `${cookie.name}=${cookie.value}`
  assert.equal(verifyOfficialCookie({ secret: 'other', authority: AUTHORITY, cookieHeader: header, now: NOW }).ok, false)
  assert.equal(verifyOfficialCookie({ secret: SECRET, authority: 'http://127.0.0.1:3999', cookieHeader: header, now: NOW }).ok, false)
  assert.equal(verifyOfficialCookie({ secret: SECRET, authority: AUTHORITY, cookieHeader: 'other=1', now: NOW }).state, 'unknown')
  const jti = verifyOfficialCookie({ secret: SECRET, authority: AUTHORITY, cookieHeader: header, now: NOW }).jti
  const revoked = verifyOfficialCookie({ secret: SECRET, authority: AUTHORITY, cookieHeader: header, now: NOW, revoked: new Set([jti]) })
  assert.equal(revoked.ok, false)
  assert.equal(revoked.state, 'revoked')
  const expired = verifyOfficialCookie({ secret: SECRET, authority: AUTHORITY, cookieHeader: header, now: NOW + 31 * 86_400_000 })
  assert.equal(expired.ok, false)
})

test('peerState four states are independent from cookie max age', () => {
  assert.equal(peerState({ known: false, now: NOW }), 'unknown')
  assert.equal(peerState({ expiresAt: NOW + 1000, revoked: true, now: NOW }), 'revoked')
  assert.equal(peerState({ expiresAt: NOW - 1, now: NOW }), 'revoked')
  assert.equal(peerState({ expiresAt: NOW + 2 * 86_400_000, until: NOW, now: NOW }), 'valid')
  assert.equal(peerState({ expiresAt: NOW + 3_600_000, now: NOW }), 'expiring')
})

test('authorizeIndex exchanges token only on GET / and redirects to clean relative path', () => {
  const token = createLaunchToken()
  const result = authorizeIndexDecision({
    method: 'GET',
    pathname: '/',
    query: new URLSearchParams(`token=${token}`),
    hostHeader: '127.0.0.1:3090',
    authority: AUTHORITY,
    launchToken: token,
    cookieSecret: SECRET,
    now: NOW,
    maxAgeDays: 30,
  })
  assert.equal(result.handled, true)
  assert.equal(result.status, 303)
  assert.equal(result.location, './')
  assert.match(result.setCookie, /Path=\//)
  assert.match(result.setCookie, /Max-Age=2592000/)
  assert.match(result.setCookie, /HttpOnly/)
  assert.match(result.setCookie, /SameSite=Strict/)
  assert.doesNotMatch(result.setCookie, /Secure/)
  assert.ok(!result.setCookie.includes(token))

  const verified = verifySixStepCookie({
    cookieHeader: `other=x; ${cookieHeaderFromSetCookie(result.setCookie)}`,
    secret: SECRET,
    authority: AUTHORITY,
    now: NOW + 1000,
  })
  assert.equal(verified.ok, true)
  assert.deepEqual(verifySixStepCookie({ cookieHeader: cookieHeaderFromSetCookie(result.setCookie), secret: SECRET, authority: AUTHORITY, now: NOW + 31 * 86_400_000 }).status, 401)
  assert.equal(verifySixStepCookie({ cookieHeader: '', secret: SECRET, authority: AUTHORITY, now: NOW }).code, 'UNAUTHORIZED')
})

test('authorizeIndex rejects wrong token, wrong host, duplicate token, POST, and non-root paths', () => {
  const token = 't1'
  const base = {
    method: 'GET', pathname: '/', query: new URLSearchParams(`token=${token}`),
    hostHeader: '127.0.0.1:3090', authority: AUTHORITY, launchToken: token, cookieSecret: SECRET, now: NOW,
  }
  assert.equal(authorizeIndexDecision({ ...base, query: new URLSearchParams('token=bad') }).status, 401)
  assert.equal(authorizeIndexDecision({ ...base, query: new URLSearchParams([['token', 'dup']]) }).status, 401)
  assert.equal(authorizeIndexDecision({ ...base, hostHeader: 'evil.test' }).status, 401)
  assert.equal(authorizeIndexDecision({ ...base, query: new URLSearchParams('') }).status, 401)
  assert.deepEqual(authorizeIndexDecision({ ...base, method: 'POST' }), { handled: false })
  assert.deepEqual(authorizeIndexDecision({ ...base, pathname: '/api/' }), { handled: false })
})

test('external TLS line adds Secure and binds cookie Path to basePath', () => {
  const token = 't2'
  const result = authorizeIndexDecision({
    method: 'GET',
    pathname: '/',
    query: new URLSearchParams(`token=${token}`),
    authority: 'https://example.test:8443',
    launchToken: token,
    cookieSecret: SECRET,
    now: NOW,
    secure: true,
    basePath: '/mobile',
  })
  assert.equal(result.status, 303)
  assert.match(result.setCookie, /Path=\/mobile/)
  assert.match(result.setCookie, /Secure/)
  assert.match(result.setCookie, /SameSite=Strict/)
})


test('authorizeConnect exchanges GET /connect for an API operator cookie after validation', () => {
  const token = 'connect-token'
  const published = []
  const base = {
    method: 'GET',
    pathname: CONNECT_PATH,
    query: new URLSearchParams(`token=${token}`),
    hostHeader: '127.0.0.1:3090',
    authority: AUTHORITY,
    launchToken: token,
    cookieSecret: SECRET,
    now: NOW,
    publish: (interactions) => {
      published.push(interactions)
      return 'op-1'
    },
  }
  const result = authorizeConnectDecision(base)
  assert.equal(result.handled, true)
  assert.equal(result.status, 302)
  assert.equal(result.location, './api/remote.mux')
  assert.equal(result.interactions, 'none')
  assert.equal(result.operatorId, 'op-1')
  assert.deepEqual(published, ['none'])
  assert.match(result.setCookie, /Path=\//)
  assert.match(result.setCookie, /HttpOnly/)
  assert.match(result.setCookie, /SameSite=Strict/)
  assert.doesNotMatch(result.setCookie, /Secure/)
  assert.ok(!result.setCookie.includes(token))

  const cookieHeader = cookieHeaderFromSetCookie(result.setCookie)
  const apiVerdict = verifyApiCookie({ cookieHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 1000 })
  assert.equal(apiVerdict.ok, true)
  assert.equal(apiVerdict.operatorId, 'op-1')
  assert.equal(verifySixStepCookie({ cookieHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 1000 }).ok, false)
  assert.equal(verifyOfficialCookie({ cookieHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 1000 }).kind, 'api')

  const answer = authorizeConnectDecision({
    ...base,
    query: new URLSearchParams(`token=${token}&interactions=answer`),
  })
  assert.equal(answer.status, 302)
  assert.equal(answer.interactions, 'answer')
  assert.deepEqual(published, ['none', 'answer'])

  const browser = issueOfficialCookie({ secret: SECRET, authority: AUTHORITY, now: NOW })
  const browserHeader = `${browser.name}=${browser.value}`
  assert.equal(verifyApiCookie({ cookieHeader: browserHeader, secret: SECRET, authority: AUTHORITY, now: NOW }).ok, false)
  assert.equal(verifySixStepCookie({ cookieHeader: browserHeader, secret: SECRET, authority: AUTHORITY, now: NOW }).ok, true)
  const apiId = apiVerdict.operatorId
  const revoked = verifyApiCookie({ cookieHeader, secret: SECRET, authority: AUTHORITY, now: NOW, revoked: new Set([apiId]) })
  assert.equal(revoked.ok, false)
  assert.equal(revoked.state, 'revoked')
  assert.equal(verifyApiCookie({ cookieHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 31 * 86_400_000 }).ok, false)
})

test('authorizeConnect rejects invalid declarations and launch tokens before publishing', () => {
  const token = 'connect-token'
  const published = []
  const base = {
    method: 'GET',
    pathname: CONNECT_PATH,
    query: new URLSearchParams(`token=${token}`),
    hostHeader: '127.0.0.1:3090',
    authority: AUTHORITY,
    launchToken: token,
    cookieSecret: SECRET,
    now: NOW,
    publish: (interactions) => {
      published.push(interactions)
      return 'op-1'
    },
  }
  for (const query of ['interactions=maybe', 'interactions=answer&interactions=none']) {
    const decision = authorizeConnectDecision({ ...base, query: new URLSearchParams(query) })
    assert.equal(decision.handled, true)
    assert.equal(decision.status, 400)
    assert.equal(decision.error.code, 'bad-request')
  }
  assert.equal(authorizeConnectDecision({ ...base, query: new URLSearchParams('token=bad') }).status, 401)
  assert.equal(authorizeConnectDecision({ ...base, query: new URLSearchParams('') }).status, 401)
  assert.equal(authorizeConnectDecision({ ...base, query: new URLSearchParams([['token', token], ['token', token]]) }).status, 401)
  assert.equal(authorizeConnectDecision({ ...base, hostHeader: 'evil.test' }).status, 401)
  const post = authorizeConnectDecision({ ...base, method: 'POST' })
  assert.equal(post.handled, true)
  assert.equal(post.status, 401)
  assert.deepEqual(authorizeConnectDecision({ ...base, pathname: '/' }), { handled: false })
  assert.deepEqual(published, [])
})

test('external connect cookie adds Secure and basePath attributes', () => {
  const decision = authorizeConnectDecision({
    method: 'GET',
    pathname: CONNECT_PATH,
    query: new URLSearchParams('token=t&interactions=none'),
    authority: 'https://example.test:8443',
    launchToken: 't',
    cookieSecret: SECRET,
    now: NOW,
    secure: true,
    basePath: '/mobile',
    operatorId: 'op-ext',
  })
  assert.equal(decision.status, 302)
  assert.match(decision.setCookie, /Path=\/mobile/)
  assert.match(decision.setCookie, /Secure/)
})

test('renewal keeps identifier and kind through the same verification gate', () => {
  const browser = issueOfficialCookie({ secret: SECRET, authority: AUTHORITY, now: NOW })
  const browserBefore = verifySixStepCookie({
    cookieHeader: `${browser.name}=${browser.value}`,
    secret: SECRET,
    authority: AUTHORITY,
    now: NOW + 29 * 86_400_000,
  })
  assert.equal(browserBefore.ok, true)
  const renewedBrowser = renewOfficialCookieDecision({
    cookieHeader: `${browser.name}=${browser.value}`,
    secret: SECRET,
    authority: AUTHORITY,
    now: NOW + 29 * 86_400_000,
  })
  assert.equal(renewedBrowser.ok, true)
  assert.equal(renewedBrowser.kind, 'browser')
  assert.equal(renewedBrowser.jti, browser.jti)
  assert.equal(renewedBrowser.expiresAt, Math.floor((NOW + 29 * 86_400_000) / 1000) + 30 * 86_400)
  assert.ok(renewedBrowser.expiresAt > browser.expiresAt)
  assert.doesNotMatch(renewedBrowser.setCookie, /Secure/)
  const renewedHeader = cookieHeaderFromSetCookie(renewedBrowser.setCookie)
  assert.equal(verifySixStepCookie({ cookieHeader: renewedHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 29 * 86_400_000 }).jti, browser.jti)
  assert.equal(verifyApiCookie({ cookieHeader: renewedHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 29 * 86_400_000 }).ok, false)

  const connect = authorizeConnectDecision({
    method: 'GET', pathname: CONNECT_PATH, query: new URLSearchParams('token=ct'),
    hostHeader: '127.0.0.1:3090', authority: AUTHORITY, launchToken: 'ct',
    cookieSecret: SECRET, now: NOW, operatorId: 'op-renew',
  })
  const apiHeader = cookieHeaderFromSetCookie(connect.setCookie)
  const renewedApi = renewOfficialCookieDecision({
    cookieHeader: apiHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 1_000,
  })
  assert.equal(renewedApi.ok, true)
  assert.equal(renewedApi.kind, 'api')
  assert.equal(renewedApi.operatorId, 'op-renew')
  const renewedApiHeader = cookieHeaderFromSetCookie(renewedApi.setCookie)
  const apiVerdict = verifyApiCookie({ cookieHeader: renewedApiHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 30 * 86_400_000 })
  assert.equal(apiVerdict.ok, true)
  assert.equal(apiVerdict.operatorId, 'op-renew')
  assert.equal(verifySixStepCookie({ cookieHeader: renewedApiHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 30 * 86_400_000 }).ok, false)

  const external = renewOfficialCookieDecision({
    cookieHeader: apiHeader, secret: SECRET, authority: AUTHORITY, now: NOW + 1_000,
    secure: true, basePath: '/mobile',
  })
  assert.equal(external.ok, true)
  assert.match(external.setCookie, /Path=\/mobile/)
  assert.match(external.setCookie, /Secure/)
})

test('renewal fails closed for expired, revoked, tampered and wrong-authority cookies', () => {
  const cookie = issueOfficialCookie({ secret: SECRET, authority: AUTHORITY, now: NOW })
  const header = `${cookie.name}=${cookie.value}`
  const expired = renewOfficialCookieDecision({ cookieHeader: header, secret: SECRET, authority: AUTHORITY, now: NOW + 31 * 86_400_000 })
  assert.equal(expired.ok, false)
  assert.equal(expired.status, 401)
  assert.equal(expired.code, 'UNAUTHORIZED')
  const revoked = renewOfficialCookieDecision({
    cookieHeader: header, secret: SECRET, authority: AUTHORITY, now: NOW + 1_000, revoked: new Set([cookie.jti]),
  })
  assert.equal(revoked.ok, false)
  assert.equal(revoked.state, 'revoked')
  assert.equal(renewOfficialCookieDecision({ cookieHeader: `${header}x`, secret: SECRET, authority: AUTHORITY, now: NOW }).ok, false)
  assert.equal(renewOfficialCookieDecision({ cookieHeader: header, secret: 'other', authority: AUTHORITY, now: NOW }).ok, false)
  assert.equal(renewOfficialCookieDecision({ cookieHeader: header, secret: SECRET, authority: 'http://127.0.0.1:3999', now: NOW }).ok, false)
  assert.equal(renewOfficialCookieDecision({ cookieHeader: '', secret: SECRET, authority: AUTHORITY, now: NOW }).ok, false)
  const result = renewOfficialCookieDecision({ cookieHeader: header, secret: SECRET, authority: AUTHORITY, now: NOW + 1_000 })
  assert.ok(!JSON.stringify(result).includes(cookie.value))
})
