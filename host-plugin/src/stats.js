/**
 * Session statistics: whole-log turn/step counts, wall times, token usage and
 * context pressure.
 *
 * The Host owns these as session projections; this module reads them through
 * `session.projections` instead of re-counting events on the phone. A host
 * without the projection unit returns `null` fields rather than invented
 * numbers.
 * @module dsh-mobile-gateway/stats
 */

/** Bound one projection read; the Host reads `signal.aborted` directly. */
const READ_TIMEOUT_MS = 15_000

/**
 * @param {object} ctx - plugin context.
 * @param {string} name - service name.
 * @returns {any|null} the service, or null.
 */
function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

/**
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @returns {Promise<Record<string, unknown>>} projection values by key.
 */
async function readProjections(ctx, sessionId) {
  const gateway = serviceOf(ctx, 'typertGateway')
  if (gateway === null || typeof gateway.invoke !== 'function') return {}
  const peer = serviceOf(ctx, 'connection')?.browserPeer ?? null
  const result = await gateway.invoke({
    namespace: 'session',
    method: 'projections',
    args: { request: { sessionId } },
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    ...(peer === null ? {} : { peer }),
  })
  const values = result?.values
  return values !== null && typeof values === 'object' ? values : {}
}

/**
 * @param {unknown} value - raw projection.
 * @returns {Record<string, number>|null} validated totals, or null.
 */
function statsOf(value) {
  if (value === null || typeof value !== 'object') return null
  const keys = ['turns', 'steps', 'llmMs', 'toolMs', 'ttftMs', 'ttftSteps', 'decodeMs', 'decodeTokens']
  const out = {}
  for (const key of keys) {
    const field = value[key]
    if (typeof field !== 'number' || !Number.isFinite(field) || field < 0) return null
    out[key] = key.endsWith('Ms') ? Math.round(field) : field
  }
  return out
}

/**
 * @param {unknown} value - raw projection.
 * @returns {Record<string, number>|null} four disjoint token buckets, or null.
 */
function tokensOf(value) {
  if (value === null || typeof value !== 'object') return null
  const buckets = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
  const out = {}
  for (const key of buckets) {
    const field = value[key]
    if (typeof field !== 'number' || !Number.isFinite(field) || field < 0) return null
    out[key] = field
  }
  out.totalTokens = out.uncachedInputTokens + out.outputTokens + out.cacheReadTokens + out.cacheWriteTokens
  return out
}

/**
 * @param {unknown} value - raw projection.
 * @returns {Record<string, number>|null} present pressure fields, or null.
 */
function pressureOf(value) {
  if (value === null || typeof value !== 'object') return null
  const out = {}
  for (const key of ['pressureTokens', 'projectedTokens', 'contextWindow']) {
    const field = value[key]
    if (typeof field === 'number' && Number.isFinite(field) && field >= 0) out[key] = field
  }
  return Object.keys(out).length === 0 ? null : out
}

/**
 * Read one session's statistics.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @returns {Promise<object>} contract stats body.
 */
export async function readSessionStats(ctx, sessionId) {
  const values = await readProjections(ctx, sessionId)
  return {
    ok: true,
    sessionId,
    stats: statsOf(values.sessionStats),
    tokens: tokensOf(values.tokenUsage),
    pressure: pressureOf(values.contextPressure),
  }
}
