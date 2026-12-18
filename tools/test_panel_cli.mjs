#!/usr/bin/env node
/**
 * Offline tests for tools/panel.mjs against a local fake panel server.
 *
 * Verifies command routing, JSON content-type on mutations, JSON output
 * (with qrSvg stripped), and that no device credentials are sent.
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import http from 'node:http'
import { promisify } from 'node:util'

const run = promisify(execFile)
const panel = new URL('./panel.mjs', import.meta.url).pathname
const deviceId = 'dev_0123456789abcdef'
const seen = []

const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => {
    seen.push({
      method: req.method,
      url: req.url,
      contentType: req.headers['content-type'] ?? '',
      body,
    })
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (req.headers['x-dsh-device-credential'] !== undefined || req.headers.authorization !== undefined) {
      send(400, { error: { code: 'bad-request', message: 'device credentials must not be sent' } })
    } else if (req.url === '/api/mobile-gateway/panel/status' && req.method === 'GET') {
      send(200, {
        ok: true,
        host: { instanceId: 'dev4001', name: 'WSL Dev' },
        service: { contract: '2026-12-12', version: '0.2.0', basePath: '/api/mobile/v1' },
        pairingUrls: ['http://127.0.0.1:51887'],
        lines: [],
        ingress: { enabled: false },
        cloudflare: { enabled: false },
        rtc: { enabled: true },
      })
    } else if (req.url === '/api/mobile-gateway/panel/pairing' && req.method === 'POST') {
      send(200, {
        ok: true,
        uri: 'dshpair://v1?data=stub',
        qrSvg: '<svg/>',
        expiresAt: 1_700_000_000_000,
        urls: ['http://127.0.0.1:51887'],
        instanceId: 'dev4001',
      })
    } else if (req.url === '/api/mobile-gateway/panel/devices' && req.method === 'GET') {
      send(200, {
        ok: true,
        scopes: ['viewer', 'operator', 'admin'],
        devices: [{ deviceId, name: 'Pixel', scope: 'operator', platform: 'android' }],
      })
    } else if (req.url === `/api/mobile-gateway/panel/devices/${deviceId}` && req.method === 'PATCH') {
      const patch = JSON.parse(body || '{}')
      send(200, { ok: true, device: { deviceId, name: patch.name ?? 'Pixel', scope: patch.scope ?? 'operator' } })
    } else if (req.url === `/api/mobile-gateway/panel/devices/${deviceId}` && req.method === 'DELETE') {
      send(200, { ok: true, removed: true, deviceId })
    } else {
      send(404, { error: { code: 'not-found', message: 'not found' } })
    }
  })
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const cli = (...args) => run(process.execPath, [panel, ...args], { timeout: 10_000 })

try {
  const status = await cli('status', '--base', base)
  assert.match(status.stdout, /host: dev4001 \(WSL Dev\)/)
  assert.match(status.stdout, /pairing urls: http:\/\/127\.0\.0\.1:51887/)

  const pair = await cli('pair', '--base', base)
  assert.equal(pair.stdout.split('\n')[0], 'dshpair://v1?data=stub')

  const pairJson = await cli('pair', '--base', base, '--json')
  const pairPayload = JSON.parse(pairJson.stdout)
  assert.equal(pairPayload.uri, 'dshpair://v1?data=stub')
  assert.equal('qrSvg' in pairPayload, false)

  const devices = await cli('devices', '--base', base)
  assert.match(devices.stdout, /dev_0123456789abcdef  operator  Pixel/)

  const renamed = await cli('rename', deviceId, '--name', 'Phone', '--base', base, '--json')
  assert.equal(JSON.parse(renamed.stdout).device.name, 'Phone')
  const scoped = await cli('scope', deviceId, '--scope', 'admin', '--base', base, '--json')
  assert.equal(JSON.parse(scoped.stdout).device.scope, 'admin')
  const revoked = await cli('revoke', deviceId, '--base', base, '--json')
  assert.equal(JSON.parse(revoked.stdout).removed, true)

  await assert.rejects(
    cli('rename', 'bad-id', '--name', 'X', '--base', base),
    (error) => error.code === 1 && /deviceId is required/.test(error.stderr),
  )

  const mutations = seen.filter((entry) => ['POST', 'PATCH'].includes(entry.method))
  assert.ok(mutations.length >= 3)
  for (const entry of mutations) {
    assert.match(entry.contentType, /^application\/json/)
  }
  assert.ok(seen.every((entry) => !entry.url.includes('/api/mobile/v1')))
  console.log('panel CLI tests passed')
} finally {
  server.close()
}
