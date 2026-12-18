import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CLI_COMMANDS,
  checkCliAuthorization,
  formatCliLine,
  formatCliOutput,
  parseCliArgs,
} from '../../lib/mobile-v1/cli-commands.js'

test('six CLI commands parse with exact bootstrap subcommands', () => {
  assert.equal(CLI_COMMANDS.length, 6)
  assert.equal(parseCliArgs(['status']).command, 'status')
  assert.equal(parseCliArgs(['doctor']).command, 'doctor')
  assert.equal(parseCliArgs(['bootstrap', 'verify']).command, 'bootstrap verify')
  assert.equal(parseCliArgs(['bootstrap', 'retry', '--request-id', 'r1', '--yes']).options.requestId, 'r1')
  assert.equal(parseCliArgs(['revoke', '--device', 'dev_1']).options.device, 'dev_1')
  assert.throws(() => parseCliArgs([]), /command required/)
  assert.throws(() => parseCliArgs(['bootstrap']), /unknown CLI command/)
  assert.throws(() => parseCliArgs(['revoke']), /requires --device/)
  assert.throws(() => parseCliArgs(['status', '--bad']), /unexpected argument/)
})

test('read commands accept viewer; mutating commands require admin, six-step, confirmation and requestId', () => {
  for (const command of ['status', 'bootstrap verify', 'doctor']) {
    assert.equal(checkCliAuthorization({ command, options: {} }, { scope: 'viewer' }).ok, true)
  }
  const pair = parseCliArgs(['pair', '--request-id', 'r1', '--yes'])
  assert.equal(checkCliAuthorization(pair, { scope: 'viewer', sixStepVerified: true, confirmed: true, requestId: 'r1' }).code, 'SCOPE_DENIED')
  assert.equal(checkCliAuthorization(pair, { scope: 'admin', confirmed: true, requestId: 'r1' }).code, 'UNAUTHORIZED')
  assert.equal(checkCliAuthorization(pair, { scope: 'admin', sixStepVerified: true, requestId: 'r1' }).code, 'confirmation-required')
  assert.equal(checkCliAuthorization(pair, { scope: 'admin', sixStepVerified: true, confirmed: true }).code, 'requestId-required')
  assert.equal(checkCliAuthorization(pair, { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r2' }).code, 'requestId-mismatch')
  assert.equal(checkCliAuthorization(pair, { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r1' }).ok, true)

  const revoke = parseCliArgs(['revoke', '--device', 'dev_1', '--request-id', 'r9', '--yes'])
  assert.equal(checkCliAuthorization(revoke, { scope: 'operator', sixStepVerified: true, confirmed: true, requestId: 'r9' }).code, 'SCOPE_DENIED')
  assert.equal(checkCliAuthorization(revoke, { scope: 'admin', sixStepVerified: true, confirmed: true, requestId: 'r9' }).ok, true)
  assert.equal(checkCliAuthorization({ command: 'command.execute', options: {} }, { scope: 'admin' }).code, 'bad-request')
})

test('CLI output drops details/secrets and doctor is bounded digest', () => {
  const status = formatCliOutput({
    command: 'status',
    result: {
      host: { name: 'dev', instanceId: 'i1' },
      cookie: 'v',
      token: 'v2',
      details: { path: '/private' },
      nested: { ticket: 'dshpair://v1?data=abc', authKey: 'v3' },
    },
  })
  const parsed = JSON.parse(status)
  assert.equal(parsed.result.host.name, 'dev')
  assert.equal(parsed.result.cookie, '[redacted]')
  assert.equal(parsed.result.token, '[redacted]')
  assert.equal('details' in parsed.result, false)
  assert.equal(parsed.result.nested.ticket, '[redacted]')
  assert.equal(parsed.result.nested.authKey, '[redacted]')
  assert.equal(status.includes('private'), false)

  const doctor = JSON.parse(formatCliOutput({
    command: 'doctor',
    doctor: {
      bootstrapState: 'failed',
      bootstrapFailure: 'ASSET_MISSING',
      cliAssetsHash: 'a'.repeat(40),
      lines: Array.from({ length: 20 }, (_, i) => ({ channel: 'lan', name: `l${i}` })),
      auditCount: 3,
      auditText: 'sensitive',
      identityJson: 'secret',
    },
  }))
  assert.equal(doctor.doctor.bootstrapState, 'failed')
  assert.equal(doctor.doctor.cliAssetsHash.length, 32)
  assert.equal(doctor.doctor.lines.length, 16)
  assert.equal(doctor.doctor.auditCount, 3)
  assert.equal('auditText' in doctor.doctor, false)
  assert.equal('identityJson' in doctor.doctor, false)
})

test('CLI line redaction strips bearer and URL tokens', () => {
  const line = formatCliLine('GET https://x.test/?token=abc Authorization: Bearer xyz')
  assert.equal(line.includes('abc'), false)
  assert.equal(line.includes('xyz'), false)
})
