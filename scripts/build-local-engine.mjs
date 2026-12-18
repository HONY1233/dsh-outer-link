#!/usr/bin/env node
/**
 * Stage the local Host edition engine closure (M4-01/M4-02).
 *
 * 1. Verify/fetch the pinned Node.js 24 mobile lite archive and extract only
 *    the declared ABIs' `libnode.so` into the Android engine module.
 * 2. Assemble a minimal rootfs from this repository's local Host v1 modules
 *    plus `ws`, compute its canonical closure hash, and zip it as
 *    `rootfs.bundle`.
 * 3. Generate a build-time self-signed companion (RSA/SHA-256) covering the
 *    closure hash and bundle digest, then write `closure.json`.
 *
 * The engine AAR is built separately by Gradle (`:engine:assembleRelease`).
 * This script never writes a launch token and never commits binaries.
 */
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { get as httpsGet } from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { hashRootfsTree } from '../lib/mobile-v1/local-engine-rootfs.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')

const NODE_ENGINE_RELEASE = 'v24.22.1-0'
const NODE_ENGINE_VERSION = '24.22.1'
const NODE_ARCHIVE_NAME = 'nodejs-mobile-android-lite-24.22.1-0.zip'
const NODE_ARCHIVE_SHA256 = '87ac319660b9dbff1c3a878d5dec2e15560a42f04d7660c8ddaf87c24627ac82'
const NODE_ARCHIVE_URL = process.env.DSH_LOCAL_ENGINE_ARCHIVE_URL
  ?? `https://github.com/fogtape/nodejs-mobile/releases/download/${NODE_ENGINE_RELEASE}/${NODE_ARCHIVE_NAME}`
const NODE_ARCHIVE_API_URL = `https://api.github.com/repos/fogtape/nodejs-mobile/releases/assets/666076247`
const SUPPORTED_ABIS = ['arm64-v8a', 'x86_64']
const PEER_RANGE = '^0.2.0-0 || ^0.3.0-alpha.1'
const ROOTFS_FILES = [
  'lib/mobile-v1/android-provider.js',
  'lib/mobile-v1/auth/official-cookie.js',
  'lib/mobile-v1/diagnostics.js',
  'lib/mobile-v1/local-edition.js',
  'lib/mobile-v1/local-engine-main.js',
  'lib/mobile-v1/local-engine.js',
  'lib/mobile-v1/local-host.js',
  'lib/mobile-v1/local-lifecycle.js',
  'lib/mobile-v1/multipart.js',
  'lib/mobile-v1/official-host.js',
  'lib/mobile-v1/official-rpc-map.js',
  'lib/mobile-v1/official.js',
  'lib/mobile-v1/redaction.js',
  'lib/mobile-v1/trust-fence.js',
]

function parseArgs(argv) {
  const args = {
    archive: null,
    abis: SUPPORTED_ABIS,
    jniOut: join(REPO, 'android/engine/src/main/jniLibs'),
    assetsOut: join(REPO, 'android/app/src/main/assets/local-engine'),
    releaseId: null,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (flag === '--archive') { args.archive = resolve(value); i += 1 }
    else if (flag === '--abis') { args.abis = value.split(',').map((s) => s.trim()).filter(Boolean); i += 1 }
    else if (flag === '--jni-out') { args.jniOut = resolve(value); i += 1 }
    else if (flag === '--assets-out') { args.assetsOut = resolve(value); i += 1 }
    else if (flag === '--release-id') { args.releaseId = value; i += 1 }
    else if (flag === '--help' || flag === '-h') {
      process.stdout.write('usage: node scripts/build-local-engine.mjs [--archive FILE] [--abis a,b] [--release-id ID]\n')
      process.exit(0)
    } else {
      throw new Error(`unknown option: ${flag}`)
    }
  }
  for (const abi of args.abis) {
    if (!SUPPORTED_ABIS.includes(abi)) throw new Error(`unsupported abi: ${abi}`)
  }
  return args
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function download(url, dest, redirects = 0) {
  return new Promise((resolvePromise, reject) => {
    const req = httpsGet(url, {
      headers: {
        'accept': 'application/octet-stream',
        'user-agent': 'dsh-mobile-local-engine-builder',
      },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 5) {
        res.resume()
        resolvePromise(download(new URL(res.headers.location, url).toString(), dest, redirects + 1))
        return
      }
      if (res.statusCode !== 200) {
        res.resume()
        reject(new Error(`download failed: HTTP ${res.statusCode}`))
        return
      }
      const out = createWriteStream(dest)
      res.pipe(out)
      out.on('finish', () => out.close(() => resolvePromise()))
      out.on('error', reject)
      res.on('error', reject)
    })
    req.on('error', reject)
    req.setTimeout(120_000, () => req.destroy(new Error('download timeout')))
  })
}

async function ensureArchive(explicit) {
  if (explicit) {
    const digest = sha256File(explicit)
    if (digest !== NODE_ARCHIVE_SHA256) {
      throw new Error(`Node engine archive SHA-256 mismatch: expected ${NODE_ARCHIVE_SHA256}, got ${digest}`)
    }
    return explicit
  }
  const cacheDir = join(REPO, 'android/.cache/local-engine')
  mkdirSync(cacheDir, { recursive: true })
  const cached = join(cacheDir, NODE_ARCHIVE_NAME)
  if (existsSync(cached) && sha256File(cached) === NODE_ARCHIVE_SHA256) return cached
  const temp = `${cached}.download`
  rmSync(temp, { force: true })
  let downloaded = false
  for (const url of [NODE_ARCHIVE_URL, NODE_ARCHIVE_API_URL]) {
    try {
      await download(url, temp)
      downloaded = true
      break
    } catch {
      rmSync(temp, { force: true })
    }
  }
  if (!downloaded) throw new Error('could not download pinned Node engine archive')
  const digest = sha256File(temp)
  if (digest !== NODE_ARCHIVE_SHA256) {
    rmSync(temp, { force: true })
    throw new Error(`Node engine archive SHA-256 mismatch: expected ${NODE_ARCHIVE_SHA256}, got ${digest}`)
  }
  copyFileSync(temp, cached)
  rmSync(temp, { force: true })
  return cached
}

function extractAbis(archive, abis, jniOut) {
  for (const abi of abis) {
    const target = join(jniOut, abi)
    mkdirSync(target, { recursive: true })
    const lib = join(target, 'libnode.so')
    const temp = `${lib}.extract`
    const script = 'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); z.extract(sys.argv[2], sys.argv[3])'
    const result = spawnSync('python3', ['-I', '-c', script, archive, `bin/${abi}/libnode.so`, temp], { encoding: 'utf8' })
    if (result.status !== 0) throw new Error(`failed to extract libnode.so for ${abi}: ${result.stderr || result.stdout}`)
    const extracted = join(temp, 'bin', abi, 'libnode.so')
    copyFileSync(extracted, lib)
    chmodSync(lib, 0o644)
    rmSync(temp, { recursive: true, force: true })
  }
}

function copyDependency(name, destRoot) {
  const source = realpathSync(join(REPO, 'node_modules', name))
  const dest = join(destRoot, 'node_modules', name)
  const copyTree = (src, dst) => {
    mkdirSync(dst, { recursive: true })
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      const from = join(src, entry.name)
      const to = join(dst, entry.name)
      if (entry.isDirectory()) copyTree(from, to)
      else if (entry.isFile()) copyFileSync(from, to)
    }
  }
  copyTree(source, dest)
}

function zipDirectory(sourceDir, bundlePath) {
  const script = [
    'import os, sys, zipfile',
    'root, out = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:',
    '  for base, dirs, files in os.walk(root):',
    '    dirs.sort(); files.sort()',
    '    for name in files:',
    '      full = os.path.join(base, name)',
    '      rel = os.path.relpath(full, root).replace(os.sep, "/")',
    '      info = zipfile.ZipInfo(rel, (1980, 1, 1, 0, 0, 0))',
    '      info.compress_type = zipfile.ZIP_DEFLATED',
    '      info.external_attr = 0o644 << 16',
    '      with open(full, "rb") as f: z.writestr(info, f.read())',
  ].join('\n')
  const result = spawnSync('python3', ['-I', '-c', script, sourceDir, bundlePath], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`failed to create rootfs bundle: ${result.stderr || result.stdout}`)
}

function stageRootfs(workspace, assetsOut) {
  const staged = mkdtempSync(join(tmpdir(), 'dsh-rootfs-'))
  try {
    for (const rel of ROOTFS_FILES) {
      const source = join(workspace, rel)
      if (!existsSync(source)) throw new Error(`missing rootfs source: ${rel}`)
      const dest = join(staged, rel)
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(source, dest)
    }
    writeFileSync(join(staged, 'main.js'), "import './lib/mobile-v1/local-engine-main.js'\n", 'utf8')
    writeFileSync(join(staged, 'package.json'), JSON.stringify({
      name: 'dsh-local-engine-rootfs',
      private: true,
      type: 'module',
      version: '0.5.6',
      dshLocalEngine: {
        engine: 'nodejs-mobile-android-lite',
        nodeVersion: NODE_ENGINE_VERSION,
        module: 'lib/mobile-v1/local-engine-main.js',
      },
    }, null, 2) + '\n', 'utf8')
    writeFileSync(join(staged, 'cordis.yml'), '# Bundled local Host edition profile (explicit DSH_CORDIS_CONFIG is still required).\n[]\n', 'utf8')
    copyDependency('ws', staged)
    mkdirSync(assetsOut, { recursive: true })
    const bundle = join(assetsOut, 'rootfs.bundle')
    zipDirectory(staged, bundle)
    const { hash } = hashRootfsTree(staged)
    return { hash, bundle, fileCount: hashRootfsTree(staged).files.length }
  } finally {
    rmSync(staged, { recursive: true, force: true })
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const workspace = REPO
  const archive = await ensureArchive(args.archive)
  extractAbis(archive, args.abis, args.jniOut)
  const { hash, bundle, fileCount } = stageRootfs(workspace, args.assetsOut)
  const releaseId = args.releaseId ?? `local-0.5.6-${hash.slice(0, 12)}`
  const bundleSha = sha256File(bundle)
  const payload = {
    schema: 1,
    releaseId,
    runtimeClosureHash: hash,
    rootfsBundleSha256: bundleSha,
    rootfsFileCount: fileCount,
    nodeVersion: NODE_ENGINE_VERSION,
    engine: 'nodejs-mobile-android-lite',
    abis: args.abis,
    peerRange: PEER_RANGE,
    cookieMaxAgeDays: 30,
  }
  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8')
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const signature = sign('sha256', payloadBytes, privateKey).toString('base64')
  const companion = {
    schema: 1,
    algorithm: 'RSASSA-PKCS1-v1_5-SHA256',
    payloadBase64: payloadBytes.toString('base64'),
    signature,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
  }
  writeFileSync(join(args.assetsOut, 'companion.json'), JSON.stringify(companion, null, 2) + '\n', 'utf8')
  const closure = {
    releaseId,
    runtimeClosureHash: hash,
    runtimeClosureAlgorithm: 'sha256-path-nul-sha256-hex-lf-v1',
    engineAar: 'local-engine/engine.aar',
    rootfsBundle: 'local-engine/rootfs.bundle',
    companions: ['local-engine/companion.json'],
    abis: args.abis,
    peerRange: PEER_RANGE,
    cookieMaxAgeDays: 30,
    nodeVersion: NODE_ENGINE_VERSION,
  }
  writeFileSync(join(args.assetsOut, 'closure.json'), JSON.stringify(closure, null, 2) + '\n', 'utf8')
  // Copy the bundled profile next to closure.json for the Android service to
  // stage into DSH_CORDIS_CONFIG on first launch.
  writeFileSync(join(args.assetsOut, 'cordis.yml'), '# Bundled local Host edition profile.\n[]\n', 'utf8')
  process.stdout.write(JSON.stringify({
    ok: true,
    nodeEngineRelease: NODE_ENGINE_RELEASE,
    nodeEngineVersion: NODE_ENGINE_VERSION,
    abis: args.abis,
    releaseId,
    runtimeClosureHash: hash,
    rootfsFileCount: fileCount,
    rootfsBundleSha256: bundleSha,
    assetsOut: relative(workspace, args.assetsOut).split(sep).join('/'),
    jniOut: relative(workspace, args.jniOut).split(sep).join('/'),
  }, null, 2) + '\n')
}

main().catch((error) => {
  process.stderr.write(`build-local-engine: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
