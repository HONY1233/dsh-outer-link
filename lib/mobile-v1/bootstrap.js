/**
 * Local bootstrap state machine and failure classification (M2-08).
 *
 * `bootstrapState` is an install-level read-only diagnostic bit:
 * absent -> deploying -> ready | failed. Re-entry while deploying shares the
 * in-flight attempt; once ready, repeated calls are idempotent and do not
 * unpack or start a second supervisor. Failures use the closed five-value set.
 * @module dsh-mobile-v1/bootstrap
 */
import { createHash } from 'node:crypto'

import { BOOTSTRAP_FAILURES, validateBootstrapFailure } from './bootstrap-assets.js'

/** Closed bootstrap states. */
export const BOOTSTRAP_STATES = Object.freeze(['absent', 'deploying', 'ready', 'failed'])

/** Fixed failure messages used by host/CLI copy; no free-form details leak. */
export const BOOTSTRAP_FAILURE_COPY = Object.freeze({
  ASSET_MISSING: '所需组件未找到，请重新安装或验证资产',
  CHECKSUM_MISMATCH: '组件校验失败，请重新安装或验证资产',
  PLATFORM_MISMATCH: '当前平台没有匹配的组件',
  SUPERVISOR_FAILED: '本地组件启动失败，请重试或查看诊断',
  PORT_CONFLICT: '所需端口被占用，请关闭占用程序或重新配对',
})

/**
 * Create a bootstrap controller around injectable deployment operations.
 * @param {{
 *   manifest: { version?: string, assets?: object[] },
 *   platform: string,
 *   arch: string,
 *   cliAssetsHash?: string,
 *   isInstalled?: () => boolean | Promise<boolean>,
 *   verifyAssets?: () => Promise<{ ok: true } | { ok: false, code: string }>,
 *   deploy?: () => Promise<void>,
 *   startSupervisor?: () => Promise<void>,
 *   probePort?: () => Promise<void>,
 *   onChange?: (state: object) => void,
 * }} options - controller dependencies.
 * @returns {{
 *   state: () => { bootstrapState: string, bootstrapFailure?: string, cliAssetsHash?: string, attempts: number },
 *   run: () => Promise<{ bootstrapState: string, bootstrapFailure?: string, cliAssetsHash?: string, attempts: number }>,
 *   retry: () => Promise<{ bootstrapState: string, bootstrapFailure?: string, cliAssetsHash?: string, attempts: number }>,
 *   reset: () => void,
 * }} controller.
 */
export function createBootstrapController(options = {}) {
  if (!options || typeof options !== 'object') throw new TypeError('dsh-mobile-v1: bootstrap options required')
  if (typeof options.platform !== 'string' || options.platform === '') throw new Error('dsh-mobile-v1: bootstrap platform required')
  if (typeof options.arch !== 'string' || options.arch === '') throw new Error('dsh-mobile-v1: bootstrap arch required')
  const isInstalled = typeof options.isInstalled === 'function' ? options.isInstalled : () => false
  const verifyAssets = typeof options.verifyAssets === 'function' ? options.verifyAssets : async () => ({ ok: true })
  const deploy = typeof options.deploy === 'function' ? options.deploy : async () => {}
  const startSupervisor = typeof options.startSupervisor === 'function' ? options.startSupervisor : async () => {}
  const probePort = typeof options.probePort === 'function' ? options.probePort : async () => {}
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {}
  const cliAssetsHash = typeof options.cliAssetsHash === 'string' && /^[0-9a-f]{16,64}$/i.test(options.cliAssetsHash)
    ? options.cliAssetsHash.toLowerCase()
    : undefined

  /** @type {{ bootstrapState: string, bootstrapFailure?: string, cliAssetsHash?: string, attempts: number }} */
  let state = { bootstrapState: 'absent', ...(cliAssetsHash ? { cliAssetsHash } : {}), attempts: 0 }
  /** @type {Promise<object> | null} */
  let inflight = null
  let supervisorStarted = false

  function snapshot() {
    return { ...state }
  }

  function publish(next) {
    state = next
    onChange(snapshot())
    return snapshot()
  }

  function fail(code) {
    const checked = validateBootstrapFailure(code)
    return publish({ bootstrapState: 'failed', bootstrapFailure: checked, ...(cliAssetsHash ? { cliAssetsHash } : {}), attempts: state.attempts })
  }

  async function attempt() {
    const attempts = state.attempts + 1
    publish({ bootstrapState: 'deploying', ...(cliAssetsHash ? { cliAssetsHash } : {}), attempts })
    try {
      const installed = await isInstalled()
      if (!installed) {
        const verified = await verifyAssets()
        if (!verified || verified.ok !== true) {
          return fail(verified?.code ?? 'ASSET_MISSING')
        }
        await deploy()
      }
      if (!supervisorStarted) {
        try {
          const supervisorResult = await startSupervisor()
          if (supervisorResult === false) return fail('SUPERVISOR_FAILED')
        } catch (error) {
          if (error?.code === 'PORT_CONFLICT') return fail('PORT_CONFLICT')
          return fail('SUPERVISOR_FAILED')
        }
        try {
          const probeResult = await probePort()
          if (probeResult === false) return fail('PORT_CONFLICT')
        } catch (error) {
          if (error?.code === 'PORT_CONFLICT') return fail('PORT_CONFLICT')
          return fail('SUPERVISOR_FAILED')
        }
        supervisorStarted = true
      }
      return publish({ bootstrapState: 'ready', ...(cliAssetsHash ? { cliAssetsHash } : {}), attempts })
    } catch (error) {
      if (error?.code && BOOTSTRAP_FAILURES.includes(error.code)) return fail(error.code)
      return fail('SUPERVISOR_FAILED')
    }
  }

  function run() {
    if (state.bootstrapState === 'ready') return Promise.resolve(snapshot())
    if (inflight) return inflight
    inflight = attempt().finally(() => { inflight = null })
    return inflight
  }

  function retry() {
    if (state.bootstrapState === 'ready') return Promise.resolve(snapshot())
    return run()
  }

  function reset() {
    inflight = null
    supervisorStarted = false
    state = { bootstrapState: 'absent', ...(cliAssetsHash ? { cliAssetsHash } : {}), attempts: state.attempts }
    onChange(snapshot())
  }

  return { state: snapshot, run, retry, reset }
}

/**
 * Verify a downloaded bootstrap asset without executing it.
 * @param {Uint8Array|string} bytes - asset payload.
 * @param {string} expectedSha256 - manifest digest.
 * @returns {{ ok: true } | { ok: false, code: 'CHECKSUM_MISMATCH' }} verification result.
 */
export function verifyBootstrapBytes(bytes, expectedSha256) {
  if (typeof expectedSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(expectedSha256)) {
    throw new Error('dsh-mobile-v1: expected sha256 must be 64-char hex')
  }
  const actual = createHash('sha256').update(bytes).digest('hex')
  return actual === expectedSha256.toLowerCase() ? { ok: true } : { ok: false, code: 'CHECKSUM_MISMATCH' }
}

/**
 * Build the read-only diagnostic fields for bootstrap state.
 * @param {{ bootstrapState: string, bootstrapFailure?: string, cliAssetsHash?: string }} state - controller state.
 * @returns {object} capability-safe fields.
 */
export function bootstrapDiagnostics(state) {
  if (!BOOTSTRAP_STATES.includes(state?.bootstrapState)) {
    throw new Error('dsh-mobile-v1: invalid bootstrapState')
  }
  const output = { bootstrapState: state.bootstrapState }
  if (state.bootstrapFailure !== undefined) {
    output.bootstrapFailure = validateBootstrapFailure(state.bootstrapFailure)
  }
  if (typeof state.cliAssetsHash === 'string') output.cliAssetsHash = state.cliAssetsHash.slice(0, 32)
  return output
}
