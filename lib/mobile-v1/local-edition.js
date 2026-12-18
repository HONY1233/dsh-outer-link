/**
 * Local Host edition contract (supplement §6, M4-02/04/05).
 *
 * The local edition requires explicit `DSH_HOME`, `DSH_CORDIS_CONFIG` and
 * `DSH_SESSION_ROOT`; missing values fail closed with no `~/.dsh` fallback.
 * Edition state is keyed by `(activeEdition, instanceId)` with a single active
 * key, and closure changes require a new releaseId (no hot swap).
 * @module dsh-mobile-v1/local-edition
 */
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'

import { validateClosureHash } from './diagnostics.js'

/** Required environment keys for the local Host launch. */
export const LOCAL_REQUIRED_ENV = Object.freeze(['DSH_HOME', 'DSH_CORDIS_CONFIG', 'DSH_SESSION_ROOT'])

/** Editions; remote is the default. */
export const EDITIONS = Object.freeze(['remote', 'local'])

/** Local failure codes. */
export const LOCAL_FAILURE_CODES = Object.freeze({
  configMissing: 'local-config-missing',
  configInvalid: 'local-config-invalid',
  closureMissing: 'runtime-closure-missing',
  closureChanged: 'closure-change-requires-new-release',
  portConflict: 'PORT_CONFLICT',
})

/**
 * Validate the explicit local environment.
 * @param {Record<string, string|undefined>} env - process/launch environment.
 * @returns {{ ok: true, config: { dshHome: string, cordisConfig: string, sessionRoot: string, cwd: string } } | { ok: false, code: string, missing: string[] }} result.
 */
export function validateLocalEnvironment(env) {
  if (!env || typeof env !== 'object') {
    return { ok: false, code: LOCAL_FAILURE_CODES.configMissing, missing: [...LOCAL_REQUIRED_ENV] }
  }
  const missing = LOCAL_REQUIRED_ENV.filter((key) => typeof env[key] !== 'string' || env[key].trim() === '')
  if (missing.length > 0) return { ok: false, code: LOCAL_FAILURE_CODES.configMissing, missing }
  const home = env.DSH_HOME.trim()
  const config = env.DSH_CORDIS_CONFIG.trim()
  const sessionRoot = env.DSH_SESSION_ROOT.trim()
  const cwd = typeof env.DSH_CWD === 'string' && env.DSH_CWD.trim() !== '' ? env.DSH_CWD.trim() : sessionRoot
  if (![home, config, sessionRoot, cwd].every((value) => isAbsolute(value))) {
    return { ok: false, code: LOCAL_FAILURE_CODES.configInvalid, missing: [] }
  }
  // Reject the legacy implicit fallback directory even when passed explicitly.
  const legacy = `${homedir()}/.dsh`
  if ([home, config, sessionRoot, cwd].some((value) => value === legacy || value.startsWith(`${legacy}/`))) {
    return { ok: false, code: LOCAL_FAILURE_CODES.configInvalid, missing: [] }
  }
  return { ok: true, config: { dshHome: home, cordisConfig: config, sessionRoot, cwd } }
}

/**
 * Prepare the local Host launch facts.
 * @param {{
 *   env: Record<string, string|undefined>,
 *   launchToken: string,
 *   cookieSecret: string|Buffer,
 *   authority: string,
 *   port: number,
 *   runtimeClosureHash: string,
 *   cliAssetsHash?: string,
 * }} input - launch inputs.
 * @returns {{ ok: true, launch: object } | { ok: false, code: string, missing?: string[] }} launch result.
 */
export function prepareLocalHostLaunch(input) {
  const envResult = validateLocalEnvironment(input?.env)
  if (!envResult.ok) return envResult
  if (typeof input.launchToken !== 'string' || input.launchToken === '') {
    return { ok: false, code: 'launch-token-missing' }
  }
  if (typeof input.cookieSecret !== 'string' && !Buffer.isBuffer(input.cookieSecret)) {
    return { ok: false, code: 'cookie-secret-missing' }
  }
  if (typeof input.authority !== 'string' || input.authority === '') {
    return { ok: false, code: LOCAL_FAILURE_CODES.configInvalid, missing: [] }
  }
  if (!Number.isSafeInteger(input.port) || input.port < 1 || input.port > 65535) {
    return { ok: false, code: LOCAL_FAILURE_CODES.portConflict }
  }
  if (typeof input.runtimeClosureHash !== 'string' || input.runtimeClosureHash === '') {
    return { ok: false, code: LOCAL_FAILURE_CODES.closureMissing }
  }
  let closure
  try {
    closure = validateClosureHash(input.runtimeClosureHash)
  } catch {
    return { ok: false, code: LOCAL_FAILURE_CODES.closureMissing }
  }
  return {
    ok: true,
    launch: {
      ...envResult.config,
      port: input.port,
      authority: input.authority,
      runtimeClosureHash: closure,
      ...(typeof input.cliAssetsHash === 'string' ? { cliAssetsHash: input.cliAssetsHash.slice(0, 32) } : {}),
      loopbackCookiePath: '/',
    },
  }
}

/**
 * Explicit `(activeEdition, instanceId)` key with single active selection.
 * @param {{ edition?: string, instanceId?: string }} [initial] - initial selection.
 * @returns {{
 *   active: () => { edition: string, instanceId: string } | null,
 *   select: (input: { edition: string, instanceId: string }) => { ok: true, key: string, switched: boolean, resetPending: boolean },
 *   key: (input: { edition: string, instanceId: string }) => string,
 *   isActive: (input: { edition: string, instanceId: string }) => boolean,
 *   clear: () => void,
 * }} arbiter.
 */
export function createEditionArbiter(initial) {
  let current = null
  const keyOf = (input) => {
    if (!input || !EDITIONS.includes(input.edition) || typeof input.instanceId !== 'string' || input.instanceId === '') {
      throw new Error('dsh-mobile-v1: edition and instanceId are required')
    }
    return `${input.edition}:${input.instanceId}`
  }
  if (initial) {
    current = { edition: initial.edition, instanceId: initial.instanceId }
    keyOf(current)
  }
  return {
    active: () => (current ? { ...current } : null),
    select(input) {
      const key = keyOf(input)
      const switched = current === null || current.edition !== input.edition || current.instanceId !== input.instanceId
      current = { edition: input.edition, instanceId: input.instanceId }
      return { ok: true, key, switched, resetPending: switched }
    },
    key: keyOf,
    isActive: (input) => current !== null && current.edition === input.edition && current.instanceId === input.instanceId,
    clear: () => { current = null },
  }
}

/**
 * Closure binding check for local edition / hot update rejection.
 * @param {{ active?: { releaseId?: string, runtimeClosureHash?: string, cliAssetsHash?: string }, next: { releaseId?: string, runtimeClosureHash?: string, cliAssetsHash?: string } }} input - closure facts.
 * @returns {{ ok: boolean, code?: string, reason?: string }} closure decision.
 */
export function checkClosureChange(input) {
  const next = input?.next
  if (!next || typeof next.runtimeClosureHash !== 'string' || next.runtimeClosureHash === '') {
    return { ok: false, code: LOCAL_FAILURE_CODES.closureMissing, reason: 'runtimeClosureHash-required' }
  }
  validateClosureHash(next.runtimeClosureHash)
  const active = input.active
  if (!active) return { ok: true }
  const changed = active.runtimeClosureHash !== next.runtimeClosureHash
    || (active.cliAssetsHash !== undefined && next.cliAssetsHash !== undefined && active.cliAssetsHash !== next.cliAssetsHash)
  if (!changed) return { ok: true }
  if (typeof next.releaseId !== 'string' || next.releaseId === '' || next.releaseId === active.releaseId) {
    return { ok: false, code: LOCAL_FAILURE_CODES.closureChanged, reason: 'closure-changed-without-new-releaseId' }
  }
  return { ok: true }
}

/**
 * Whether a capability snapshot belongs to the active edition key.
 * @param {{ active: { edition: string, instanceId: string } | null, snapshot: { edition?: string, instanceId?: string } | null }} input - snapshot facts.
 * @returns {boolean} true only when both keys match.
 */
export function snapshotMatchesActive(input) {
  if (!input?.active || !input?.snapshot) return false
  return input.active.edition === input.snapshot.edition && input.active.instanceId === input.snapshot.instanceId
}
