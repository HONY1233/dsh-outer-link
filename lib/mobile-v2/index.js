/**
 * DSH mobile gateway (v2), embedded as a subtree of the dsh-outer-link fork.
 *
 * Two entry points:
 * - `mountMobileV2(ctx, host)` reads `<DSH_HOME>/mobile-v2.json`; disabled by
 *   default, malformed config leaves v1 untouched.
 * - `apply(ctx, config)` keeps the standalone/test entry point: it mounts v2
 *   directly with an explicit config (enabled unless passed false).
 *
 * Registration goes through `ctx.effect()` so every route is removed with the
 * plugin fiber, per the DSH registration rule.
 * @module dsh-mobile-v2
 */
import { startDiscovery } from './discovery.js'
import { installCloudflare } from './cloudflare.js'
import { installIngress } from './ingress.js'
import { installInteractionAnswerers } from './interactions.js'
import { mountV2Lines } from './lines.js'
import { installPanelRoute } from './panel.js'
import { registerRoutes } from './routes.js'
import { installRtc } from './rtc/register.js'
import { DEFAULT_CONFIG, loadConfig, normalizeConfig } from './config.js'

export { DEFAULT_CONFIG, loadConfig, normalizeConfig }

/** Cordis plugin name. */
export const name = 'dsh-mobile-v2'

/** The gateway needs the HTTP carrier and nothing else. */
export const inject = ['webServer']

/**
 * Legacy/direct mount used by tests and standalone deployments.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {Record<string, unknown>} [config] - profile config.
 * @returns {ReturnType<typeof normalizeConfig>} normalized config.
 */
export function apply(ctx, config = {}) {
  const normalized = normalizeConfig({ ...config, enabled: config.enabled ?? true })
  const cloudflare = installCloudflare(ctx, normalized)
  registerRoutes(ctx, normalized, { hostLines: cloudflare.lines })
  installInteractionAnswerers(ctx)
  if (normalized.rtc.enabled) installRtc(ctx, normalized)
  installIngress(ctx, normalized)
  startDiscovery(ctx, normalized)
  return normalized
}

/**
 * Mount v2 inside the fork's implementation generation.
 *
 * `host` supplies live host facts rather than v1 state: the instance identity
 * and a cached web port (captured by the caller at mount time so a provider
 * never closes over a dead context after a hot swap).
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ instanceId?: string, instanceName?: string, webPort?: number }} [host] - host facts.
 * @returns {{ config: ReturnType<typeof normalizeConfig>, lines: Function, enabled: boolean } | null} mount result, or null on config error.
 */
export function mountMobileV2(ctx, host = {}) {
  const logger = ctx.logger ?? console
  let config
  try {
    config = loadConfig(host)
  } catch (error) {
    logger.error?.(`dsh-mobile-v2: config rejected: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
  if (!config.enabled) return { config, lines: () => [], enabled: false, continuity: true }
  const lines = mountV2Lines(ctx, config, host)
  registerRoutes(ctx, config, {
    hostLines: lines.lines,
    restartRequiredForContinuity: lines.continuity === false,
  })
  installPanelRoute(ctx, config, lines)
  installInteractionAnswerers(ctx)
  return {
    config,
    lines: lines.lines,
    status: lines.status,
    doors: lines.doors,
    continuity: lines.continuity,
    enabled: true,
  }
}
