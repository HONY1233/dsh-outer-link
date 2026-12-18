import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

import {
  assertNoTrustDowngrade,
  evaluateCertificateTrust,
  isCarrierGradeNat,
  isTrustedSource,
  parseCertificatePin,
  scanTrustDowngradeArgs,
  validateTransportUrl,
} from '../../lib/mobile-v1/transport-safety.js'
import { isLoopbackHost } from '../../lib/mobile-v1/trust-fence.js'

const pinBytes = createHash('sha256').update('test-certificate-spki').digest()
const pin = `sha256/${pinBytes.toString('base64')}`

test('external channels require HTTPS and reject cleartext or embedded credentials', () => {
  for (const channel of ['cloudflared', 'tailnet', 'zeronews', 'iepose-map', 'iepose-mesh']) {
    assert.equal(validateTransportUrl('http://host.example.com:3090', { channel }).code, 'HTTPS_REQUIRED', channel)
    assert.equal(validateTransportUrl('https://host.example.com', { channel }).ok, true, channel)
  }
  assert.equal(validateTransportUrl('http://192.168.1.20:3090', { channel: 'lan' }).ok, true)
  assert.equal(validateTransportUrl('http://127.0.0.1:3090', { channel: 'loopback' }).ok, true)
  assert.equal(validateTransportUrl('http://192.168.1.20:3090', { channel: 'loopback' }).code, 'LOOPBACK_REQUIRED')
  assert.equal(validateTransportUrl('https://u:p@host.example.com', { channel: 'tailnet' }).code, 'URL_CREDENTIALS_FORBIDDEN')
  assert.equal(validateTransportUrl('ftp://host.example.com', { channel: 'lan' }).code, 'UNSUPPORTED_SCHEME')
  assert.equal(validateTransportUrl('https://host.example.com', { channel: 'unknown' }).code, 'UNKNOWN_CHANNEL')
})

test('100.64.0.0/10 is never loopback or a trusted source', () => {
  assert.equal(isCarrierGradeNat('100.64.0.1'), true)
  assert.equal(isCarrierGradeNat('100.127.255.254'), true)
  assert.equal(isCarrierGradeNat('100.128.0.1'), false)
  assert.equal(isCarrierGradeNat('100.63.0.1'), false)
  assert.equal(isLoopbackHost('100.64.0.1'), false)
  assert.equal(isTrustedSource('100.64.0.1'), false)
  assert.equal(isTrustedSource('127.0.0.1'), true)
  assert.equal(isTrustedSource('::1'), true)
  assert.equal(isTrustedSource('::ffff:127.0.0.1'), true)
  assert.equal(isTrustedSource('192.168.1.2'), false)
  assert.equal(validateTransportUrl('http://100.64.0.1:3090', { channel: 'tailnet' }).code, 'HTTPS_REQUIRED')
  assert.equal(validateTransportUrl('https://100.64.0.1:3090', { channel: 'tailnet' }).ok, true)
  assert.equal(validateTransportUrl('https://100.64.0.1:3090', { channel: 'lan' }).code, 'CGNAT_NOT_LOCAL')
})

test('certificate pin parsing accepts normalized base64 or hex only', () => {
  assert.equal(parseCertificatePin(pin).pin, pin)
  assert.equal(parseCertificatePin(pinBytes.toString('hex')).pin, pin)
  for (const bad of ['', 'sha256/', 'sha256/short', 'abc', pinBytes.toString('base64url')]) {
    assert.equal(parseCertificatePin(bad).code, 'PIN_INVALID', bad)
  }
})

test('pin mismatch, missing pin and expired certificate go offline requiring re-pair', () => {
  const now = Date.parse('2026-12-18T00:00:00Z')
  const valid = { notBefore: '2026-01-01T00:00:00Z', notAfter: '2027-01-01T00:00:00Z', now }
  assert.equal(evaluateCertificateTrust({ expectedPin: pin, presentedPin: pin, ...valid }).status, 'online')
  for (const [input, code] of [
    [{ presentedPin: pin, ...valid }, 'PIN_REQUIRED'],
    [{ expectedPin: pin, ...valid }, 'PIN_MISSING'],
    [{ expectedPin: pin, presentedPin: `sha256/${Buffer.alloc(32, 1).toString('base64')}`, ...valid }, 'PIN_MISMATCH'],
    [{ expectedPin: pin, presentedPin: pin, notBefore: '2020-01-01T00:00:00Z', notAfter: '2021-01-01T00:00:00Z', now }, 'CERT_EXPIRED'],
    [{ expectedPin: pin, presentedPin: pin, notBefore: '2028-01-01T00:00:00Z', notAfter: '2029-01-01T00:00:00Z', now }, 'CERT_NOT_YET_VALID'],
    [{ expectedPin: 'bad', presentedPin: pin, ...valid }, 'PIN_INVALID'],
  ]) {
    const result = evaluateCertificateTrust(input)
    assert.equal(result.ok, false)
    assert.equal(result.status, 'offline')
    assert.equal(result.code, code)
    assert.equal(result.repairRequired, true)
    assert.equal(result.trustDowngrade, false)
  }
})

test('trust downgrade switches and -k are rejected', () => {
  assert.equal(assertNoTrustDowngrade({}).ok, true)
  assert.equal(assertNoTrustDowngrade({ rejectUnauthorized: true, tlsVerify: true }).ok, true)
  for (const options of [
    { rejectUnauthorized: false }, { insecure: true }, { insecureSkipVerify: true },
    { trustAll: true }, { allowInsecure: true }, { allowHttp: true },
    { tlsVerify: false }, { verifyTls: false }, { skipVerify: true }, { k: true },
  ]) {
    assert.equal(assertNoTrustDowngrade(options).ok, false, JSON.stringify(options))
  }
  assert.equal(scanTrustDowngradeArgs(['doctor', '--json']).ok, true)
  assert.equal(scanTrustDowngradeArgs(['doctor', '-k']).ok, false)
  assert.equal(scanTrustDowngradeArgs(['curl', '--no-check-certificate']).ok, false)
})
