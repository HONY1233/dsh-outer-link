import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { cloudflaredArgs, installCloudflare, parseQuickUrl, resolveTunnelToken } from '../src/cloudflare.js'

function fakeContext() {
  const disposers = []
  return {
    disposers,
    ctx: {
      effect(factory) {
        const dispose = factory()
        disposers.push(dispose)
        return dispose
      },
      logger: { info() {}, warn() {} },
    },
  }
}

function script(body) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cf-'))
  const path = join(dir, 'cloudflared')
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  return { path, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

async function waitFor(predicate, attempts = 100) {
  for (let i = 0; i < attempts; i += 1) {
    const value = predicate()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
  return null
}

test('quick tunnel publishes the trycloudflare URL it prints', { timeout: 10_000 }, async () => {
  const fake = script('echo "INF |  https://blue-fox-1234.trycloudflare.com  |" >&2; exec sleep 30')
  const { ctx, disposers } = fakeContext()
  const provider = installCloudflare(ctx, {
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
    cloudflare: {
      enabled: true,
      mode: 'quick',
      binary: fake.path,
      token: '',
      hostname: '',
      name: '',
    },
  })

  assert.deepEqual(provider.lines(), [])
  const lines = await waitFor(() => {
    const current = provider.lines()
    return current.length === 1 ? current : null
  })
  assert.ok(lines, 'quick tunnel URL never appeared')
  assert.deepEqual(lines, [{
    url: 'https://blue-fox-1234.trycloudflare.com',
    name: 'Cloudflare 快速隧道',
    transport: 'http',
    source: 'host',
    stable: false,
  }])

  for (const dispose of disposers) dispose()
  fake.cleanup()
})

test('named tunnel publishes its hostname without waiting on output', { timeout: 10_000 }, async () => {
  const fake = script('exec sleep 30')
  const { ctx, disposers } = fakeContext()
  const provider = installCloudflare(ctx, {
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
    cloudflare: {
      enabled: true,
      mode: 'named',
      binary: fake.path,
      token: 'secret-token',
      hostname: 'dsh.example.com',
      name: '家里',
    },
  })

  const lines = await waitFor(() => (provider.lines().length === 1 ? provider.lines() : null))
  assert.deepEqual(lines, [{
    url: 'https://dsh.example.com',
    name: '家里',
    transport: 'http',
    source: 'host',
    stable: true,
  }])
  assert.ok(!JSON.stringify(provider.lines()).includes('secret-token'))

  for (const dispose of disposers) dispose()
  fake.cleanup()
})

test('disabled cloudflare and missing ingress publish nothing', { timeout: 5_000 }, async () => {
  const { ctx, disposers } = fakeContext()
  const disabled = installCloudflare(ctx, {
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
    cloudflare: { enabled: false, mode: 'quick', binary: 'cloudflared', token: '', hostname: '', name: '' },
  })
  assert.deepEqual(disabled.lines(), [])

  const fake = script('echo "https://should-not-appear.trycloudflare.com" >&2; exec sleep 30')
  const noIngress = installCloudflare(ctx, {
    ingress: { enabled: false, host: '127.0.0.1', port: 51887 },
    cloudflare: { enabled: true, mode: 'quick', binary: fake.path, token: '', hostname: '', name: '' },
  })
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.deepEqual(noIngress.lines(), [])

  for (const dispose of disposers) dispose()
  fake.cleanup()
})

test('quick URL parsing ignores unrelated log lines', () => {
  assert.equal(parseQuickUrl('INF Requesting new quick Tunnel'), null)
  assert.equal(parseQuickUrl('INF | https://Abc-Xyz.trycloudflare.com |'), 'https://abc-xyz.trycloudflare.com')
  assert.equal(parseQuickUrl('https://evil.example.com'), null)
})

test('named tunnels pass the token as its own argument', () => {
  const args = cloudflaredArgs('named', { target: 'http://127.0.0.1:51887', token: 'tok' })
  assert.deepEqual(args, ['tunnel', '--no-autoupdate', '--loglevel', 'info', 'run', '--token', 'tok'])
  assert.deepEqual(
    cloudflaredArgs('quick', { target: 'http://127.0.0.1:51887' }),
    ['tunnel', '--no-autoupdate', '--loglevel', 'info', '--url', 'http://127.0.0.1:51887'],
  )
  assert.deepEqual(
    cloudflaredArgs('named', { target: 'http://127.0.0.1:51887', token: 'tok', edgeIpVersion: '4' }),
    ['tunnel', '--no-autoupdate', '--loglevel', 'info', '--edge-ip-version', '4', 'run', '--token', 'tok'],
  )
  assert.deepEqual(
    cloudflaredArgs('named', { target: 'http://127.0.0.1:51887', token: 'tok', protocol: 'http2', edgeIpVersion: '4' }),
    ['tunnel', '--no-autoupdate', '--loglevel', 'info', '--edge-ip-version', '4', '--protocol', 'http2', 'run', '--token', 'tok'],
  )
  assert.deepEqual(
    cloudflaredArgs('named', { target: 'http://127.0.0.1:51887', token: 'tok', protocol: 'bogus' }),
    ['tunnel', '--no-autoupdate', '--loglevel', 'info', 'run', '--token', 'tok'],
  )
})

test('named tunnel token can be read from a secret file', () => {
  assert.equal(resolveTunnelToken({ token: '  inline  ', tokenFile: '/missing' }), 'inline')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cf-token-'))
  try {
    const envFile = join(dir, 'secret.env')
    writeFileSync(envFile, '# comment\nCLOUDFLARE_TUNNEL_TOKEN=abc123\nOTHER=ignored\n')
    assert.equal(resolveTunnelToken({ token: '', tokenFile: envFile }), 'abc123')
    const rawFile = join(dir, 'token.txt')
    writeFileSync(rawFile, 'raw-token\n')
    assert.equal(resolveTunnelToken({ token: '', tokenFile: rawFile }), 'raw-token')
    const wrongEnv = join(dir, 'wrong.env')
    writeFileSync(wrongEnv, 'OTHER=secret\n')
    assert.equal(resolveTunnelToken({ token: '', tokenFile: wrongEnv }), '')
    assert.equal(resolveTunnelToken({ token: '', tokenFile: '' }), '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('named tunnel with tokenFile starts and publishes its hostname', { timeout: 10_000 }, async () => {
  const fake = script('exec sleep 30')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cf-secret-'))
  const secret = join(dir, 'tunnel.env')
  writeFileSync(secret, 'CLOUDFLARE_TUNNEL_TOKEN=file-token\n')
  const { ctx, disposers } = fakeContext()
  try {
    const provider = installCloudflare(ctx, {
      ingress: { enabled: true, host: '127.0.0.1', port: 51888 },
      cloudflare: {
        enabled: true,
        mode: 'named',
        binary: fake.path,
        token: '',
        tokenFile: secret,
        hostname: 'dsh.example.com',
        name: 'Named',
      },
    })
    const lines = await waitFor(() => (provider.lines().length === 1 ? provider.lines() : null))
    assert.ok(lines, 'named tunnel hostname was not published')
    assert.equal(lines[0].url, 'https://dsh.example.com')
    assert.ok(!JSON.stringify(provider.lines()).includes('file-token'))
  } finally {
    for (const dispose of disposers) dispose()
    fake.cleanup()
    rmSync(dir, { recursive: true, force: true })
  }
})
