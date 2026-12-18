import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const root = mkdtempSync(join(tmpdir(), 'dsh-g2-flow-'))
const home = join(root, 'home')
mkdirSync(home, { recursive: true, mode: 0o700 })
process.env.DSH_HOME = home

const e2ee = (await import('../../lib/mobile-v1/vendor/e2ee.cjs')).default
const { parsePairingUri } = await import('../../lib/mobile-v1/pairing-contract.js')
const { claimPairing, issuePairing } = await import('../../lib/mobile-v1/pairing.js')
const { BOOTSTRAP_FAILURE_COPY } = await import('../../lib/mobile-v1/bootstrap.js')
const {
  createFileBootstrapRuntime,
  loadBootstrapState,
} = await import('../../lib/mobile-v1/bootstrap-runtime.js')
const { installLocalHostRoutes, createLocalHostSession } = await import('../../lib/mobile-v1/local-host.js')
const { DeviceStore, devicesPath } = await import('../../lib/mobile-v1/store.js')

const INSTANCE = 'g2inst01'
const LAUNCH_TOKEN = 'g2-launch-token-never-log'
const COOKIE_SECRET = 'g2-cookie-secret-never-log'

function fixture({ tamper = false, dir }) {
  const assetRoot = dir ?? mkdtempSync(join(tmpdir(), 'dsh-g2-assets-'))
  mkdirSync(assetRoot, { recursive: true, mode: 0o700 })
  const bytes = Buffer.from('#!/bin/sh\necho g2-bootstrap-ok\n', 'utf8')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const manifest = {
    schema: 1,
    version: '1.0.0',
    assets: [{
      name: 'dsh-mobile-cli',
      version: '1.0.0',
      os: 'linux',
      arch: 'x64',
      sha256,
      executable: true,
      readonly: true,
    }],
  }
  const manifestPath = join(assetRoot, 'cli-assets.json')
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  writeFileSync(join(assetRoot, 'dsh-mobile-cli'), tamper ? Buffer.from('tampered') : bytes)
  return { dir: assetRoot, manifestPath, bytes, sha256, cliAssetsHash: createHash('sha256').update(readFileSync(manifestPath)).digest('hex') }
}

function listen(server, port = 0) {
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server.address().port)))
}

function closeServer(server) {
  server.closeAllConnections?.()
  return new Promise((resolve) => server.close(resolve))
}

function tcpProbe(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    socket.setTimeout(1000)
    socket.once('connect', () => { socket.destroy(); resolve() })
    socket.once('timeout', () => { socket.destroy(); reject(new Error('probe timeout')) })
    socket.once('error', reject)
  })
}

test('install → bootstrap → QR scan → /connect → ready works without external accounts', async () => {
  const assets = fixture({ dir: join(root, 'assets') })
  const env = {
    DSH_HOME: home,
    DSH_CORDIS_CONFIG: join(root, 'cordis.yml'),
    DSH_SESSION_ROOT: join(root, 'sessions'),
    DSH_CWD: join(root, 'sessions'),
  }
  const targetDir = join(root, 'bootstrap')
  const statePath = join(root, 'state', 'bootstrap-state.json')
  let server
  let session
  let effects = []
  const runtime = createFileBootstrapRuntime({
    manifestPath: assets.manifestPath,
    assetsDir: assets.dir,
    targetDir,
    statePath,
    platform: 'linux',
    arch: 'x64',
    startSupervisor: async () => {
      const routes = []
      effects = []
      const ctx = {
        effect(factory) { const dispose = factory(); effects.push(dispose); return dispose },
        webServer: {
          register(route) { routes.push(route); return () => {} },
          registerUpgrade() { return () => {} },
        },
      }
      server = http.createServer((req, res) => {
        const pathname = new URL(req.url ?? '/', 'http://local.invalid').pathname
        const route = routes.find((item) => item.kind === 'exact' && item.path === pathname)
        if (!route) {
          res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: { code: 'not-found', message: 'not found', details: {} } }))
          return
        }
        Promise.resolve(route.handler(req, res)).catch(() => {
          if (!res.headersSent) res.writeHead(500)
          if (!res.writableEnded) res.end()
        })
      })
      const port = await listen(server, 0)
      const created = createLocalHostSession({
        env,
        instanceId: INSTANCE,
        authority: `http://127.0.0.1:${port}`,
        port,
        runtimeClosureHash: assets.cliAssetsHash,
        cliAssetsHash: assets.cliAssetsHash,
        releaseId: 'rel-g2-flow',
        launchToken: LAUNCH_TOKEN,
        cookieSecret: COOKIE_SECRET,
      })
      assert.equal(created.ok, true)
      session = created.session
      installLocalHostRoutes(ctx, session)
    },
    probePort: async () => {
      if (!session) throw new Error('supervisor did not start')
      await tcpProbe(session.launch.port)
    },
  })

  try {
    const bootstrapped = await runtime.run()
    assert.equal(bootstrapped.bootstrapState, 'ready')
    assert.equal(bootstrapped.bootstrapFailure, undefined)
    assert.equal(loadBootstrapState(statePath).bootstrapState, 'ready')
    assert.equal(statSync(statePath).mode & 0o777, 0o600)
    assert.equal(statSync(targetDir).mode & 0o777, 0o700)
    assert.equal(statSync(join(targetDir, 'bin', 'dsh-mobile-cli')).mode & 0o777, 0o500)

    // At least one stable local line, with no external account or process.
    const lines = session.lines()
    assert.ok(lines.length >= 1)
    assert.equal(lines[0].url, `http://127.0.0.1:${session.launch.port}`)
    assert.equal(lines[0].channel, 'lan')
    assert.equal(lines[0].source, 'host')
    assert.equal(lines[0].transport, 'http')

    // Generate the QR payload, decode it like the phone, and redeem one claim.
    const issued = issuePairing({
      instanceId: INSTANCE,
      urls: lines.map((line) => line.url),
      name: 'Local G2 Host',
    })
    assert.match(issued.uri, /^dshpair:\/\/v1\?data=/)
    assert.ok(!issued.uri.includes(LAUNCH_TOKEN))
    assert.ok(!issued.uri.includes(COOKIE_SECRET))
    const payload = parsePairingUri(issued.uri)
    assert.equal(payload.proto, 1)
    assert.equal(payload.instanceId, INSTANCE)
    assert.equal(payload.ticket, issued.ticket)
    assert.deepEqual(payload.urls, [`http://127.0.0.1:${session.launch.port}`])

    const deviceKey = randomBytes(32).toString('base64url')
    const keyId = randomBytes(8).toString('hex')
    const pairKey = e2ee.derivePairKey(Buffer.from(payload.ticket, 'base64url'), INSTANCE)
    const sealed = e2ee.seal(
      pairKey,
      Buffer.from(JSON.stringify({ deviceKey, keyId, device: { name: 'Pixel G2', platform: 'android' } }), 'utf8'),
      e2ee.pairAad(INSTANCE),
    ).toString('base64')
    const claimed = claimPairing({ instanceId: INSTANCE, sealed })
    assert.equal(claimed.ok, true)
    const claimBody = JSON.parse(e2ee.open(
      pairKey,
      Buffer.from(claimed.body.sealed, 'base64'),
      e2ee.pairAad(INSTANCE),
    ).toString('utf8'))
    assert.equal(claimBody.ok, true)
    assert.equal(claimBody.proto, 1)
    assert.equal(claimBody.instanceId, INSTANCE)
    assert.equal(typeof claimBody.token, 'string')
    assert.equal(claimBody.deviceId, claimed.device.deviceId)
    // Ticket is single-use.
    const replayClaim = claimPairing({ instanceId: INSTANCE, sealed })
    assert.equal(replayClaim.ok, false)
    assert.equal(replayClaim.code, 'pairing-retired')

    // Device store persisted the pairing encrypted at rest.
    const rawDevices = readFileSync(devicesPath(), 'utf8')
    assert.ok(!rawDevices.includes(deviceKey))
    assert.equal(new DeviceStore().findByKeyId(keyId).deviceId, claimed.device.deviceId)

    const base = `http://127.0.0.1:${session.launch.port}`
    const connect = await fetch(`${base}/connect?token=${encodeURIComponent(LAUNCH_TOKEN)}&interactions=none`, { redirect: 'manual' })
    assert.equal(connect.status, 302)
    assert.equal(connect.headers.get('location'), './api/remote.mux')
    assert.equal(connect.headers.get('cache-control'), 'no-store')
    const setCookie = connect.headers.get('set-cookie')
    assert.match(setCookie, /HttpOnly/)
    assert.match(setCookie, /SameSite=Strict/)
    assert.match(setCookie, /Path=\//)
    assert.match(setCookie, /Max-Age=2592000/)
    assert.doesNotMatch(setCookie, /Secure/)
    assert.ok(!setCookie.includes(LAUNCH_TOKEN))
    assert.ok(!(await connect.text()).includes(LAUNCH_TOKEN))
    const cookie = setCookie.split(';')[0]

    const wrongConnect = await fetch(`${base}/connect?token=wrong-token`, { redirect: 'manual' })
    assert.equal(wrongConnect.status, 401)
    const badDeclaration = await fetch(`${base}/connect?token=${encodeURIComponent(LAUNCH_TOKEN)}&interactions=maybe`, { redirect: 'manual' })
    assert.equal(badDeclaration.status, 400)
    assert.equal(session.host.operatorCount(), 1)

    const rpc = async (method) => {
      const response = await fetch(`${base}/api/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ type: 'client-request', rpcId: 'g2-rpc', method, payload: {} }),
      })
      return { status: response.status, body: await response.json() }
    }
    const described = await rpc('host.describe')
    assert.equal(described.status, 200)
    assert.equal(described.body.result.ok, true)
    assert.equal(described.body.result.value.ready, true)

    const renewed = session.host.renewSession({ headers: { cookie } })
    assert.equal(renewed.ok, true)
    assert.equal(session.host.operatorCount(), 1)
    const renewedCookie = renewed.setCookie.split(';')[0]
    const renewedResponse = await fetch(`${base}/api/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: renewedCookie },
      body: JSON.stringify({ type: 'client-request', rpcId: 'g2-rpc-2', method: 'host.describe', payload: {} }),
    })
    assert.equal(renewedResponse.status, 200)
    assert.equal((await renewedResponse.json()).result.ok, true)

    const downlink = await fetch(`${base}/api/events.host`, { headers: { cookie: renewedCookie } })
    assert.equal(downlink.status, 426)
    assert.equal((await downlink.json()).error.code, 'upgrade-required')
  } finally {
    for (const dispose of effects) {
      try { if (typeof dispose === 'function') dispose() } catch { /* ignore */ }
    }
    if (session) await session.close()
    if (server) await closeServer(server)
  }

  // Actionable failure classification for a tampered asset; retry recovers.
  const badAssets = fixture({ tamper: true, dir: join(root, 'assets-bad') })
  const badTarget = join(root, 'bootstrap-bad')
  const badState = join(root, 'state-bad', 'bootstrap-state.json')
  const badRuntime = createFileBootstrapRuntime({
    manifestPath: badAssets.manifestPath,
    assetsDir: badAssets.dir,
    targetDir: badTarget,
    statePath: badState,
    platform: 'linux',
    arch: 'x64',
    startSupervisor: async () => {},
  })
  const failed = await badRuntime.run()
  assert.equal(failed.bootstrapState, 'failed')
  assert.equal(failed.bootstrapFailure, 'CHECKSUM_MISMATCH')
  assert.equal(typeof BOOTSTRAP_FAILURE_COPY[failed.bootstrapFailure], 'string')
  assert.ok(BOOTSTRAP_FAILURE_COPY[failed.bootstrapFailure].length > 0)
  assert.equal(loadBootstrapState(badState).bootstrapFailure, 'CHECKSUM_MISMATCH')
  chmodSync(join(badAssets.dir, 'dsh-mobile-cli'), 0o600)
  writeFileSync(join(badAssets.dir, 'dsh-mobile-cli'), badAssets.bytes)
  const recovered = await badRuntime.retry()
  assert.equal(recovered.bootstrapState, 'ready')
  assert.equal(recovered.bootstrapFailure, undefined)
})
