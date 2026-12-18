import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildPairingUri, parsePairingUri } from '../../lib/mobile-v1/pairing-contract.js'
import { createDiagnosticLog } from '../../lib/mobile-v1/log-policy.js'
import { REDACTED, diagnosticDigest, redactValue } from '../../lib/mobile-v1/redaction.js'

const SECRETS = Object.freeze({
  launchToken: 'launch-token-secret-value',
  deviceToken: 'device-token-secret-value',
  cookie: 'cookie-secret-value',
  apiKey: 'sk-deepseek-secret-value',
  authKey: 'tskey-auth-secret-value',
  tunnelToken: 'cloudflare-tunnel-secret-value',
  authToken: 'zeronews-auth-secret-value',
  ieposeCredential: 'iepose-credential-secret-value',
  ticket: 'pair-ticket-secret-value',
  pairingCode: 'dshpair://v1?data=pairing-code-secret-value',
  identityJson: '{"instanceId":"identity-secret-value"}',
  devicesJson: '{"devices":[{"credentialHash":"device-secret-value"}]}',
  cliAssetsJson: '{"binaries":["cli-asset-secret-value"]}',
  details: 'details-free-text-secret-value',
  privatePath: '/private/path-secret-value',
  packageName: 'com.example.package-secret-value',
  groupId: 'group-id-secret-value',
  sealed: 'sealed-pair-secret-value',
  authenticatedUrl: 'http://127.0.0.1:3090/?token=authenticated-url-secret-value',
})

const ALL_SECRET_VALUES = Object.values(SECRETS)

function assertNoSecrets(text, excluded = []) {
  for (const value of ALL_SECRET_VALUES) {
    if (excluded.includes(value)) continue
    assert.equal(text.includes(value), false, `leaked secret value: ${value.slice(0, 12)}`)
  }
}

test('QR payload full-field scan keeps only the zero-credential whitelist', () => {
  const lines = [
    'https://ok.example:8443',
    { url: 'https://rotating.example:8443', rotates: true },
    `https://user:${SECRETS.cookie}@bad.example:8443`,
    `https://bad.example:8443/?token=${SECRETS.deviceToken}`,
    `https://bad.example:8443/?auth=${SECRETS.authKey}`,
    `https://bad.example:8443/?auth_token=${SECRETS.authToken}`,
    `ws://bad.example:8443/?tunnel=${SECRETS.tunnelToken}`,
    `http://127.0.0.1:3090/?api_key=${SECRETS.apiKey}`,
    'http://127.0.0.1:3090',
  ]
  const uri = buildPairingUri({
    instanceId: 'instance-short-id',
    ticket: SECRETS.ticket,
    urls: lines,
    name: 'Host',
  })
  // The one-time pairing ticket is the only credential-like value allowed in the QR.
  assertNoSecrets(uri, [SECRETS.ticket])
  const payload = parsePairingUri(uri)
  assert.deepEqual(Object.keys(payload).sort(), ['instanceId', 'name', 'proto', 'ticket', 'urls', 'v'])
  assert.equal(payload.proto, 1)
  assert.equal(payload.v, 1)
  assert.equal(payload.instanceId, 'instance-short-id')
  assert.equal(payload.ticket, SECRETS.ticket)
  assert.deepEqual(payload.urls, ['https://ok.example:8443', 'http://127.0.0.1:3090'])
  const decoded = JSON.stringify(payload)
  assertNoSecrets(decoded, [SECRETS.ticket])
  assert.equal(decoded.includes('rotating.example'), false)
  assert.equal(decoded.includes('ok.example'), true)
  assert.equal(decoded.includes('bad.example'), false)
})

test('diagnostic log, digest and single-tap output scan every §9.3 secret field', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-field-scan-'))
  const log = createDiagnosticLog({ dir })
  const facts = {
    ...SECRETS,
    Authorization: `Bearer ${SECRETS.deviceToken}`,
    nested: {
      ...SECRETS,
      url: `https://host.example/?token=${SECRETS.deviceToken}&x=1`,
      bearer: `Bearer ${SECRETS.apiKey}`,
      pairLink: SECRETS.pairingCode,
    },
    list: [`Bearer ${SECRETS.launchToken}`, `Bearer ${SECRETS.cookie}`],
    safe: { bootstrapState: 'ready', linesRevision: 2 },
  }
  log.write('info', `failed ${SECRETS.pairingCode} Bearer ${SECRETS.cookie}`, facts)
  const disk = readFileSync(log.path, 'utf8')
  assertNoSecrets(disk)
  const records = log.read()
  assert.equal(records.length, 1)
  assertNoSecrets(JSON.stringify(records))
  assert.equal(records[0].deviceToken, REDACTED)
  assert.equal(records[0].launchToken, REDACTED)
  assert.equal(records[0].authenticatedUrl, REDACTED)
  assert.equal(records[0].nested.authenticatedUrl, REDACTED)
  assert.equal(records[0].nested.details, undefined)
  assert.equal(records[0].safe.bootstrapState, 'ready')

  const redacted = redactValue(facts)
  assertNoSecrets(JSON.stringify(redacted))
  assert.equal(redacted.nested.url, `https://host.example/?token=${REDACTED}&x=1`)

  const digest = diagnosticDigest({
    bootstrapState: 'ready',
    bootstrapFailure: 'CHECKSUM_MISMATCH',
    cliAssetsHash: 'a'.repeat(64),
    lines: Array.from({ length: 20 }, (_, index) => ({
      channel: 'lan',
      name: `line-${index}`,
      token: SECRETS.deviceToken,
      authToken: SECRETS.authToken,
      privatePath: SECRETS.privatePath,
    })),
    auditCount: 3,
    auditText: SECRETS.details,
    authenticatedUrl: SECRETS.authenticatedUrl,
    identityJson: SECRETS.identityJson,
    devicesJson: SECRETS.devicesJson,
    cliAssetsJson: SECRETS.cliAssetsJson,
  })
  assertNoSecrets(JSON.stringify(digest))
  assert.equal(digest.cliAssetsHash.length, 32)
  assert.equal(digest.lines.length, 16)
  assert.deepEqual(Object.keys(digest.lines[0]).sort(), ['channel', 'name'])
  assert.equal('auditText' in digest, false)
  assert.equal('authenticatedUrl' in digest, false)
  assert.equal('identityJson' in digest, false)
})
