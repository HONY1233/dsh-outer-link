import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { ENGINE_ERROR_PREFIX, ENGINE_READY_PREFIX, parseEnginePort } from '../../lib/mobile-v1/local-engine.js'

const ENGINE_ENTRY = fileURLToPath(new URL('../../lib/mobile-v1/local-engine-main.js', import.meta.url))

function tempRoot() {
  return mkdtempSync(join(tmpdir(), 'dsh-local-engine-'))
}

function engineEnv(root, port) {
  return {
    DSH_HOME: join(root, 'home'),
    DSH_CORDIS_CONFIG: join(root, 'cordis.yml'),
    DSH_SESSION_ROOT: join(root, 'sessions'),
    DSH_ENGINE_PORT: String(port),
    DSH_INSTANCE_ID: 'local-engine-test',
    DSH_RUNTIME_CLOSURE_HASH: 'a'.repeat(64),
    DSH_RELEASE_ID: 'rel-local-1',
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

function waitForLine(stream, prefix, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let buffer = ''
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`timed out waiting for ${prefix}`))
    }, timeoutMs)
    const onData = (chunk) => {
      buffer += chunk.toString('utf8')
      const index = buffer.indexOf('\n')
      if (index === -1) return
      const line = buffer.slice(0, index).replace(/\r$/, '')
      if (!line.startsWith(prefix)) return
      cleanup()
      resolve(line)
    }
    const onEnd = () => {
      cleanup()
      reject(new Error(`stream ended before ${prefix}`))
    }
    const cleanup = () => {
      clearTimeout(timer)
      stream.off('data', onData)
      stream.off('end', onEnd)
    }
    stream.on('data', onData)
    stream.on('end', onEnd)
  })
}

function request(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers,
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

test('engine port parser is strict', () => {
  assert.equal(parseEnginePort('43123'), 43123)
  assert.equal(parseEnginePort(43123), 43123)
  assert.equal(parseEnginePort('0'), null)
  assert.equal(parseEnginePort('70000'), null)
  assert.equal(parseEnginePort('abc'), null)
  assert.equal(parseEnginePort(''), null)
})

test('engine CLI fails closed without explicit environment and never prints a token', async () => {
  const root = tempRoot()
  const port = await freePort()
  const env = engineEnv(root, port)
  delete env.DSH_SESSION_ROOT
  const child = spawn(process.execPath, [ENGINE_ENTRY], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8') })
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
  const code = await new Promise((resolve) => child.on('exit', resolve))
  assert.equal(code, 1)
  assert.equal(stdout.includes(ENGINE_READY_PREFIX), false)
  assert.ok(stderr.startsWith(ENGINE_ERROR_PREFIX))
  const error = JSON.parse(stderr.slice(ENGINE_ERROR_PREFIX.length).trim())
  assert.equal(error.code, 'local-config-missing')
  assert.equal(/launchToken|token/i.test(stderr), false)
})

test('engine emits launch token on stdout, consumes exchange once and guards official API with cookie', async () => {
  const root = tempRoot()
  const port = await freePort()
  const child = spawn(process.execPath, [ENGINE_ENTRY], {
    env: engineEnv(root, port),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
  const line = await waitForLine(child.stdout, ENGINE_READY_PREFIX)
  const ready = JSON.parse(line.slice(ENGINE_READY_PREFIX.length))
  assert.equal(ready.type, 'dsh-engine-ready')
  assert.equal(ready.protocol, 1)
  assert.equal(ready.port, port)
  assert.equal(typeof ready.launchToken, 'string')
  assert.ok(ready.launchToken.length >= 32)
  assert.equal(stderr.includes(ready.launchToken), false)

  const health = await request(port, { path: '/api/mobile/v1/health' })
  assert.equal(health.status, 200)
  assert.equal(JSON.parse(health.body).service, 'dsh-mobile-local')
  const caps = await request(port, { path: '/api/mobile/v1/capabilities' })
  assert.equal(caps.status, 200)
  const capability = JSON.parse(caps.body)
  assert.equal(capability.edition, 'local')
  assert.deepEqual(capability.features, [])
  assert.equal(capability.sandboxProviderState, 'absent')
  assert.equal(capability.linesRevision, 1)
  assert.equal(capability.host.instanceId, 'local-engine-test')
  assert.deepEqual(capability.lines.map((item) => item.url), [`http://127.0.0.1:${port}`])
  assert.equal(caps.body.includes(ready.launchToken), false)
  assert.equal(/launchToken|cookie/i.test(caps.body), false)
  const untrustedHost = await request(port, {
    path: '/api/mobile/v1/capabilities',
    headers: { host: 'evil.test' },
  })
  assert.equal(untrustedHost.status, 403)
  assert.equal(JSON.parse(untrustedHost.body).error.code, 'FORBIDDEN_ORIGIN')

  const invalidConnect = await request(port, { path: `/connect?token=${encodeURIComponent(ready.launchToken)}&interactions=maybe` })
  assert.equal(invalidConnect.status, 400)

  const exchange = await request(port, { path: `/?token=${encodeURIComponent(ready.launchToken)}` })
  assert.equal(exchange.status, 303)
  assert.equal(exchange.headers.location, './')
  const setCookie = exchange.headers['set-cookie']
  assert.ok(Array.isArray(setCookie) && setCookie.length === 1)
  assert.match(setCookie[0], /HttpOnly/)
  assert.match(setCookie[0], /SameSite=Strict/)
  const cookie = setCookie[0].split(';')[0]

  const replay = await request(port, { path: `/?token=${encodeURIComponent(ready.launchToken)}` })
  assert.equal(replay.status, 401)
  const consumedConnect = await request(port, { path: `/connect?token=${encodeURIComponent(ready.launchToken)}` })
  assert.equal(consumedConnect.status, 401)

  const envelope = JSON.stringify({ type: 'client-request', rpcId: 'r1', method: 'host.describe', payload: {} })
  const noCookie = await request(port, {
    method: 'POST',
    path: '/api/',
    headers: { 'content-type': 'application/json' },
    body: envelope,
  })
  assert.equal(noCookie.status, 401)

  const withCookie = await request(port, {
    method: 'POST',
    path: '/api/',
    headers: { 'content-type': 'application/json', cookie },
    body: envelope,
  })
  assert.equal(withCookie.status, 200)
  const parsed = JSON.parse(withCookie.body)
  assert.equal(parsed.result.ok, true)

  const downlink = await request(port, { path: '/api/events.host', headers: { cookie } })
  assert.equal(downlink.status, 426)

  child.kill('SIGTERM')
  const code = await new Promise((resolve) => child.on('exit', resolve))
  assert.equal(code, 0)
  assert.equal(stderr.includes(ready.launchToken), false)
})


test('engine serves /connect once and accepts the resulting API cookie on official API', async () => {
  const root = tempRoot()
  const port = await freePort()
  const child = spawn(process.execPath, [ENGINE_ENTRY], {
    env: engineEnv(root, port),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
  const line = await waitForLine(child.stdout, ENGINE_READY_PREFIX)
  const ready = JSON.parse(line.slice(ENGINE_READY_PREFIX.length))
  try {
    const connect = await request(port, { path: `/connect?token=${encodeURIComponent(ready.launchToken)}` })
    assert.equal(connect.status, 302)
    assert.equal(connect.headers.location, './api/remote.mux')
    const setCookie = connect.headers['set-cookie']
    assert.ok(Array.isArray(setCookie) && setCookie.length === 1)
    const cookie = setCookie[0].split(';')[0]

    const replay = await request(port, { path: `/connect?token=${encodeURIComponent(ready.launchToken)}` })
    assert.equal(replay.status, 401)

    const envelope = JSON.stringify({ type: 'client-request', rpcId: 'r1', method: 'host.describe', payload: {} })
    const withCookie = await request(port, {
      method: 'POST',
      path: '/api/',
      headers: { 'content-type': 'application/json', cookie },
      body: envelope,
    })
    assert.equal(withCookie.status, 200)
    const parsed = JSON.parse(withCookie.body)
    assert.equal(parsed.result.ok, true)

    const downlink = await request(port, { path: '/api/events.mux', headers: { cookie } })
    assert.equal(downlink.status, 426)
  } finally {
    child.kill('SIGTERM')
  }
  const code = await new Promise((resolve) => child.on('exit', resolve))
  assert.equal(code, 0)
  assert.equal(stderr.includes(ready.launchToken), false)
})
