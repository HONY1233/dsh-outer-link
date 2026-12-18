import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes, createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-transfer-'))
const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')
const { createTargetKeyProvider, classifyPreview, readPreview } = await import('../../lib/mobile-v1/workspace-transfer.js')

const BASE = '/api/mobile/v1'
const INSTANCE = 'tf1'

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

function mockRequest({ method = 'GET', url = '/', headers = {}, body = Buffer.alloc(0) } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3090', ...headers }
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroy = () => {}
  req.on = EventEmitter.prototype.on.bind(req)
  process.nextTick(() => {
    if (body.length > 0) req.emit('data', body)
    req.emit('end')
  })
  return req
}

const deviceCache = new Map()
function pairedDevice(scope = 'operator') {
  const cached = deviceCache.get(scope)
  if (cached && new DeviceStore().findByKeyId(cached.keyId)) return cached
  const dev = {
    deviceKey: randomBytes(32).toString('base64url'),
    keyId: randomBytes(8).toString('hex'),
    token: randomBytes(32).toString('base64url'),
  }
  new DeviceStore().create({ name: 'Pixel', keyId: dev.keyId, deviceKey: dev.deviceKey, credential: dev.token, scope })
  deviceCache.set(scope, dev)
  return dev
}

function signed(device, { method = 'GET', path, query = '', body }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  const rawBodyText = body === undefined ? '' : JSON.stringify(body)
  const bodyBytes = body === undefined
    ? Buffer.alloc(0)
    : Buffer.from(JSON.stringify({
      v: 2,
      c: e2ee.seal(keys.up, Buffer.from(rawBodyText, 'utf8'), e2ee.upAad(method, path)).toString('base64'),
    }), 'utf8')
  const canonical = e2ee.canonicalString({ method, path, query, ts, nonce, bodyBytes })
  return {
    keys,
    ts,
    nonce,
    request: {
      method,
      url: `${path}${query}`,
      headers: {
        'content-length': String(bodyBytes.length),
        'x-dsh-key-id': device.keyId,
        'x-dsh-ts': String(ts),
        'x-dsh-nonce': nonce,
        'x-dsh-sig': e2ee.sign(keys.sig, canonical),
        'x-dsh-device-credential': device.token,
      },
    },
    bodyBytes,
    path,
    method,
  }
}

function openResponse(sig, response) {
  const envelope = JSON.parse(response.body())
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  return JSON.parse(e2ee.open(sig.keys.down, sealed, e2ee.downAad(sig.method, sig.path, sig.ts, sig.nonce)).toString('utf8'))
}

function context(registry, services = {}) {
  const routes = []
  const ctx = {
    get(name) {
      if (name === 'workspaceRegistry') return registry
      return services[name] ?? null
    },
    effect(factory) { return factory() },
    on() { return true },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    webServer: {
      port: 3090,
      host: '127.0.0.1',
      register(route) { routes.push(route); return () => {} },
      registerUpgrade() { return () => {} },
    },
  }
  return { ctx, routes }
}

async function call(route, sig) {
  const res = mockResponse()
  await route.handler(mockRequest({
    method: sig.request.method,
    url: sig.request.url,
    headers: sig.request.headers,
    body: sig.bodyBytes,
  }), res)
  return res
}

test('targetKey is opaque, signed, workspace-bound and containment-checked', async () => {
  const provider = createTargetKeyProvider({ secret: 'test-secret' })
  const root = mkdtempSync(join(tmpdir(), 'dsh-tk-root-'))
  const outside = mkdtempSync(join(tmpdir(), 'dsh-tk-out-'))
  writeFileSync(join(root, 'a.txt'), 'inside')
  writeFileSync(join(outside, 'secret.txt'), 'outside')
  const token = provider.encode({ workspaceId: 'w1', path: 'a.txt' })
  assert.match(token, /^tk1\./)
  assert.ok(!token.includes(root))
  assert.deepEqual(provider.decode(token, 'w1'), { workspaceId: 'w1', path: 'a.txt' })
  assert.throws(() => provider.decode(token, 'w2'), /不属于/)
  assert.throws(() => provider.decode(`${token.slice(0, -1)}x`, 'w1'), /无效/)
  const resolved = await provider.resolve(token, 'w1', root)
  assert.equal(resolved.relativePath, 'a.txt')
  assert.match(await provider.fileUrl(token, 'w1', root), /^file:\/\//)
  assert.equal(await provider.contains(root, resolved.realPath), true)
  assert.equal(await provider.contains(root, join(outside, 'secret.txt')), false)
  symlinkSync(outside, join(root, 'escape'))
  const escape = provider.encode({ workspaceId: 'w1', path: 'escape/secret.txt' })
  await assert.rejects(() => provider.resolve(escape, 'w1', root), /工作区外/)
})

test('preview whitelist recognizes text, markdown and signature-based images/pdf', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from([1, 2, 3])])
  assert.deepEqual(classifyPreview({ name: 'blob', bytes: png }), { kind: 'image', mediaType: 'image/png' })
  assert.deepEqual(classifyPreview({ name: 'x.pdf', bytes: Buffer.from('%PDF-1.7') }), { kind: 'pdf', mediaType: 'application/pdf' })
  assert.deepEqual(classifyPreview({ name: 'readme.md', bytes: Buffer.from('# hi') }), { kind: 'markdown', mediaType: 'text/markdown' })
  assert.equal(classifyPreview({ name: 'blob.bin', bytes: Buffer.from([0x00, 0x01]) }), null)
  const dir = mkdtempSync(join(tmpdir(), 'dsh-preview-'))
  writeFileSync(join(dir, 'img'), png)
  const preview = await readPreview({ path: join(dir, 'img'), displayPath: 'img' })
  assert.equal(preview.ok, true)
  assert.equal(preview.preview.kind, 'image')
  assert.equal(preview.preview.encoding, 'base64')
  writeFileSync(join(dir, 'notes.md'), 'hello')
  const md = await readPreview({ path: join(dir, 'notes.md'), displayPath: 'notes.md' })
  assert.equal(md.preview.text, 'hello')
  writeFileSync(join(dir, 'raw.bin'), Buffer.from([0, 1]))
  assert.equal((await readPreview({ path: join(dir, 'raw.bin') })).status, 415)
})

test('workspace tree/preview use targetKey coordinates and attachSession is admin-gated', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-ws-tree-'))
  const outside = mkdtempSync(join(tmpdir(), 'dsh-ws-tree-out-'))
  writeFileSync(join(root, 'notes.md'), '# notes')
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'main.js'), 'console.log(1)')
  symlinkSync(outside, join(root, 'escape'))
  let attached = null
  const registry = {
    list: () => [{
      id: 'w1', title: 'Main', path: root, sessionIds: [],
      attachSession: async (sessionId) => { attached = sessionId },
    }],
  }
  const { ctx, routes } = context(registry)
  apply(ctx, { instanceId: INSTANCE, discovery: { enabled: false }, rtc: { enabled: false } })
  const workspaces = routes.find((r) => r.path === `${BASE}/workspaces`)

  const rootPath = `${BASE}/workspaces/w1/tree`
  const rootSig = signed(pairedDevice('viewer'), { path: rootPath })
  const rootRes = await call(workspaces, rootSig)
  assert.equal(rootRes.statusCode, 200)
  const tree = openResponse(rootSig, rootRes)
  assert.equal(tree.ok, true)
  assert.match(tree.targetKey, /^tk1\./)
  assert.ok(!JSON.stringify(tree).includes(root))
  assert.ok(tree.entries.some((e) => e.name === 'notes.md' && e.targetKey?.startsWith('tk1.')))

  const fileEntry = tree.entries.find((e) => e.name === 'notes.md')
  const previewPath = `${BASE}/workspaces/w1/preview`
  const previewSig = signed(pairedDevice('viewer'), { path: previewPath, query: `?targetKey=${encodeURIComponent(fileEntry.targetKey)}` })
  const previewRes = await call(workspaces, previewSig)
  assert.equal(previewRes.statusCode, 200)
  const preview = openResponse(previewSig, previewRes)
  assert.equal(preview.kind, 'markdown')
  assert.equal(preview.text, '# notes')
  assert.equal(preview.displayPath, 'notes.md')

  const escapeEntry = tree.entries.find((e) => e.name === 'escape')
  if (escapeEntry?.targetKey) {
    const escapeSig = signed(pairedDevice('viewer'), { path: previewPath, query: `?targetKey=${encodeURIComponent(escapeEntry.targetKey)}` })
    const escaped = await call(workspaces, escapeSig)
    assert.equal(escaped.statusCode, 403)
  }

  const attachPath = `${BASE}/workspaces/w1/attach`
  const viewerSig = signed(pairedDevice('viewer'), { method: 'POST', path: attachPath, body: { sessionId: 's1' } })
  assert.equal((await call(workspaces, viewerSig)).statusCode, 403)

  const adminSig = signed(pairedDevice('admin'), { method: 'POST', path: attachPath, body: { sessionId: 's1' } })
  const attachRes = await call(workspaces, adminSig)
  assert.equal(attachRes.statusCode, 200)
  assert.deepEqual(openResponse(adminSig, attachRes), { ok: true, workspaceId: 'w1', sessionId: 's1' })
  assert.equal(attached, 's1')
})

test('chunked upload verifies SHA-256, is idempotent, downloads chunks and cleans up on cancel', async () => {
  const { ctx, routes } = context(null)
  apply(ctx, { instanceId: INSTANCE, discovery: { enabled: false }, rtc: { enabled: false } })
  const files = routes.find((r) => r.path === `${BASE}/files`)
  assert.ok(files)
  const admin = pairedDevice('admin')
  const viewer = pairedDevice('viewer')
  const bytes = Buffer.concat([Buffer.alloc(256 * 1024, 97), Buffer.from('tail')])
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const uploadId = 'upload-1'

  const chunk0 = bytes.subarray(0, 256 * 1024)
  const firstSig = signed(admin, {
    method: 'POST',
    path: `${BASE}/files/chunks`,
    body: { uploadId, name: 'big.bin', totalBytes: bytes.length, sha256, index: 0, data: chunk0.toString('base64') },
  })
  const first = await call(files, firstSig)
  assert.equal(first.statusCode, 200)
  const firstBody = openResponse(firstSig, first)
  assert.equal(firstBody.received, 1)

  const dupSig = signed(admin, {
    method: 'POST',
    path: `${BASE}/files/chunks`,
    body: { uploadId, name: 'big.bin', totalBytes: bytes.length, sha256, index: 0, data: chunk0.toString('base64') },
  })
  const dupBody = openResponse(dupSig, await call(files, dupSig))
  assert.equal(dupBody.duplicate, true)
  assert.equal(dupBody.received, 1)

  const viewerSig = signed(viewer, {
    method: 'POST',
    path: `${BASE}/files/chunks`,
    body: { uploadId, name: 'big.bin', totalBytes: bytes.length, sha256, index: 0, data: chunk0.toString('base64') },
  })
  assert.equal((await call(files, viewerSig)).statusCode, 403)

  const lastSig = signed(admin, {
    method: 'POST',
    path: `${BASE}/files/chunks`,
    body: { uploadId, totalBytes: bytes.length, sha256, index: 1, data: bytes.subarray(256 * 1024).toString('base64') },
  })
  assert.equal((await call(files, lastSig)).statusCode, 200)

  const completeSig = signed(admin, { method: 'POST', path: `${BASE}/files/complete`, body: { uploadId, sha256 } })
  const completeRes = await call(files, completeSig)
  assert.equal(completeRes.statusCode, 200)
  const complete = openResponse(completeSig, completeRes)
  assert.equal(complete.sha256, sha256)
  assert.equal(complete.size, bytes.length)
  assert.match(complete.fileId, /^file_[0-9a-f]{24}$/)

  const replaySig = signed(admin, { method: 'POST', path: `${BASE}/files/complete`, body: { uploadId, sha256 } })
  const replayRes = await call(files, replaySig)
  assert.equal(replayRes.statusCode, 200)
  const replay = openResponse(replaySig, replayRes)
  assert.equal(replay.replayed, true)
  assert.equal(replay.fileId, complete.fileId)

  const chunkPath = `${BASE}/files/chunks/${complete.fileId}`
  const chunkSig = signed(viewer, { path: chunkPath, query: '?index=1' })
  const chunkRes = await call(files, chunkSig)
  assert.equal(chunkRes.statusCode, 200)
  const chunk = openResponse(chunkSig, chunkRes)
  assert.equal(chunk.index, 1)
  assert.equal(Buffer.from(chunk.data, 'base64').toString('utf8'), 'tail')

  const badUpload = 'upload-bad'
  const badSig = signed(admin, {
    method: 'POST',
    path: `${BASE}/files/chunks`,
    body: { uploadId: badUpload, totalBytes: 4, sha256: '0'.repeat(64), index: 0, data: Buffer.from('abcd').toString('base64') },
  })
  await call(files, badSig)
  const badCompleteSig = signed(admin, { method: 'POST', path: `${BASE}/files/complete`, body: { uploadId: badUpload } })
  const badComplete = await call(files, badCompleteSig)
  assert.equal(badComplete.statusCode, 400)

  const cancelUpload = 'upload-cancel'
  const c1 = signed(admin, {
    method: 'POST',
    path: `${BASE}/files/chunks`,
    body: { uploadId: cancelUpload, totalBytes: 32 * 1024, sha256: createHash('sha256').update(Buffer.alloc(32 * 1024)).digest('hex'), index: 0, data: Buffer.alloc(32 * 1024).toString('base64') },
  })
  await call(files, c1)
  const delSig = signed(admin, { method: 'DELETE', path: `${BASE}/files/chunks/${cancelUpload}`, query: `?uploadId=${cancelUpload}` })
  const delRes = await call(files, delSig)
  assert.equal(delRes.statusCode, 200)
  assert.equal(openResponse(delSig, delRes).cancelled, 'upload')
})


test('completed chunk transfer stages into a prompt attachment receipt by fileId', async () => {
  const seen = []
  const fileUploads = {
    async uploadStream(request) {
      seen.push(request)
      return { receiptId: 'r-file', file: { attachmentId: 'sha', name: request.name, bytes: request.data[0].length } }
    },
  }
  const { ctx, routes } = context(null, { fileUploads, sessionController: {} })
  apply(ctx, { instanceId: INSTANCE, discovery: { enabled: false }, rtc: { enabled: false } })
  const files = routes.find((r) => r.path === `${BASE}/files`)
  const sessions = routes.find((r) => r.path === `${BASE}/sessions`)
  const admin = pairedDevice('admin')
  const bytes = Buffer.from('chunked attachment body')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const uploadId = 'upload-stage'
  const chunkSig = signed(admin, {
    method: 'POST',
    path: `${BASE}/files/chunks`,
    body: { uploadId, name: 'notes.txt', totalBytes: bytes.length, sha256, index: 0, data: bytes.toString('base64') },
  })
  assert.equal((await call(files, chunkSig)).statusCode, 200)
  const completeSig = signed(admin, { method: 'POST', path: `${BASE}/files/complete`, body: { uploadId, sha256 } })
  const completeRes = await call(files, completeSig)
  const complete = openResponse(completeSig, completeRes)
  assert.match(complete.fileId, /^file_[0-9a-f]{24}$/)

  const stageSig = signed(admin, {
    method: 'POST',
    path: `${BASE}/sessions/s1/upload`,
    body: { fileId: complete.fileId, name: 'notes.txt' },
  })
  const stageRes = await call(sessions, stageSig)
  assert.equal(stageRes.statusCode, 200)
  const staged = openResponse(stageSig, stageRes)
  assert.equal(staged.receiptId, 'r-file')
  assert.equal(staged.file.name, 'notes.txt')
  assert.equal(Buffer.concat([...seen[0].data]).toString('utf8'), 'chunked attachment body')

  const missingSig = signed(admin, {
    method: 'POST',
    path: `${BASE}/sessions/s1/upload`,
    body: { fileId: 'file_000000000000000000000000' },
  })
  assert.equal((await call(sessions, missingSig)).statusCode, 404)
})
