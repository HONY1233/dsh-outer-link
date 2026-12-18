import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { cloudflaredArgs, ingressTarget, installCloudflare, parseQuickUrl } from '../../lib/mobile-v1/cloudflare.js'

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
    cloudflaredArgs('quick', { target: 'http://127.0.0.1:51887', edgeIpVersion: '6' }),
    ['tunnel', '--no-autoupdate', '--loglevel', 'info', '--edge-ip-version', '6', '--url', 'http://127.0.0.1:51887'],
  )
})


test('cloudflared targets the ingress bind address', () => {
  assert.equal(ingressTarget({ ingress: { host: '127.0.0.1', port: 51887 } }), 'http://127.0.0.1:51887')
  assert.equal(ingressTarget({ ingress: { host: '0.0.0.0', port: 51887 } }), 'http://127.0.0.1:51887')
  assert.equal(ingressTarget({ ingress: { host: '::', port: 51887 } }), 'http://[::1]:51887')
  assert.equal(ingressTarget({ ingress: { host: '100.64.1.9', port: 51887 } }), 'http://100.64.1.9:51887')
  assert.equal(ingressTarget({ ingress: { host: 'fd7a:115c:a1e0::1', port: 51887 } }), 'http://[fd7a:115c:a1e0::1]:51887')
})

test('quick tunnel is launched against a specific ingress bind address', { timeout: 10_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cf-'))
  const argsFile = join(dir, 'args.txt')
  const fake = script(`printf '%s\n' "$@" > '${argsFile}'; echo 'https://bind-test-1234.trycloudflare.com' >&2; exec sleep 30`)
  const { ctx, disposers } = fakeContext()
  const provider = installCloudflare(ctx, {
    ingress: { enabled: true, host: '100.64.1.9', port: 51887 },
    cloudflare: { enabled: true, mode: 'quick', binary: fake.path, token: '', hostname: '', name: '' },
  })
  const lines = await waitFor(() => (provider.lines().length === 1 ? provider.lines() : null))
  assert.ok(lines)
  const args = (await import('node:fs')).readFileSync(argsFile, 'utf8')
  assert.match(args, /http:\/\/100\.64\.1\.9:51887/)
  for (const dispose of disposers) dispose()
  fake.cleanup()
  rmSync(dir, { recursive: true, force: true })
})
