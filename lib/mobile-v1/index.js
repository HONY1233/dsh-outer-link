/**
 * DSH mobile gateway (v1), embedded as a subtree of the dsh-outer-link fork.
 *
 * Two entry points:
 * - `mountMobileV1(ctx, host)` reads `<DSH_HOME>/mobile-v1.json`; disabled by
 *   default, malformed config leaves v1 untouched.
 * - `apply(ctx, config)` keeps the standalone/test entry point: it mounts v1
 *   directly with an explicit config (enabled unless passed false).
 *
 * Registration goes through `ctx.effect()` so every route is removed with the
 * plugin fiber, per the DSH registration rule.
 * @module dsh-mobile-v1
 */
import { startDiscovery } from './discovery.js'
import { installCloudflare } from './cloudflare.js'
import { installIngress } from './ingress.js'
import { installInteractionAnswerers } from './interactions.js'
import { mountV1Lines } from './lines.js'
import { installPanelRoute } from './panel.js'
import { createProviderService, registerProviderPanelRoutes } from './providers.js'
import { createProviderRuntime } from './provider-runtime.js'
import { registerRoutes } from './routes.js'
import { installRtc } from './rtc/register.js'
import { DEFAULT_CONFIG, dshHome, loadConfig, normalizeConfig } from './config.js'
import { join } from 'node:path'

export { DEFAULT_CONFIG, loadConfig, normalizeConfig }

/** Cordis plugin name. */
export const name = 'dsh-mobile-v1'

/** The gateway needs the HTTP carrier and nothing else. */
export const inject = ['webServer']

/**
 * Legacy/direct mount used by tests and standalone deployments.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {Record<string, unknown>} [config] - profile config.
 * @returns {ReturnType<typeof normalizeConfig>} normalized config.
 */
export function apply(ctx, config = {}, options = {}) {
  const normalized = normalizeConfig({ ...config, enabled: config.enabled ?? true })
  const cloudflare = installCloudflare(ctx, normalized)
  registerRoutes(ctx, normalized, {
    hostLines: cloudflare.lines,
    ...(options.diagnostics === undefined ? {} : { diagnostics: options.diagnostics }),
  })
  installInteractionAnswerers(ctx)
  if (normalized.rtc.enabled) installRtc(ctx, normalized)
  installIngress(ctx, normalized)
  startDiscovery(ctx, normalized)
  return normalized
}

/**
 * Mount v1 inside the fork's implementation generation.
 *
 * `host` supplies live host facts rather than v1 state: the instance identity
 * and a cached web port (captured by the caller at mount time so a provider
 * never closes over a dead context after a hot swap).
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ instanceId?: string, instanceName?: string, webPort?: number }} [host] - host facts.
 * @returns {{ config: ReturnType<typeof normalizeConfig>, lines: Function, enabled: boolean } | null} mount result, or null on config error.
 */
export function mountMobileV1(ctx, host = {}) {
  const logger = ctx.logger ?? console
  let config
  try {
    config = loadConfig(host)
  } catch (error) {
    logger.error?.(`dsh-mobile-v1: config rejected: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
  if (!config.enabled) return { config, lines: () => [], enabled: false, continuity: true }
  const providers = createProviderService({
    statePath: join(dshHome(), 'storages', 'dsh-mobile-v1', 'providers.json'),
    ...(host.providerAudit === undefined ? {} : { audit: host.providerAudit }),
  })
  let providerRuntime = null
  const refreshProviders = () => {
    if (providerRuntime === null) return
    try {
      providerRuntime.refresh()
    } catch (error) {
      logger.warn?.(`dsh-mobile-v1: provider discovery failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const providerLines = () => {
    refreshProviders()
    return providers.lines()
  }
  const lines = mountV1Lines(ctx, config, { ...host, providerLines })
  providerRuntime = createProviderRuntime({ config, service: providers, doors: lines.doors, logger })
  refreshProviders()
  registerRoutes(ctx, config, {
    hostLines: lines.lines,
    linesRevision: providers.linesRevision,
    restartRequiredForContinuity: lines.continuity === false,
    ...(host.diagnostics === undefined ? {} : { diagnostics: host.diagnostics }),
  })
  registerProviderPanelRoutes(ctx, providers, {
    ...(host.providerPanelCookie ? { cookie: host.providerPanelCookie } : {}),
    refresh: refreshProviders,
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
    providers,
    providerRuntime,
  }
}
