/**
 * Push-channel health and notification payload helpers (supplement §4.3,
 * §4.6, M3-06).
 *
 * Health checks are caller-driven: `probeDue()` only examines channels whose
 * last attempt is older than the low-frequency interval, and this module never
 * starts a timer or background poller. Notification payloads reuse the single
 * redaction tap and carry a release-scoped `caseId` plus a stable dedup key in
 * the documented priority order (official event seq → rpcId → gatewaySeq).
 * @module dsh-mobile-v1/push-health
 */
import { LINE_CHANNELS } from './diagnostics.js'
import { redactValue } from './redaction.js'

/** Closed six-channel push set, matching the host external channel enum. */
export const PUSH_CHANNELS = LINE_CHANNELS

/** Default low-frequency probe interval (5 minutes). */
export const DEFAULT_PROBE_INTERVAL_MS = 5 * 60 * 1000

function assertChannel(channel) {
  if (!PUSH_CHANNELS.includes(channel)) {
    throw new Error(`dsh-mobile-v1: unknown push channel ${String(channel)}`)
  }
  return channel
}

function safeShort(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8)
}

function dedupKeyOf(input) {
  if (Number.isSafeInteger(input.eventSeq)) return `seq:${input.eventSeq}`
  if (typeof input.rpcId === 'string' && input.rpcId !== '') return `rpc:${input.rpcId}`
  if (Number.isSafeInteger(input.gatewaySeq)) return `gateway:${input.gatewaySeq}`
  if (typeof input.caseId === 'string' && input.caseId !== '') return `case:${input.caseId}`
  return ''
}

/**
 * Create an in-memory push health tracker.
 * @param {{
 *   channels?: string[],
 *   now?: () => number,
 *   minIntervalMs?: number,
 *   probe?: (channel: string) => Promise<{ ok: boolean, errorCode?: string }>|{ ok: boolean, errorCode?: string },
 * }} [options] - tracker options.
 * @returns {{
 *   record: (channel: string, ok: boolean, details?: { errorCode?: string, at?: number }) => object,
 *   status: () => { channels: object[], allDown: boolean, lastSuccessChannel: string|null, checkedAt: number },
 *   dueChannels: () => string[],
 *   probeDue: () => Promise<{ probed: string[], status: object }>,
 *   foregroundResume: () => { refetchAll: boolean, lastSuccessChannel: string|null },
 *   notificationPayload: (input: object) => object,
 * }} tracker.
 */
export function createPushHealth(options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now
  const channels = Array.isArray(options.channels) ? options.channels.map(assertChannel) : [...PUSH_CHANNELS]
  if (new Set(channels).size !== channels.length) throw new Error('dsh-mobile-v1: duplicate push channel')
  const minIntervalMs = Number.isFinite(options.minIntervalMs) && options.minIntervalMs > 0
    ? options.minIntervalMs
    : DEFAULT_PROBE_INTERVAL_MS
  const probe = typeof options.probe === 'function' ? options.probe : null
  /** @type {Map<string, {lastAttemptAt: number, lastAttemptOk: boolean, lastSuccessAt: number|null, errorCode: string}>} */
  const state = new Map()
  let lastSuccessChannel = null
  let allDownAcknowledged = false

  function status() {
    const rows = channels.map((channel) => {
      const entry = state.get(channel)
      let health = 'unknown'
      if (entry !== undefined) {
        if (entry.lastAttemptOk) health = 'healthy'
        else if (entry.lastSuccessAt !== null) health = 'degraded'
        else health = 'down'
      }
      return {
        channel,
        state: health,
        lastAttemptAt: entry?.lastAttemptAt ?? null,
        lastSuccessAt: entry?.lastSuccessAt ?? null,
        errorCode: entry?.errorCode ?? '',
      }
    })
    const attempted = rows.filter((row) => row.lastAttemptAt !== null)
    const allDown = rows.length > 0 && attempted.length === rows.length && rows.every((row) => row.state !== 'healthy')
    return { channels: rows, allDown, lastSuccessChannel, checkedAt: now() }
  }

  function record(channel, ok, details = {}) {
    assertChannel(channel)
    const at = Number.isFinite(details.at) ? details.at : now()
    const previous = state.get(channel)
    const entry = {
      lastAttemptAt: at,
      lastAttemptOk: ok === true,
      lastSuccessAt: ok === true ? at : (previous?.lastSuccessAt ?? null),
      errorCode: ok === true ? '' : String(details.errorCode ?? 'unavailable').slice(0, 64),
    }
    state.set(channel, entry)
    if (ok === true) {
      lastSuccessChannel = channel
      allDownAcknowledged = false
    } else if (previous?.lastAttemptOk === true) {
      allDownAcknowledged = false
    }
    return status()
  }

  function dueChannels() {
    const current = now()
    return channels.filter((channel) => {
      const entry = state.get(channel)
      return entry === undefined || current - entry.lastAttemptAt >= minIntervalMs
    })
  }

  async function probeDue() {
    if (probe === null) return { probed: [], status: status() }
    const due = dueChannels()
    const probed = []
    for (const channel of due) {
      let result
      try {
        result = await probe(channel)
      } catch (error) {
        result = { ok: false, errorCode: error instanceof Error ? error.message : 'probe-failed' }
      }
      record(channel, result?.ok === true, {
        errorCode: result?.ok === true ? '' : (result?.errorCode ?? 'probe-failed'),
      })
      probed.push(channel)
    }
    return { probed, status: status() }
  }

  function foregroundResume() {
    const snapshot = status()
    if (snapshot.allDown && !allDownAcknowledged) {
      allDownAcknowledged = true
      return { refetchAll: true, lastSuccessChannel }
    }
    return { refetchAll: false, lastSuccessChannel }
  }

  function notificationPayload(input) {
    if (input === null || typeof input !== 'object') throw new TypeError('dsh-mobile-v1: notification input must be an object')
    const releaseId = typeof input.releaseId === 'string' ? input.releaseId.trim().slice(0, 64) : ''
    const edition = input.edition === 'local' ? 'local' : 'remote'
    const instanceShort = safeShort(input.instanceId)
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId : ''
    const rawCaseId = typeof input.caseId === 'string' && input.caseId !== '' ? input.caseId.slice(0, 96) : ''
    const baseCase = rawCaseId === '' ? `${edition}:${instanceShort}:${sessionId}` : rawCaseId
    const caseId = releaseId === '' || baseCase.startsWith(`${releaseId}:`) ? baseCase : `${releaseId}:${baseCase}`
    const data = {
      ...(sessionId === '' ? {} : { sessionId }),
      ...(typeof input.rpcId === 'string' && input.rpcId !== '' ? { rpcId: input.rpcId.slice(0, 128) } : {}),
      ...(Number.isSafeInteger(input.eventSeq) ? { eventSeq: input.eventSeq } : {}),
      ...(Number.isSafeInteger(input.gatewaySeq) ? { gatewaySeq: input.gatewaySeq } : {}),
      ...(edition === 'local' ? { edition } : {}),
      ...(instanceShort === '' ? {} : { instanceShort }),
      ...(caseId === '' ? {} : { caseId }),
      ...(releaseId === '' ? {} : { releaseId }),
    }
    const dedupKey = dedupKeyOf(input)
    return redactValue({
      title: typeof input.title === 'string' ? input.title.slice(0, 120) : '',
      body: typeof input.body === 'string' ? input.body.slice(0, 300) : '',
      data,
      ...(dedupKey === '' ? {} : { dedupKey }),
      ...(input.deepLink === undefined ? {} : { deepLink: input.deepLink }),
    })
  }

  return { record, status, dueChannels, probeDue, foregroundResume, notificationPayload }
}
