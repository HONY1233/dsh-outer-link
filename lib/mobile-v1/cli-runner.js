/**
 * Executable first-run CLI runner (supplement §4.10, M2-09).
 *
 * Implements the six fixed commands with the same authorization chain as the
 * localOnly panel: read commands accept viewer+, mutating commands require an
 * admin actor verified by the signed official cookie (six-step), explicit
 * `--yes` confirmation and `--request-id`. Output passes through the single
 * redaction tap; only `pair` intentionally emits its freshly issued one-shot
 * `dshpair://` URI (the command's user-facing purpose), never credentials.
 * @module dsh-mobile-v1/cli-runner
 */
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { cookieNameForAuthority, verifySixStepCookie } from './auth/official-cookie.js'
import { loadBootstrapState, verifyBootstrapDeployment } from './bootstrap-runtime.js'
import {
  checkCliAuthorization,
  formatCliLine,
  formatCliOutput,
  parseCliArgs,
} from './cli-commands.js'
import { dshHome } from './config.js'
import { createAuditLog } from './log-policy.js'
import { diagnosticDigest } from './redaction.js'
import { issuePairing, revokePairing } from './pairing.js'
import { DeviceStore } from './store.js'

function cliFailure(parsed, decision) {
  const body = { ok: false, error: { code: decision.code, status: decision.status } }
  return {
    exitCode: 2,
    stdout: '',
    stderr: formatCliLine(`${JSON.stringify({ command: parsed?.command ?? 'unknown', ...body })}\n`),
  }
}

function outputFor(command, result) {
  return { exitCode: 0, stdout: formatCliOutput({ command, result }), stderr: '' }
}

function instanceIdOf(home, deps) {
  if (typeof deps.instanceId === 'string' && deps.instanceId !== '') return deps.instanceId
  const path = join(home, 'storages', 'dsh-mobile-v1', 'identity.json')
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (parsed && typeof parsed.instanceId === 'string' && parsed.instanceId !== '') return parsed.instanceId
  } catch { /* absent or malformed identity fails below */ }
  return ''
}

function readProviderSummary(home) {
  const path = join(home, 'storages', 'dsh-mobile-v1', 'providers.json')
  if (!existsSync(path)) return []
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'))
    if (!raw || raw.schema !== 1 || !Array.isArray(raw.providers)) return []
    const lines = []
    for (const provider of raw.providers) {
      if (!provider || typeof provider !== 'object') continue
      const published = Array.isArray(provider.lines) ? provider.lines : []
      for (const line of published) {
        if (!line || typeof line.channel !== 'string') continue
        lines.push({ channel: line.channel, name: line.name || provider.provider || '' })
      }
      if (published.length === 0 && typeof provider.provider === 'string') {
        lines.push({ channel: 'lan', name: `${provider.provider}:${provider.state ?? 'absent'}` })
      }
    }
    return lines.slice(0, 16)
  } catch {
    return []
  }
}

function auditLogFor(home, deps) {
  const path = deps.auditPath ?? join(home, 'storages', 'dsh-mobile-v1', 'audit.jsonl')
  return createAuditLog({ dir: dirname(path), fileName: basename(path) })
}

function auditCountOf(home, deps) {
  if (Number.isSafeInteger(deps.auditCount) && deps.auditCount >= 0) return deps.auditCount
  try {
    return auditLogFor(home, deps).count()
  } catch {
    return 0
  }
}

function writeAudit(home, deps, parsed) {
  const record = { at: Date.now(), command: parsed.command, operation: parsed.command.replaceAll(' ', '-') }
  if (typeof deps.audit === 'function') {
    deps.audit(record)
    return
  }
  auditLogFor(home, deps).write(record)
}

function resolveActor(env, deps) {
  if (deps.actor && typeof deps.actor === 'object') return deps.actor
  const cookieHeader = typeof env.DSH_CLI_COOKIE === 'string' ? env.DSH_CLI_COOKIE : ''
  const secret = typeof env.DSH_CLI_COOKIE_SECRET === 'string' ? env.DSH_CLI_COOKIE_SECRET : ''
  const authority = typeof env.DSH_CLI_COOKIE_AUTHORITY === 'string' ? env.DSH_CLI_COOKIE_AUTHORITY : ''
  if (cookieHeader !== '' && secret !== '' && authority !== '') {
    // Accept either a raw cookie value or a full Cookie header.
    const full = cookieHeader.includes('=') ? cookieHeader : `${cookieNameForAuthority(authority)}=${cookieHeader}`
    const verified = verifySixStepCookie({ cookieHeader: full, secret, authority })
    if (verified.ok) {
      return { scope: typeof env.DSH_CLI_SCOPE === 'string' && env.DSH_CLI_SCOPE !== '' ? env.DSH_CLI_SCOPE : 'admin', sixStepVerified: true }
    }
  }
  return { scope: 'viewer', sixStepVerified: false }
}

function readState(home, deps) {
  if (deps.bootstrapState && typeof deps.bootstrapState === 'object') return deps.bootstrapState
  const path = deps.bootstrapStatePath ?? join(home, 'storages', 'dsh-mobile-v1', 'bootstrap-state.json')
  const state = loadBootstrapState(path)
  if (deps.bootstrap && typeof deps.bootstrap.state === 'function') {
    try { return deps.bootstrap.state() } catch { /* fall through to loaded */ }
  }
  return state
}

/**
 * Run one CLI invocation.
 * @param {string[]} argv - arguments after the executable name.
 * @param {{
 *   env?: NodeJS.ProcessEnv,
 *   home?: string,
 *   actor?: { scope?: string, sixStepVerified?: boolean },
 *   deviceStore?: object,
 *   instanceId?: string,
 *   urls?: string[],
 *   manifestPath?: string,
 *   assetsDir?: string,
 *   bootstrap?: object,
 *   bootstrapState?: object,
 *   bootstrapStatePath?: string,
 *   audit?: (record: object) => void,
 *   auditPath?: string,
 *   auditCount?: number,
 *   platform?: string,
 *   arch?: string,
 * }} [deps] - injectable dependencies for tests/embedding.
 * @returns {Promise<{ exitCode: number, stdout: string, stderr: string }>} process result.
 */
export async function runCli(argv, deps = {}) {
  const env = deps.env ?? process.env
  let parsed
  try {
    parsed = parseCliArgs(argv)
  } catch {
    return { exitCode: 2, stdout: '', stderr: formatCliLine('{"ok":false,"error":{"code":"bad-command"}}\n') }
  }
  const baseActor = resolveActor(env, deps)
  const actor = {
    ...baseActor,
    confirmed: parsed.options.confirmed === true,
    requestId: parsed.options.requestId,
  }
  const authorization = checkCliAuthorization(parsed, actor)
  if (!authorization.ok) return cliFailure(parsed, authorization)

  const home = deps.home ?? dshHome()
  const statePath = deps.bootstrapStatePath ?? join(home, 'storages', 'dsh-mobile-v1', 'bootstrap-state.json')

  if (parsed.command === 'status') {
    let deviceCount = 0
    let devicesError = false
    try {
      const store = deps.deviceStore ?? new DeviceStore()
      deviceCount = store.list().length
    } catch {
      devicesError = true
    }
    const state = readState(home, deps)
    const instanceId = instanceIdOf(home, deps)
    const result = {
      bootstrapState: state.bootstrapState,
      ...(state.bootstrapFailure === undefined ? {} : { bootstrapFailure: state.bootstrapFailure }),
      ...(typeof state.cliAssetsHash === 'string' ? { cliAssetsHash: state.cliAssetsHash.slice(0, 32) } : {}),
      ...(instanceId === '' ? {} : { instanceIdShort: instanceId.slice(0, 16) }),
      deviceCount,
      ...(devicesError ? { devicesError: true } : {}),
      lines: readProviderSummary(home),
    }
    return outputFor('status', result)
  }

  if (parsed.command === 'doctor') {
    const state = readState(home, deps)
    const digest = diagnosticDigest({
      bootstrapState: state.bootstrapState,
      ...(state.bootstrapFailure === undefined ? {} : { bootstrapFailure: state.bootstrapFailure }),
      ...(typeof state.cliAssetsHash === 'string' ? { cliAssetsHash: state.cliAssetsHash } : {}),
      lines: readProviderSummary(home),
      auditCount: auditCountOf(home, deps),
    })
    return { exitCode: 0, stdout: formatCliOutput({ command: 'doctor', doctor: digest }), stderr: '' }
  }

  if (parsed.command === 'bootstrap verify') {
    const manifestPath = deps.manifestPath ?? env.DSH_MOBILE_BOOTSTRAP_MANIFEST ?? join(home, 'storages', 'dsh-mobile-v1', 'cli-assets.json')
    const assetsDir = deps.assetsDir ?? env.DSH_MOBILE_BOOTSTRAP_ASSETS ?? dirname(manifestPath)
    const verified = verifyBootstrapDeployment({
      manifestPath,
      assetsDir,
      platform: deps.platform ?? process.platform,
      arch: deps.arch ?? process.arch,
    })
    if (!verified.ok) {
      return {
        exitCode: 2,
        stdout: formatCliOutput({ command: parsed.command, result: { ok: false, code: verified.code, checks: verified.checks } }),
        stderr: '',
      }
    }
    return outputFor(parsed.command, {
      ok: true,
      cliAssetsHash: verified.cliAssetsHash.slice(0, 32),
      checks: verified.checks,
    })
  }

  if (parsed.command === 'bootstrap retry') {
    if (!deps.bootstrap || typeof deps.bootstrap.retry !== 'function') {
      return { exitCode: 2, stdout: '', stderr: formatCliLine('{"ok":false,"error":{"code":"bootstrap-unavailable"}}\n') }
    }
    writeAudit(home, deps, parsed)
    const state = await deps.bootstrap.retry()
    const result = {
      bootstrapState: state.bootstrapState,
      ...(state.bootstrapFailure === undefined ? {} : { bootstrapFailure: state.bootstrapFailure }),
      ...(typeof state.cliAssetsHash === 'string' ? { cliAssetsHash: state.cliAssetsHash.slice(0, 32) } : {}),
      attempts: state.attempts,
    }
    const output = formatCliOutput({ command: parsed.command, result })
    return { exitCode: state.bootstrapState === 'ready' ? 0 : 2, stdout: output, stderr: '' }
  }

  if (parsed.command === 'pair') {
    const instanceId = instanceIdOf(home, deps)
    if (instanceId === '') {
      return { exitCode: 2, stdout: '', stderr: formatCliLine('{"ok":false,"error":{"code":"instance-id-missing"}}\n') }
    }
    writeAudit(home, deps, parsed)
    const pairing = issuePairing({
      instanceId,
      urls: Array.isArray(deps.urls) ? deps.urls : [],
    })
    // `pair` is the one command whose explicit user-facing output is the
    // one-shot dshpair URI (same ticket as the local panel); no credentials,
    // cookie or identity file content is included.
    const safe = { command: 'pair', uri: pairing.uri, expiresAt: pairing.expiresAt }
    return { exitCode: 0, stdout: `${JSON.stringify(safe, null, 2)}\n`, stderr: '' }
  }

  if (parsed.command === 'revoke') {
    const deviceId = parsed.options.device
    if (typeof deviceId !== 'string' || !/^dev_[0-9a-f]{16}$/.test(deviceId)) {
      return { exitCode: 2, stdout: '', stderr: formatCliLine('{"ok":false,"error":{"code":"bad-request"}}\n') }
    }
    writeAudit(home, deps, parsed)
    const store = deps.deviceStore ?? new DeviceStore()
    let removed = false
    try {
      removed = store.remove(deviceId)
    } catch {
      removed = false
    }
    if (!removed) {
      return { exitCode: 1, stdout: '', stderr: formatCliLine('{"ok":false,"error":{"code":"not-found"}}\n') }
    }
    revokePairing()
    return outputFor(parsed.command, { ok: true, revoked: true })
  }

  return { exitCode: 2, stdout: '', stderr: formatCliLine('{"ok":false,"error":{"code":"bad-command"}}\n') }
}
