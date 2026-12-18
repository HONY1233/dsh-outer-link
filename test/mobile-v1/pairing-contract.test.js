import test from 'node:test'
import assert from 'node:assert/strict'

import {
  PAIR_FAILURE_CODES,
  PAIR_TICKET_TTL_MS,
  buildPairingUri,
  classifyPairingFailure,
  createPairingService,
  parsePairingUri,
  qrSafeUrls,
} from '../../lib/mobile-v1/pairing-contract.js'

test('pairing URI carries proto 1 and excludes rotated/credential URLs', () => {
  assert.equal(PAIR_TICKET_TTL_MS, 120_000)
  const lines = [
    { url: 'https://ok.example:8443', rotates: false },
    { url: 'https://rot.example:8443', rotates: true },
    'http://127.0.0.1:3090',
    'https://user:pw@bad.example',
    'https://bad.example/?token=abc',
    'ws://bad.example',
  ]
  assert.deepEqual(qrSafeUrls(lines), ['https://ok.example:8443', 'http://127.0.0.1:3090'])
  const uri = buildPairingUri({ instanceId: 'i1', ticket: 't1', urls: qrSafeUrls(lines), name: 'Host' })
  assert.ok(uri.startsWith('dshpair://v1?data='))
  const payload = parsePairingUri(uri)
  assert.equal(payload.proto, 1)
  assert.equal(payload.instanceId, 'i1')
  assert.equal(payload.ticket, 't1')
  assert.deepEqual(payload.urls, ['https://ok.example:8443', 'http://127.0.0.1:3090'])
  assert.equal(payload.name, 'Host')
})

test('pairing payload rejects forbidden fields and credential-bearing URLs', () => {
  const filtered = parsePairingUri(buildPairingUri({ instanceId: 'i1', ticket: 't1', urls: ['https://u:p@x'] }))
  assert.deepEqual(filtered.urls, [])
  const raw = Buffer.from(JSON.stringify({ v: 1, proto: 1, instanceId: 'i1', ticket: 't1', cookie: 'x' }), 'utf8').toString('base64url')
  assert.throws(() => parsePairingUri(`dshpair://v1?data=${raw}`), /forbidden field/)
  assert.throws(() => parsePairingUri('dshpair://v2?data=bad'), /unsupported/)
  assert.throws(() => parsePairingUri('dshpair://v1?data=not-json'), /malformed/)
})

test('tickets expire on a monotonic 120s window and are double-keyed', () => {
  let clock = 1000
  const service = createPairingService({ monotonicNow: () => clock, ticketFactory: () => 't1' })
  const issued = service.issue({ instanceId: 'i1', lines: ['http://127.0.0.1:3090'] })
  assert.equal(issued.expiresAt, 121_000)
  assert.equal(service.status().state, 'active')
  assert.deepEqual(service.consume({ instanceId: 'i2', ticket: 't1' }), { ok: false, code: PAIR_FAILURE_CODES.expired })
  assert.equal(service.peek().ticket, 't1')
  clock = 121_000
  assert.equal(service.status().state, 'expired')
  assert.equal(service.peek(), null)
  assert.deepEqual(service.consume({ instanceId: 'i1', ticket: 't1' }), { ok: false, code: PAIR_FAILURE_CODES.expired })
})

test('first scan wins, regeneration invalidates old ticket, revocation wins', () => {
  let clock = 0
  let n = 0
  const service = createPairingService({ monotonicNow: () => clock, ticketFactory: () => `t${++n}` })
  const first = service.issue({ instanceId: 'i1', lines: [] })
  assert.equal(first.ticket, 't1')
  const winner1 = service.consume({ instanceId: 'i1', ticket: 't1' })
  const winner2 = service.consume({ instanceId: 'i1', ticket: 't1' })
  assert.deepEqual(winner1, { ok: true, instanceId: 'i1' })
  assert.equal(winner2.ok, false)
  assert.equal(winner2.code, PAIR_FAILURE_CODES.expired)

  const second = service.issue({ instanceId: 'i1', lines: [] })
  const third = service.regenerate({ instanceId: 'i1', lines: [] })
  assert.equal(second.ticket, 't2')
  assert.equal(third.ticket, 't3')
  assert.equal(service.consume({ instanceId: 'i1', ticket: 't2' }).ok, false)
  assert.equal(service.consume({ instanceId: 'i1', ticket: 't3', sourceTrusted: false }).code, PAIR_FAILURE_CODES.untrusted)
  assert.equal(service.status().state, 'active')
  service.revoke()
  assert.equal(service.status().state, 'revoked')
  assert.equal(service.consume({ instanceId: 'i1', ticket: 't3' }).code, PAIR_FAILURE_CODES.revoked)
})

test('pairing failure classification separates untrusted network from expiry', () => {
  assert.equal(classifyPairingFailure(PAIR_FAILURE_CODES.untrusted).regenerateRequired, false)
  assert.equal(classifyPairingFailure(PAIR_FAILURE_CODES.expired).regenerateRequired, true)
  assert.equal(classifyPairingFailure(PAIR_FAILURE_CODES.revoked).regenerateRequired, true)
  assert.equal(classifyPairingFailure('pairing-retired').regenerateRequired, true)
})
