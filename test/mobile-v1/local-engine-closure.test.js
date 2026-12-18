import assert from 'node:assert/strict'
import { createHash, verify } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('../..', import.meta.url))

test('local engine rootfs manifest includes the full relative import closure', () => {
  const source = readFileSync(join(REPO, 'scripts/build-local-engine.mjs'), 'utf8')
  const block = source.match(/const ROOTFS_FILES = \[([\s\S]*?)\]/)
  assert.ok(block, 'ROOTFS_FILES block missing')
  const listed = new Set([...block[1].matchAll(/'([^']+)'/g)].map((match) => match[1]))
  assert.ok(listed.has('lib/mobile-v1/official.js'))
  const required = new Set()
  const queue = [...listed]
  while (queue.length > 0) {
    const rel = queue.pop()
    if (required.has(rel)) continue
    required.add(rel)
    const path = join(REPO, rel)
    assert.ok(existsSync(path), `rootfs file missing: ${rel}`)
    const text = readFileSync(path, 'utf8')
    for (const match of text.matchAll(/(?:from|import)\s+['"](\.[^'"]+)['"]/g)) {
      const resolved = relative(REPO, normalize(join(dirname(path), match[1])))
      if (!listed.has(resolved)) queue.push(resolved)
    }
  }
  const missing = [...required].filter((rel) => !listed.has(rel))
  assert.deepEqual(missing, [], `rootfs manifest is missing imported modules: ${missing.join(', ')}`)
  assert.ok(listed.has('lib/mobile-v1/official-rpc-map.js'))
})


test('built engine closure, companion signature and rootfs digest agree', () => {
  const assets = join(REPO, 'android/app/src/main/assets/local-engine')
  const closure = JSON.parse(readFileSync(join(assets, 'closure.json'), 'utf8'))
  const companion = JSON.parse(readFileSync(join(assets, 'companion.json'), 'utf8'))
  const bundle = readFileSync(join(assets, 'rootfs.bundle'))
  const digest = createHash('sha256').update(bundle).digest('hex')
  assert.equal(closure.rootfsBundle, 'local-engine/rootfs.bundle')
  assert.equal(closure.engineAar, 'local-engine/engine.aar')
  assert.equal(closure.companions.includes('local-engine/companion.json'), true)
  assert.equal(closure.nodeVersion, '24.22.1')
  assert.match(closure.releaseId, /^local-0\.5\.6-[0-9a-f]{12}$/)
  assert.match(closure.runtimeClosureHash, /^[0-9a-f]{64}$/)
  const payloadBytes = Buffer.from(companion.payloadBase64, 'base64')
  const payload = JSON.parse(payloadBytes.toString('utf8'))
  assert.equal(payload.releaseId, closure.releaseId)
  assert.equal(payload.runtimeClosureHash, closure.runtimeClosureHash)
  assert.equal(payload.rootfsBundleSha256, digest)
  assert.equal(payload.rootfsFileCount, closure.rootfsFileCount ?? payload.rootfsFileCount)
  assert.equal(payload.nodeVersion, closure.nodeVersion)
  assert.deepEqual(payload.abis, closure.abis)
  const key = companion.publicKeyPem
  assert.equal(verify('sha256', payloadBytes, key, Buffer.from(companion.signature, 'base64')), true)
  const tampered = Buffer.from(payloadBytes)
  tampered[0] = tampered[0] === 0x7b ? 0x5b : 0x7b
  assert.equal(verify('sha256', tampered, key, Buffer.from(companion.signature, 'base64')), false)
})
