/**
 * CLI command-surface contract (supplement §4.10, M2-09).
 *
 * The first-run CLI exposes exactly six commands. Read-only commands accept
 * viewer+; mutating commands require admin, a six-step verified caller, an
 * explicit confirmation and a requestId. Output formatting uses the single
 * redaction tap and never prints secrets, manifests, binaries or free details.
 * @module dsh-mobile-v1/cli-commands
 */
import { diagnosticDigest, redactUrlTokens, redactValue } from './redaction.js'

/** The six supported commands. */
export const CLI_COMMANDS = Object.freeze([
  Object.freeze({ name: 'status', mutating: false, requiredScope: 'viewer', requiresSixStep: false, requiresConfirmation: false, requiresRequestId: false }),
  Object.freeze({ name: 'pair', mutating: true, requiredScope: 'admin', requiresSixStep: true, requiresConfirmation: true, requiresRequestId: true }),
  Object.freeze({ name: 'bootstrap verify', mutating: false, requiredScope: 'viewer', requiresSixStep: false, requiresConfirmation: false, requiresRequestId: false }),
  Object.freeze({ name: 'bootstrap retry', mutating: true, requiredScope: 'admin', requiresSixStep: true, requiresConfirmation: true, requiresRequestId: true }),
  Object.freeze({ name: 'revoke', mutating: true, requiredScope: 'admin', requiresSixStep: true, requiresConfirmation: true, requiresRequestId: true }),
  Object.freeze({ name: 'doctor', mutating: false, requiredScope: 'viewer', requiresSixStep: false, requiresConfirmation: false, requiresRequestId: false }),
])

const SCOPES = Object.freeze(['viewer', 'operator', 'admin'])

function scopeAllows(actual, required) {
  return SCOPES.indexOf(actual) >= 0 && SCOPES.indexOf(actual) >= SCOPES.indexOf(required)
}

/**
 * Parse argv into a known CLI command and safe options.
 * @param {string[]} argv - arguments after the executable.
 * @returns {{ command: string, options: { device?: string, requestId?: string, confirmed?: boolean } }} parsed invocation.
 */
export function parseCliArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) throw new Error('dsh-mobile-v1: CLI command required')
  const [first, second] = argv
  let command
  let rest
  if (first === 'bootstrap' && (second === 'verify' || second === 'retry')) {
    command = `bootstrap ${second}`
    rest = argv.slice(2)
  } else {
    command = first
    rest = argv.slice(1)
  }
  const known = CLI_COMMANDS.find((entry) => entry.name === command)
  if (!known) throw new Error(`dsh-mobile-v1: unknown CLI command ${command}`)
  const options = {}
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    if (arg === '--device') {
      const value = rest[i + 1]
      if (typeof value !== 'string' || value === '') throw new Error('dsh-mobile-v1: --device needs a value')
      options.device = value
      i += 1
    } else if (arg === '--request-id') {
      const value = rest[i + 1]
      if (typeof value !== 'string' || value === '') throw new Error('dsh-mobile-v1: --request-id needs a value')
      options.requestId = value
      i += 1
    } else if (arg === '--yes') {
      options.confirmed = true
    } else {
      throw new Error(`dsh-mobile-v1: unexpected argument ${arg}`)
    }
  }
  if (command === 'revoke' && (typeof options.device !== 'string' || options.device === '')) {
    throw new Error('dsh-mobile-v1: revoke requires --device')
  }
  return { command, options }
}

/**
 * Check authorization for a parsed CLI invocation. CLI never skips the six
 * step verification just because it runs locally.
 * @param {{ command: string }} parsed - parsed invocation.
 * @param {{ scope?: string, sixStepVerified?: boolean, confirmed?: boolean, requestId?: string }} actor - caller facts.
 * @returns {{ ok: true, command: object } | { ok: false, status: number, code: string }} decision.
 */
export function checkCliAuthorization(parsed, actor = {}) {
  const command = CLI_COMMANDS.find((entry) => entry.name === parsed?.command)
  if (!command) return { ok: false, status: 400, code: 'bad-request' }
  if (!scopeAllows(actor.scope ?? 'viewer', command.requiredScope)) {
    return { ok: false, status: 403, code: 'SCOPE_DENIED' }
  }
  if (!command.mutating) return { ok: true, command }
  if (actor.sixStepVerified !== true) return { ok: false, status: 401, code: 'UNAUTHORIZED' }
  if (actor.confirmed !== true) return { ok: false, status: 400, code: 'confirmation-required' }
  if (typeof actor.requestId !== 'string' || actor.requestId === '') {
    return { ok: false, status: 400, code: 'requestId-required' }
  }
  if (actor.requestId !== parsed.options?.requestId) {
    return { ok: false, status: 400, code: 'requestId-mismatch' }
  }
  return { ok: true, command }
}

/**
 * Format CLI stdout without leaking secrets, manifest text or free details.
 * @param {{ command: string, result?: unknown, doctor?: object }} input - output facts.
 * @returns {string} redacted JSON text.
 */
export function formatCliOutput(input) {
  const raw = { command: input.command }
  if (input.command === 'doctor') {
    raw.doctor = diagnosticDigest(input.doctor ?? {})
  } else if (input.result !== undefined) {
    raw.result = redactValue(input.result)
  }
  return `${JSON.stringify(raw, null, 2)}\n`
}

/**
 * Redact a free-form text line for stderr/log output.
 * @param {string} line - candidate text.
 * @returns {string} redacted text with URL tokens stripped.
 */
export function formatCliLine(line) {
  if (typeof line !== 'string') return ''
  return redactUrlTokens(redactValue(line))
}
