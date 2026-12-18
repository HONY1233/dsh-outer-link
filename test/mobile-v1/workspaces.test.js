import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-gateway-workspaces-'))

const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')

const BASE = '/api/mobile/v1'
const INSTANCE = 'ws1'

function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    writeHead(status, headers) {
      this.statusCode = status
      Object.assign(this.headers, headers)
      this.headersSent = true
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(Buffer.from(chunk))
    },
    body() {
      return Buffer.concat(chunks).toString('utf8')
    },
  }
}

function mockRequest({ method = 'GET', url = '/', headers = {} } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3090', ...headers }
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroy = () => {}
  process.nextTick(() => req.emit('end'))
  return req
}

const pairedDeviceCache = new Map()
function pairedDevice(scope = 'viewer') {
  const cached = pairedDeviceCache.get(scope)
  if (cached && new DeviceStore().findByKeyId(cached.keyId)) return cached
  const deviceKey = randomBytes(32).toString('base64url')
  const keyId = randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('base64url')
  new DeviceStore().create({ name: 'Pixel', keyId, deviceKey, credential: token, scope })
  const device = { deviceKey, keyId, token }
  pairedDeviceCache.set(scope, device)
  return device
}

/** Build one signed v2 GET request, including a query string in canonical form. */
function signed(device, { path, query = '' }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  const canonical = e2ee.canonicalString({ method: 'GET', path, query, ts, nonce, bodyBytes: Buffer.alloc(0) })
  return {
    keys,
    ts,
    nonce,
    request: {
      method: 'GET',
      url: `${path}${query}`,
      headers: {
        'content-length': '0',
        'x-dsh-key-id': device.keyId,
        'x-dsh-ts': String(ts),
        'x-dsh-nonce': nonce,
        'x-dsh-sig': e2ee.sign(keys.sig, canonical),
        'x-dsh-device-credential': device.token,
      },
    },
  }
}

function openResponse(signature, path, response) {
  const envelope = JSON.parse(response.body())
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  return JSON.parse(e2ee.open(
    signature.keys.down,
    sealed,
    e2ee.downAad('GET', path, signature.ts, signature.nonce),
  ).toString('utf8'))
}

/** A workspace root with one text file, one directory, one binary file, and an outside link. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-ws-root-'))
  const outside = mkdtempSync(join(tmpdir(), 'dsh-ws-outside-'))
  writeFileSync(join(outside, 'secret.txt'), 'outside\n')
  writeFileSync(join(root, 'notes.md'), 'one\ntwo\nthree\nfour\n')
  writeFileSync(join(root, 'blob.bin'), Buffer.from([0x61, 0x00, 0x62]))
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'main.js'), 'console.log(1)\n')
  symlinkSync(outside, join(root, 'escape'))
  return { root, outside }
}

async function dispatch(registry, signature, { method = 'GET', path } = {}) {
  const routes = []
  const ctx = {
    get(name) {
      if (name === 'workspaceRegistry') return registry
      return undefined
    },
    effect(factory) {
      return factory()
    },
    on() {
      return () => true
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
  }
  apply(ctx, { instanceId: INSTANCE })
  const route = routes.find((item) => item.path === `${BASE}/workspaces`)
  const res = mockResponse()
  await route.handler(mockRequest({ method, url: signature.request.url, headers: signature.request.headers }), res)
  return { status: res.statusCode, response: res, signature, path: path ?? signature.request.url.split('?')[0] }
}

function registryWith(root) {
  return {
    list: () => [{
      id: 'ws-main',
      title: 'Main',
      path: root,
      sessionIds: ['s1', 's2'],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    }],
  }
}

test('lists registered workspaces without touching the filesystem', async () => {
  const { root } = fixture()
  const signature = signed(pairedDevice(), { path: `${BASE}/workspaces` })
  const { status, response } = await dispatch(registryWith(root), signature, { path: `${BASE}/workspaces` })
  assert.equal(status, 200)
  const body = openResponse(signature, `${BASE}/workspaces`, response)
  assert.match(body.items[0].targetKey, /^tk1\./)
  const { targetKey, ...row } = body.items[0]
  assert.deepEqual({ ...body, items: [row] }, {
    ok: true,
    items: [{
      workspaceId: 'ws-main',
      title: 'Main',
      path: root,
      sessionIds: ['s1', 's2'],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    }],
  })
})

test('lists directories before files with workspace-relative paths', async () => {
  const { root } = fixture()
  const path = `${BASE}/workspaces/ws-main/files`
  const signature = signed(pairedDevice(), { path, query: '?path=src' })
  const { status, response } = await dispatch(registryWith(root), signature, { path })
  assert.equal(status, 200)
  const body = openResponse(signature, path, response)
  assert.equal(body.path, 'src')
  assert.deepEqual(body.entries.map((entry) => [entry.name, entry.type]), [['main.js', 'file']])
  assert.equal(body.truncated, false)

  const topPath = `${BASE}/workspaces/ws-main/files`
  const topSignature = signed(pairedDevice(), { path: topPath })
  const top = await dispatch(registryWith(root), topSignature, { path: topPath })
  const topBody = openResponse(topSignature, topPath, top.response)
  assert.equal(topBody.path, '')
  assert.deepEqual(topBody.entries.map((entry) => [entry.name, entry.type]), [
    ['src', 'directory'],
    ['blob.bin', 'file'],
    ['escape', 'directory'],
    ['notes.md', 'file'],
  ])
})

test('reads one line window and reports EOF', async () => {
  const { root } = fixture()
  const path = `${BASE}/workspaces/ws-main/file`
  const signature = signed(pairedDevice(), { path, query: '?path=notes.md&offset=1&limit=2' })
  const { status, response } = await dispatch(registryWith(root), signature, { path })
  assert.equal(status, 200)
  assert.deepEqual(openResponse(signature, path, response), {
    ok: true,
    path: 'notes.md',
    offset: 1,
    text: 'two\nthree',
    lines: 2,
    eof: false,
    bytes: 10,
  })

  const tail = signed(pairedDevice(), { path, query: '?path=notes.md&offset=3' })
  const tailResult = await dispatch(registryWith(root), tail, { path })
  assert.deepEqual(openResponse(tail, path, tailResult.response), {
    ok: true,
    path: 'notes.md',
    offset: 3,
    text: 'four',
    lines: 1,
    eof: true,
    bytes: 5,
  })
})

test('refuses paths that leave the workspace through .. or a link', async () => {
  const { root, outside } = fixture()
  const path = `${BASE}/workspaces/ws-main/file`
  const dotdot = signed(pairedDevice(), { path, query: '?path=..%2Fetc%2Fpasswd' })
  assert.equal((await dispatch(registryWith(root), dotdot, { path })).status, 403)

  const link = signed(pairedDevice(), { path, query: '?path=escape%2Fsecret.txt' })
  assert.equal((await dispatch(registryWith(root), link, { path })).status, 403)

  const absolute = signed(pairedDevice(), { path, query: `?path=${encodeURIComponent(join(outside, 'secret.txt'))}` })
  assert.equal((await dispatch(registryWith(root), absolute, { path })).status, 403)
})

test('rejects binary files and unknown workspaces', async () => {
  const { root } = fixture()
  const path = `${BASE}/workspaces/ws-main/file`
  const binary = signed(pairedDevice(), { path, query: '?path=blob.bin' })
  assert.equal((await dispatch(registryWith(root), binary, { path })).status, 415)

  const missing = signed(pairedDevice(), { path: `${BASE}/workspaces/nope/files` })
  assert.equal((await dispatch(registryWith(root), missing, { path: `${BASE}/workspaces/nope/files` })).status, 404)
})

test('reports a missing registry instead of pretending it is empty', async () => {
  const signature = signed(pairedDevice(), { path: `${BASE}/workspaces` })
  const { status } = await dispatch(null, signature, { path: `${BASE}/workspaces` })
  assert.equal(status, 503)
})

test('rejects a zero line window instead of returning the whole file', async () => {
  const { root } = fixture()
  const path = `${BASE}/workspaces/ws-main/file`
  const signature = signed(pairedDevice('viewer'), { path, query: '?path=notes.md&limit=0' })
  const { status } = await dispatch(registryWith(root), signature, { path })
  assert.equal(status, 400)
})

/** A git workspace with one committed file, one dirty file and one untracked file. */
function gitFixture() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-ws-git-'))
  execFileSync('git', ['-C', root, 'init', '-q'])
  execFileSync('git', ['-C', root, 'checkout', '-q', '-b', 'main'])
  execFileSync('git', ['-C', root, 'config', 'user.email', 'test@example.com'])
  execFileSync('git', ['-C', root, 'config', 'user.name', 'Test'])
  writeFileSync(join(root, 'a.txt'), 'one\n')
  execFileSync('git', ['-C', root, 'add', 'a.txt'])
  execFileSync('git', ['-C', root, 'commit', '-q', '-m', 'initial'])
  writeFileSync(join(root, 'a.txt'), 'one\ntwo\n')
  writeFileSync(join(root, 'untracked.txt'), 'new\n')
  return root
}

test('reports git summary for a workspace repository', async () => {
  const root = gitFixture()
  const path = `${BASE}/workspaces/ws-main/git`
  const signature = signed(pairedDevice(), { path })
  const { status, response } = await dispatch(registryWith(root), signature, { path })
  assert.equal(status, 200)
  const body = openResponse(signature, path, response)
  assert.equal(body.isRepo, true)
  assert.equal(body.root, root)
  assert.equal(body.branch, 'main')
  assert.equal(body.detached, false)
  assert.match(body.head, /^[0-9a-f]{7}$/)
  assert.deepEqual(body.counts, { staged: 0, unstaged: 1, untracked: 1, conflicted: 0 })
})

test('reports a non-repository workspace without running git status', async () => {
  const { root } = fixture()
  const path = `${BASE}/workspaces/ws-main/git`
  const signature = signed(pairedDevice(), { path })
  const body = openResponse(signature, path, (await dispatch(registryWith(root), signature, { path })).response)
  assert.deepEqual(body, { ok: true, isRepo: false })
})

test('returns a bounded diff only inside the workspace', async () => {
  const root = gitFixture()
  const path = `${BASE}/workspaces/ws-main/git/diff`
  const signature = signed(pairedDevice(), { path, query: '?path=a.txt' })
  const { status, response } = await dispatch(registryWith(root), signature, { path })
  assert.equal(status, 200)
  const body = openResponse(signature, path, response)
  assert.equal(body.isRepo, true)
  assert.equal(body.path, 'a.txt')
  assert.match(body.text, /\+two/)
  assert.equal(body.truncated, false)

  const outside = signed(pairedDevice(), { path, query: '?path=../' })
  assert.equal((await dispatch(registryWith(root), outside, { path })).status, 403)
})

test('returns recent commits newest first', async () => {
  const root = gitFixture()
  const path = `${BASE}/workspaces/ws-main/git/log`
  const signature = signed(pairedDevice(), { path, query: '?limit=5' })
  const { status, response } = await dispatch(registryWith(root), signature, { path })
  assert.equal(status, 200)
  const body = openResponse(signature, path, response)
  assert.equal(body.isRepo, true)
  assert.equal(body.items.length, 1)
  assert.equal(body.items[0].subject, 'initial')
  assert.equal(body.items[0].author, 'Test')
  assert.match(body.items[0].shortHash, /^[0-9a-f]{7}$/)
})
