/**
 * File-backed bootstrap verification/deployment runtime (M2-08).
 *
 * Extends the pure bootstrap controller with safe filesystem operations:
 * manifest verification without executing binaries, owner-only directory/file
 * modes (0700/0600, executable 0700, readonly 0400/0500), atomic deployment,
 * and persisted read-only bootstrap state. It never downloads or executes
 * unverified assets and never writes system PATH/global configuration.
 * @module dsh-mobile-v1/bootstrap-runtime
 */
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import {
  computeCliAssetsHash,
  selectAsset,
  validateCliAssets,
  verifyAssetDigest,
} from './bootstrap-assets.js'
import { createBootstrapController, verifyBootstrapBytes } from './bootstrap.js'
import { createDiagnosticLog } from './log-policy.js'

/** Read and validate a `cli-assets.json` manifest from disk. */
export function loadCliAssetsManifest(manifestPath) {
  if (typeof manifestPath !== 'string' || manifestPath === '') throw new Error('dsh-mobile-v1: manifestPath required')
  const bytes = readFileSync(manifestPath)
  let raw
  try {
    raw = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new Error('dsh-mobile-v1: cli-assets manifest is not valid JSON')
  }
  const manifest = validateCliAssets(raw)
  return { manifest, hash: computeCliAssetsHash(bytes), bytes }
}

function safeAssetPath(assetsDir, name) {
  if (typeof name !== 'string' || name === '' || basename(name) !== name || name.includes('..') || name.includes('/') || name.includes('\\')) {
    throw new Error('dsh-mobile-v1: unsafe cli asset name')
  }
  return join(assetsDir, name)
}

/**
 * Verify the manifest's selected asset against its digest and platform.
 * Never executes the asset and never returns its bytes or path.
 * @param {{
 *   manifestPath: string,
 *   assetsDir: string,
 *   platform?: string,
 *   arch?: string,
 *   name?: string,
 * }} input - verification facts.
 * @returns {{ ok: true, cliAssetsHash: string, asset: { name: string, version: string, os: string, arch: string, executable: boolean, readonly: boolean }, checks: object[] } | { ok: false, code: string, checks: object[] }} verification outcome.
 */
export function verifyBootstrapDeployment(input) {
  if (!input || typeof input !== 'object') throw new TypeError('dsh-mobile-v1: deploy verification input required')
  const platform = input.platform ?? process.platform
  const arch = input.arch ?? process.arch
  let loaded
  try {
    loaded = loadCliAssetsManifest(input.manifestPath)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return { ok: false, code: 'ASSET_MISSING', checks: [] }
    return { ok: false, code: 'ASSET_MISSING', checks: [] }
  }
  const selected = selectAsset(loaded.manifest.assets, platform, arch, input.name)
  if (!selected.ok) return { ok: false, code: selected.code, checks: [] }
  let bytes
  try {
    bytes = readFileSync(safeAssetPath(input.assetsDir ?? dirname(input.manifestPath), selected.asset.name))
  } catch {
    return { ok: false, code: 'ASSET_MISSING', checks: [{ name: selected.asset.name, os: selected.asset.os, arch: selected.asset.arch, sha256Match: false }] }
  }
  const digest = verifyAssetDigest(bytes, selected.asset.sha256)
  const check = {
    name: selected.asset.name,
    version: selected.asset.version,
    os: selected.asset.os,
    arch: selected.asset.arch,
    executable: selected.asset.executable,
    readonly: selected.asset.readonly,
    sha256Match: digest.ok === true,
  }
  if (!digest.ok) return { ok: false, code: 'CHECKSUM_MISMATCH', checks: [check] }
  const { sha256: _sha256, ...safeAsset } = selected.asset
  return { ok: true, cliAssetsHash: loaded.hash, asset: safeAsset, checks: [check] }
}

function writeAtomicOwnerOnly(path, data, mode) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, data, { mode })
  renameSync(tmp, path)
  chmodSync(path, mode)
}

/**
 * Deploy verified assets into an owner-only directory tree without executing
 * them. Verification is repeated immediately before each file is written.
 * @param {{
 *   manifestPath: string,
 *   assetsDir: string,
 *   targetDir: string,
 *   platform?: string,
 *   arch?: string,
 *   name?: string,
 * }} input - deployment facts.
 * @returns {{ ok: true, cliAssetsHash: string, deployed: object } | { ok: false, code: string, checks: object[] }} result.
 */
export function deployBootstrapAssets(input) {
  if (!input || typeof input.targetDir !== 'string' || input.targetDir === '') {
    throw new TypeError('dsh-mobile-v1: deploy targetDir required')
  }
  const verified = verifyBootstrapDeployment(input)
  if (!verified.ok) return verified
  const loaded = loadCliAssetsManifest(input.manifestPath)
  const selectName = input.name
  const selected = selectAsset(loaded.manifest.assets, input.platform ?? process.platform, input.arch ?? process.arch, selectName)
  if (!selected.ok) return { ok: false, code: selected.code, checks: [] }
  const bytes = readFileSync(safeAssetPath(input.assetsDir ?? dirname(input.manifestPath), selected.asset.name))
  const digest = verifyBootstrapBytes(bytes, selected.asset.sha256)
  if (!digest.ok) return { ok: false, code: digest.code, checks: verified.checks }
  mkdirSync(input.targetDir, { recursive: true, mode: 0o700 })
  chmodSync(input.targetDir, 0o700)
  const binDir = join(input.targetDir, 'bin')
  mkdirSync(binDir, { recursive: true, mode: 0o700 })
  chmodSync(binDir, 0o700)
  const target = join(binDir, selected.asset.name)
  const mode = selected.asset.readonly ? (selected.asset.executable ? 0o500 : 0o400) : (selected.asset.executable ? 0o700 : 0o600)
  writeAtomicOwnerOnly(target, bytes, mode)
  const deployedFile = join(input.targetDir, 'deployed.json')
  const record = {
    schema: 1,
    cliAssetsHash: loaded.hash,
    manifestVersion: loaded.manifest.version,
    deployed: [{
      name: selected.asset.name,
      version: selected.asset.version,
      os: selected.asset.os,
      arch: selected.asset.arch,
      sha256: selected.asset.sha256,
      mode: mode.toString(8),
    }],
  }
  writeAtomicOwnerOnly(deployedFile, Buffer.from(`${JSON.stringify(record, null, 2)}\n`, 'utf8'), 0o600)
  return { ok: true, cliAssetsHash: loaded.hash, deployed: record.deployed[0] }
}

const RESTORE_FILE_MODES = new Set([0o400, 0o500, 0o600, 0o700])

function loadDeployedTree(dir) {
  if (typeof dir !== 'string' || dir === '') return { ok: false, code: 'ASSET_MISSING' }
  let record
  try {
    record = JSON.parse(readFileSync(join(dir, 'deployed.json'), 'utf8'))
  } catch {
    return { ok: false, code: 'ASSET_MISSING' }
  }
  if (!record || typeof record !== 'object' || record.schema !== 1 ||
      typeof record.cliAssetsHash !== 'string' || !/^[0-9a-f]{64}$/i.test(record.cliAssetsHash) ||
      !Array.isArray(record.deployed) || record.deployed.length === 0
  ) {
    return { ok: false, code: 'CHECKSUM_MISMATCH' }
  }
  const files = []
  for (const row of record.deployed) {
    if (!row || typeof row.name !== 'string' || row.name === '' || basename(row.name) !== row.name ||
        row.name.includes('..') || row.name.includes('/') || row.name.includes('\\') ||
        typeof row.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(row.sha256) ||
        typeof row.mode !== 'string' || !/^[0-7]{3,4}$/.test(row.mode)
    ) {
      return { ok: false, code: 'CHECKSUM_MISMATCH' }
    }
    const mode = Number.parseInt(row.mode, 8)
    if (!RESTORE_FILE_MODES.has(mode)) return { ok: false, code: 'CHECKSUM_MISMATCH' }
    const path = join(dir, 'bin', row.name)
    let info
    try {
      info = statSync(path)
    } catch {
      return { ok: false, code: 'ASSET_MISSING' }
    }
    if (!info.isFile()) return { ok: false, code: 'ASSET_MISSING' }
    const bytes = readFileSync(path)
    const digest = verifyBootstrapBytes(bytes, row.sha256)
    if (!digest.ok) return { ok: false, code: digest.code }
    files.push({ name: row.name, bytes, mode, sha256: row.sha256 })
  }
  return {
    ok: true,
    cliAssetsHash: record.cliAssetsHash,
    deployedText: readFileSync(join(dir, 'deployed.json')),
    files,
  }
}

function writeOwnerOnlyTree(stageDir, tree) {
  mkdirSync(stageDir, { recursive: true, mode: 0o700 })
  chmodSync(stageDir, 0o700)
  const binDir = join(stageDir, 'bin')
  mkdirSync(binDir, { recursive: true, mode: 0o700 })
  chmodSync(binDir, 0o700)
  for (const file of tree.files) {
    writeAtomicOwnerOnly(join(binDir, file.name), file.bytes, file.mode)
  }
  writeAtomicOwnerOnly(join(stageDir, 'deployed.json'), tree.deployedText, 0o600)
}

function swapDirectory(stageDir, destinationDir) {
  const parent = dirname(destinationDir)
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  const backup = `${destinationDir}.old-${process.pid}-${randomBytes(4).toString('hex')}`
  const hadOld = existsSync(destinationDir)
  if (hadOld) renameSync(destinationDir, backup)
  try {
    renameSync(stageDir, destinationDir)
  } catch (error) {
    if (hadOld) {
      try { renameSync(backup, destinationDir) } catch { /* restore best effort */ }
    }
    throw error
  }
  if (hadOld) rmSync(backup, { recursive: true, force: true })
}

/**
 * Snapshot one verified deployed tree (including `deployed.json` and owner-only
 * file modes) so a failed upgrade can restore the previous releaseId wholesale.
 * @param {{ targetDir: string, snapshotDir: string }} input - source and snapshot paths.
 * @returns {{ ok: true, cliAssetsHash: string, files: string[] } | { ok: false, code: string }} result.
 */
export function snapshotBootstrapAssets(input) {
  if (!input || typeof input.targetDir !== 'string' || typeof input.snapshotDir !== 'string' ||
      input.targetDir === '' || input.snapshotDir === '' ||
      resolve(input.targetDir) === resolve(input.snapshotDir)
  ) {
    throw new TypeError('dsh-mobile-v1: snapshot targetDir and snapshotDir must be distinct')
  }
  const tree = loadDeployedTree(input.targetDir)
  if (!tree.ok) return tree
  const stage = `${input.snapshotDir}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    writeOwnerOnlyTree(stage, tree)
    swapDirectory(stage, input.snapshotDir)
  } catch {
    rmSync(stage, { recursive: true, force: true })
    return { ok: false, code: 'ASSET_MISSING' }
  }
  return { ok: true, cliAssetsHash: tree.cliAssetsHash, files: tree.files.map((file) => file.name) }
}

/**
 * Restore a verified snapshot wholesale into `targetDir` with owner-only
 * permissions (0700 directories, recorded file modes, 0600 deployed.json).
 * Missing or tampered snapshots fail closed and leave the current target
 * untouched.
 * @param {{ snapshotDir: string, targetDir: string }} input - snapshot and destination paths.
 * @returns {{ ok: true, cliAssetsHash: string, files: string[] } | { ok: false, code: string }} result.
 */
export function restoreBootstrapAssets(input) {
  if (!input || typeof input.snapshotDir !== 'string' || typeof input.targetDir !== 'string' ||
      input.snapshotDir === '' || input.targetDir === '' ||
      resolve(input.snapshotDir) === resolve(input.targetDir)
  ) {
    throw new TypeError('dsh-mobile-v1: restore snapshotDir and targetDir must be distinct')
  }
  const tree = loadDeployedTree(input.snapshotDir)
  if (!tree.ok) return tree
  const stage = `${input.targetDir}.restore-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    writeOwnerOnlyTree(stage, tree)
    swapDirectory(stage, input.targetDir)
  } catch {
    rmSync(stage, { recursive: true, force: true })
    return { ok: false, code: 'ASSET_MISSING' }
  }
  return { ok: true, cliAssetsHash: tree.cliAssetsHash, files: tree.files.map((file) => file.name) }
}

/**
 * Load persisted bootstrap state; malformed state is reported as failed,
 * never silently treated as ready.
 * @param {string} statePath - state file path.
 * @returns {{ bootstrapState: string, bootstrapFailure?: string, cliAssetsHash?: string, attempts: number }} state.
 */
export function loadBootstrapState(statePath) {
  if (!existsSync(statePath)) return { bootstrapState: 'absent', attempts: 0 }
  try {
    const raw = JSON.parse(readFileSync(statePath, 'utf8'))
    if (!raw || typeof raw !== 'object' || raw.schema !== 1) throw new Error('malformed')
    const states = ['absent', 'deploying', 'ready', 'failed']
    const state = states.includes(raw.bootstrapState) ? raw.bootstrapState : 'failed'
    const attempts = Number.isSafeInteger(raw.attempts) && raw.attempts >= 0 ? raw.attempts : 0
    const output = { bootstrapState: state, attempts }
    if (state === 'failed') output.bootstrapFailure = typeof raw.bootstrapFailure === 'string' ? raw.bootstrapFailure : 'SUPERVISOR_FAILED'
    if (typeof raw.cliAssetsHash === 'string') output.cliAssetsHash = raw.cliAssetsHash.slice(0, 32)
    return output
  } catch {
    return { bootstrapState: 'failed', bootstrapFailure: 'CHECKSUM_MISMATCH', attempts: 0 }
  }
}

/**
 * Persist bootstrap state atomically with 0600 permissions.
 * @param {string} statePath - destination path.
 * @param {object} state - controller state snapshot.
 * @returns {void}
 */
export function saveBootstrapState(statePath, state) {
  const record = {
    schema: 1,
    bootstrapState: state.bootstrapState,
    ...(state.bootstrapFailure === undefined ? {} : { bootstrapFailure: state.bootstrapFailure }),
    ...(typeof state.cliAssetsHash === 'string' ? { cliAssetsHash: state.cliAssetsHash.slice(0, 32) } : {}),
    attempts: Number.isSafeInteger(state.attempts) ? state.attempts : 0,
    updatedAt: Date.now(),
  }
  writeAtomicOwnerOnly(statePath, Buffer.from(`${JSON.stringify(record, null, 2)}\n`, 'utf8'), 0o600)
}

/**
 * Create a file-backed bootstrap controller. Without an injected supervisor it
 * honestly fails with `SUPERVISOR_FAILED` instead of pretending to be ready.
 * @param {{
 *   manifestPath: string,
 *   assetsDir?: string,
 *   targetDir?: string,
 *   statePath?: string,
 *   platform?: string,
 *   arch?: string,
 *   name?: string,
 *   startSupervisor?: () => Promise<void|boolean>,
 *   probePort?: () => Promise<void|boolean>,
 *   isInstalled?: () => boolean|Promise<boolean>,
 *   onChange?: (state: object) => void,
 *   diagnosticLog?: ReturnType<typeof createDiagnosticLog>,
 * }} options - runtime options.
 * @returns {{ controller: ReturnType<typeof createBootstrapController>, state: Function, run: Function, retry: Function }} runtime.
 */
export function createFileBootstrapRuntime(options = {}) {
  const manifestPath = options.manifestPath
  const assetsDir = options.assetsDir ?? dirname(manifestPath)
  const targetDir = options.targetDir ?? join(dirname(manifestPath), '..')
  const statePath = options.statePath ?? null
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const startSupervisor = typeof options.startSupervisor === 'function'
    ? options.startSupervisor
    : async () => { const error = new Error('supervisor unavailable'); error.code = 'SUPERVISOR_FAILED'; throw error }
  const probePort = typeof options.probePort === 'function' ? options.probePort : async () => {}
  let hash
  try { hash = loadCliAssetsManifest(manifestPath).hash } catch { hash = undefined }
  const isInstalled = typeof options.isInstalled === 'function'
    ? options.isInstalled
    : () => {
        try {
          const deployed = JSON.parse(readFileSync(join(targetDir, 'deployed.json'), 'utf8'))
          if (deployed?.schema !== 1 || deployed.cliAssetsHash !== hash || !Array.isArray(deployed.deployed)) return false
          return deployed.deployed.every((row) => {
            const path = join(targetDir, 'bin', row.name)
            const stat = statSync(path)
            return stat.isFile() && createHash('sha256').update(readFileSync(path)).digest('hex') === row.sha256
          })
        } catch {
          return false
        }
      }
  const diagnosticLog = options.diagnosticLog ?? (statePath !== null ? createDiagnosticLog({ dir: dirname(statePath) }) : null)
  const onChange = (state) => {
    if (statePath !== null) {
      try { saveBootstrapState(statePath, state) } catch { /* persistence failure must not mask state */ }
    }
    if (diagnosticLog !== null) {
      try {
        diagnosticLog.write(state.bootstrapState === 'failed' ? 'warn' : 'info', 'bootstrap state', {
          bootstrapState: state.bootstrapState,
          ...(state.bootstrapFailure === undefined ? {} : { bootstrapFailure: state.bootstrapFailure }),
          ...(typeof state.cliAssetsHash === 'string' ? { cliAssetsHash: state.cliAssetsHash.slice(0, 32) } : {}),
          attempts: state.attempts,
        })
      } catch { /* diagnostic logging must not mask state */ }
    }
    if (typeof options.onChange === 'function') options.onChange(state)
  }
  const controller = createBootstrapController({
    manifest: {},
    platform,
    arch,
    ...(hash === undefined ? {} : { cliAssetsHash: hash }),
    isInstalled,
    verifyAssets: async () => verifyBootstrapDeployment({ manifestPath, assetsDir, platform, arch, ...(options.name ? { name: options.name } : {}) }),
    deploy: async () => {
      const deployed = deployBootstrapAssets({ manifestPath, assetsDir, targetDir, platform, arch, ...(options.name ? { name: options.name } : {}) })
      if (!deployed.ok) {
        const error = new Error('deploy failed')
        error.code = deployed.code
        throw error
      }
    },
    startSupervisor,
    probePort,
    onChange,
  })
  return {
    controller,
    state: () => (statePath !== null ? loadBootstrapState(statePath) : controller.state()),
    run: () => controller.run(),
    retry: () => controller.retry(),
  }
}
