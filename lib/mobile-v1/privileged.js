/**
 * Privileged method-set gate (supplement §8, M5-05).
 *
 * Three tiers anchor on official method names: readonly (viewer+), interactive
 * (admin + six-step + confirmation + requestId + audit) and protected
 * (`credentials.*` / `settings.*` writes, same extras). `command.execute` is
 * not in any tier and has no timeout; `llm.balance` is not revived.
 * @module dsh-mobile-v1/privileged
 */
import { PRIVILEGED_METHODS } from './diagnostics.js'

/** Scope ordering used by the BFF. */
export const SCOPE_ORDER = Object.freeze(['viewer', 'operator', 'admin'])

/** Methods intentionally outside the privileged tiers. */
export const NON_PRIVILEGED_METHODS = Object.freeze({
  'command.execute': Object.freeze({ inPrivilegedSet: false, noTimeout: true, reason: 'shell-exec' }),
  'llm.balance': Object.freeze({ inPrivilegedSet: false, revived: false, reason: 'use-bff-balance-snapshot' }),
  'agentPreset.list': Object.freeze({ inPrivilegedSet: false, mappedToStandardTier: true }),
  'agentPreset.select': Object.freeze({ inPrivilegedSet: false, mappedToStandardTier: true }),
})

function scopeAtLeast(scope, required) {
  return SCOPE_ORDER.indexOf(scope) >= SCOPE_ORDER.indexOf(required)
}

/**
 * Resolve an official method name to its privileged tier.
 * @param {string} method - official method anchor.
 * @returns {{ inPrivilegedSet: true, tier: 'readonly'|'interactive'|'protected', write: boolean } | { inPrivilegedSet: false, method: string, special?: object }} classification.
 */
export function classifyPrivilegedMethod(method) {
  if (typeof method !== 'string' || method === '') throw new TypeError('dsh-mobile-v1: method must be a non-empty string')
  for (const tier of ['readonly', 'interactive', 'protected']) {
    if (PRIVILEGED_METHODS[tier].includes(method)) {
      if (tier === 'protected' && method.endsWith('.*')) return { inPrivilegedSet: true, tier, write: true, wildcard: true }
      return { inPrivilegedSet: true, tier, write: tier !== 'readonly' }
    }
  }
  if (/^credentials\./.test(method) || /^settings\./.test(method)) {
    if (method === 'settings.read') return { inPrivilegedSet: true, tier: 'readonly', write: false, wildcard: true }
    return { inPrivilegedSet: true, tier: 'protected', write: true, wildcard: true }
  }
  if (NON_PRIVILEGED_METHODS[method]) {
    return { inPrivilegedSet: false, method, special: NON_PRIVILEGED_METHODS[method] }
  }
  return { inPrivilegedSet: false, method }
}

function denied(reason) {
  return { ok: false, status: 403, code: 'SCOPE_DENIED', reason }
}

/**
 * Check a privileged method call before dispatch.
 * Audit records only method/tier/operation type/requestId, never payload values.
 * @param {{
 *   method: string,
 *   actor?: { scope?: string, sixStepVerified?: boolean, confirmed?: boolean, requestId?: string, phase?: string },
 *   hostSupports?: boolean,
 *   audit?: (record: object) => void,
 * }} input - call facts.
 * @returns {{ ok: true, tier: string, write: boolean, auditRecord: object } | { ok: false, status: number, code: string, reason?: string } | { ok: false, status: 400, code: string, reason: string }} decision.
 */
export function checkPrivilegedCall(input) {
  if (!input || typeof input !== 'object') throw new TypeError('dsh-mobile-v1: privileged call input required')
  const classification = classifyPrivilegedMethod(input.method)
  if (!classification.inPrivilegedSet) {
    return { ok: false, status: 400, code: 'bad-request', reason: 'method-not-in-privileged-set' }
  }
  if (input.hostSupports === false) return denied('host-capability-absent')
  const actor = input.actor ?? {}
  const scope = actor.scope ?? 'viewer'
  if (!SCOPE_ORDER.includes(scope)) return denied('unknown-scope')
  if (classification.tier === 'readonly') {
    if (!scopeAtLeast(scope, 'viewer')) return denied('scope')
    const record = { method: input.method, tier: classification.tier, operation: 'read' }
    if (typeof input.audit === 'function') input.audit(record)
    return { ok: true, tier: classification.tier, write: false, auditRecord: record }
  }
  if (!scopeAtLeast(scope, 'admin')) return denied('scope')
  if (actor.sixStepVerified !== true) return { ok: false, status: 401, code: 'UNAUTHORIZED', reason: 'six-step' }
  if (actor.confirmed !== true) return { ok: false, status: 400, code: 'confirmation-required', reason: 'confirmation' }
  if (typeof actor.requestId !== 'string' || actor.requestId === '') {
    return { ok: false, status: 400, code: 'requestId-required', reason: 'requestId' }
  }
  if (actor.phase !== undefined && actor.phase !== 'connected') {
    return { ok: false, status: 503, code: 'ACTIVATING', reason: 'phase-not-connected' }
  }
  if (typeof input.audit !== 'function') return { ok: false, status: 403, code: 'SCOPE_DENIED', reason: 'audit-required' }
  const record = {
    method: input.method,
    tier: classification.tier,
    operation: 'write',
    requestId: actor.requestId,
  }
  input.audit(record)
  return { ok: true, tier: classification.tier, write: true, auditRecord: record }
}

/**
 * Derive `privilegedStates` (three tiers x method keys) from scope and host
 * capability probes. Missing host capabilities degrade to `absent`.
 * @param {{ scope?: string, hostSupports?: Record<string, boolean>, chargeable?: boolean }} [input] - derivation facts.
 * @returns {{ readonly: Record<string, string>, interactive: Record<string, string>, protected: Record<string, string> }} state map.
 */
export function derivePrivilegedStates(input = {}) {
  const scope = input.scope ?? 'viewer'
  const supports = input.hostSupports ?? {}
  const result = { readonly: {}, interactive: {}, protected: {} }
  for (const [tier, methods] of Object.entries(PRIVILEGED_METHODS)) {
    for (const method of methods) {
      if (supports[method] !== true) {
        result[tier][method] = 'absent'
        continue
      }
      if (tier === 'readonly') {
        result[tier][method] = scopeAtLeast(scope, 'viewer') ? 'available' : 'locked'
      } else {
        result[tier][method] = scopeAtLeast(scope, 'admin') ? 'available' : 'locked'
      }
    }
  }
  return result
}

/**
 * Summary bit for `surfaceStates.privilegedSurfaces`.
 * @param {ReturnType<typeof derivePrivilegedStates>} states - tier map.
 * @returns {'available'|'locked'|'absent'} summary state.
 */
export function privilegedSurfacesState(states) {
  const all = Object.values(states).flatMap((tier) => Object.values(tier))
  if (all.includes('available')) return 'available'
  if (all.includes('locked')) return 'locked'
  return 'absent'
}
