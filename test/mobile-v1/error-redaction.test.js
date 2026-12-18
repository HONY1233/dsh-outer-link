import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ERROR_TABLE,
  classifyError,
  isHostSideOnlyCode,
  projectClientError,
} from '../../lib/mobile-v1/error-model.js'
import {
  REDACTED,
  diagnosticDigest,
  redactUrlTokens,
  redactValue,
} from '../../lib/mobile-v1/redaction.js'

test('error table maps each client code to one copy/category/button/landing tuple', () => {
  for (const code of ['FORBIDDEN_ORIGIN', 'UNAUTHORIZED', 'SCOPE_DENIED', 'ACTIVATING', 'STALE_CURSOR', 'SANDBOX_UNAVAILABLE']) {
    const entry = classifyError(code)
    assert.equal(entry.code, code)
    assert.ok(entry.text && entry.button && entry.landing)
    assert.equal(entry, ERROR_TABLE[code])
  }
  assert.equal(classifyError('FORBIDDEN_ORIGIN').httpStatus, 403)
  assert.equal(classifyError('UNAUTHORIZED').httpStatus, 401)
  assert.equal(classifyError('ACTIVATING').httpStatus, 503)
  const conflict = classifyError(409)
  assert.equal(conflict.category, 'conflict')
  assert.equal(conflict.httpStatus, 409)
  assert.throws(() => classifyError('ASSET_MISSING'), /unknown client error code/)
})

test('projectClientError drops details free text and host-side codes stay out', () => {
  const projected = projectClientError({ code: 'SCOPE_DENIED', message: 'free text', details: { path: '/secret/file' } })
  assert.deepEqual(projected, classifyError('SCOPE_DENIED'))
  assert.equal('details' in projected, false)
  assert.equal('message' in projected, false)
  for (const code of ['ASSET_MISSING', 'CHECKSUM_MISMATCH', 'PLATFORM_MISMATCH', 'SUPERVISOR_FAILED', 'PORT_CONFLICT']) {
    assert.equal(isHostSideOnlyCode(code), true)
  }
  assert.equal(isHostSideOnlyCode('UNAUTHORIZED'), false)
})

test('redaction removes secret keys, free-text details, bearer and pair links', () => {
  const input = {
    bootstrapState: 'failed',
    bootstrapFailure: 'ASSET_MISSING',
    token: 'abc123',
    cookie: 'v',
    nested: {
      Authorization: 'Bearer verysecret',
      details: { path: '/private' },
      url: 'https://x.test/?token=abc',
      ticket: 'dshpair://v2?ticket=1',
      commands: 'available',
    },
    list: ['Bearer another-secret', 3],
  }
  const output = redactValue(input)
  assert.equal(output.bootstrapState, 'failed')
  assert.equal(output.token, REDACTED)
  assert.equal(output.cookie, REDACTED)
  assert.equal(output.nested.Authorization, REDACTED)
  assert.equal('details' in output.nested, false)
  assert.equal(output.nested.url, `https://x.test/?token=${REDACTED}`)
  assert.equal(output.nested.ticket, REDACTED)
  assert.equal(output.nested.commands, 'available')
  assert.equal(output.list[0], REDACTED)
  assert.equal(output.list[1], 3)
})

test('diagnostic digest keeps only bounded structured fields and audit count', () => {
  const digest = diagnosticDigest({
    bootstrapState: 'ready',
    bootstrapFailure: 'CHECKSUM_MISMATCH',
    cliAssetsHash: 'abcd'.repeat(8) + 'tail',
    lines: Array.from({ length: 20 }, (_, i) => ({ channel: 'lan', name: `line-${i}`, token: 'hidden' })),
    auditCount: 4,
    auditText: 'sensitive',
    identityJson: '{}',
  })
  assert.equal(digest.bootstrapState, 'ready')
  assert.equal(digest.bootstrapFailure, 'CHECKSUM_MISMATCH')
  assert.equal(digest.cliAssetsHash.length, 32)
  assert.equal(digest.lines.length, 16)
  assert.deepEqual(Object.keys(digest.lines[0]).sort(), ['channel', 'name'])
  assert.equal(digest.auditCount, 4)
  assert.equal('auditText' in digest, false)
  assert.equal('identityJson' in digest, false)
})

test('URL token query values are redacted', () => {
  assert.equal(redactUrlTokens('https://a.test/?token=abc&x=1'), `https://a.test/?token=${REDACTED}&x=1`)
  assert.equal(redactUrlTokens('https://a.test/?access_token=abc'), `https://a.test/?access_token=${REDACTED}`)
  assert.equal(redactUrlTokens('https://a.test/path'), 'https://a.test/path')
})
