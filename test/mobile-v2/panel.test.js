import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { saveConfig } = await import('../../lib/mobile-v2/config.js')
const { mountMobileV2 } = await import('../../lib/mobile-v2/index.js')

function fakeContext() {
  const routes = []
  const upgrades = []
  const disposers = []
  return {
    routes,
    upgrades,
    disposers,
    ctx: {
      logger: { info() {}, warn() {}, error() {} },
      on() { return () => true },
      effect(factory) { const dispose = factory(); disposers.push(dispose); return dispose },
      webServer: {
        port: 3090,
        host: '127.0.0.1',
        register(route) { routes.push(route); return () => {} },
        registerUpgrade(route) { upgrades.push(route); return () => {} },
      },
    },
  }
}

function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    writeHead(status, headers = {}) { this.statusCode = status; this.headers = headers },
    end(chunk) { if (chunk !== undefined) chunks.push(Buffer.from(chunk)) },
    body() { return Buffer.concat(chunks).toString('utf8') },
  }
}

test('pair panel serves local get requests with a fresh ticket and no secrets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mobile-v2-panel-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    saveConfig({
      enabled: true,
      instanceId: 'panel1',
      instanceName: 'Panel Host',
      discovery: { enabled: false },
      rtc: { enabled: false },
      cloudflare: { enabled: true, mode: 'named', token: 'cf-hidden-token', hostname: 'dsh.example.com' },
    }, { path: join(dir, 'mobile-v2.json') })
    const { ctx, routes } = fakeContext()
    const mounted = mountMobileV2(ctx, { webPort: 3090 })
    assert.ok(mounted)
    const panel = routes.find((route) => route.path === '/__mobile_v2/pair')
    assert.ok(panel)
    assert.equal(panel.kind, 'exact')
    assert.equal(panel.auth, 'anonymous')

    const res = mockResponse()
    const req = {
      method: 'GET',
      url: '/__mobile_v2/pair',
      headers: { host: '127.0.0.1:3090' },
      socket: { remoteAddress: '127.0.0.1' },
    }
    await panel.handler(req, res)
    assert.equal(res.statusCode, 200)
    assert.match(res.headers['Content-Type'], /text\/html/)
    assert.match(res.body(), /panel1/)
    assert.match(res.body(), /Panel Host/)
    assert.match(res.body(), /<svg/)
    assert.ok(!res.body().includes('cf-hidden-token'))
    assert.ok(!res.body().includes('X-Dsh-Device-Credential'))

    const forwarded = mockResponse()
    await panel.handler({
      method: 'GET',
      url: '/__mobile_v2/pair',
      headers: { host: '127.0.0.1:3090', 'x-dsh-via': 'lan' },
      socket: { remoteAddress: '127.0.0.1' },
    }, forwarded)
    assert.equal(forwarded.statusCode, 403)

    const remote = mockResponse()
    await panel.handler({
      method: 'GET',
      url: '/__mobile_v2/pair',
      headers: { host: '127.0.0.1:3090' },
      socket: { remoteAddress: '192.168.1.20' },
    }, remote)
    assert.equal(remote.statusCode, 403)

    const post = mockResponse()
    await panel.handler({
      method: 'POST',
      url: '/__mobile_v2/pair',
      headers: { host: '127.0.0.1:3090' },
      socket: { remoteAddress: '127.0.0.1' },
    }, post)
    assert.equal(post.statusCode, 405)
    assert.equal(post.headers.Allow, 'GET, HEAD')
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})
