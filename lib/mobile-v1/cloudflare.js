/**
 * Cloudflare line, managed on the host.
 *
 * Two tiers share one ingress: `quick` starts a throwaway
 * `trycloudflare.com` tunnel for validation; `named` runs a pre-created
 * tunnel whose public hostname already points at the mobile ingress. The
 * token stays here — the phone only receives the resulting URL through
 * `capabilities.lines`.
 *
 * Cloudflare reaches the mobile ingress (`ingress.host:ingress.port`), never
 * the DSH web origin, so the Host rewrite and path allowlist still apply.
 * The door owns the child process and is reusable across plugin generations;
 * `installCloudflare` is the legacy effect-scoped wrapper.
 * @module dsh-mobile-v1/cloudflare
 */
import { spawn } from 'node:child_process'

const QUICK_URL = /https:\/\/[a-z0-9][a-z0-9-]*\.trycloudflare\.com/i
const MAX_RESTART_MS = 30_000

/**
 * Extract the public URL cloudflared prints for a quick tunnel.
 * @param {string} line - one stdout/stderr line.
 * @returns {string | null} URL or null.
 */
export function parseQuickUrl(line) {
  const match = QUICK_URL.exec(String(line))
  return match ? match[0].toLowerCase() : null
}

/**
 * Arguments for each mode. Exported so the token never has to be interpolated
 * into a log line and tests can pin the shape.
 * @param {'quick' | 'named'} mode
 * @param {{ target: string, token?: string, edgeIpVersion?: string }} input
 * @returns {string[]}
 */
export function cloudflaredArgs(mode, { target, token = '', edgeIpVersion = 'auto' }) {
  const common = ['tunnel', '--no-autoupdate', '--loglevel', 'info']
  if (edgeIpVersion === '4' || edgeIpVersion === '6') common.push('--edge-ip-version', edgeIpVersion)
  if (mode === 'named') {
    return [...common, 'run', '--token', token]
  }
  return [...common, '--url', target]
}

/**
 * Origin cloudflared should forward to: the mobile ingress, on the host it
 * actually listens on. Wildcards map to loopback; a specific tailnet/LAN
 * bind address is kept so the tunnel does not hit a closed loopback port.
 * @param {{ ingress?: { host?: string, port?: number } }} config - normalized config.
 * @returns {string} ingress origin.
 */
export function ingressTarget(config) {
  const host = String(config?.ingress?.host ?? '127.0.0.1')
  const port = Number(config?.ingress?.port ?? 51887)
  const mapped = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host
  const reachable = mapped.includes(':') && !mapped.startsWith('[') ? `[${mapped}]` : mapped
  return `http://${reachable}:${port}`
}

function providerValue(bag, key) {
  const fn = bag && typeof bag.provider === 'function' ? bag.provider(key) : null
  if (typeof fn !== 'function') return undefined
  try {
    return fn()
  } catch {
    return undefined
  }
}

/**
 * Create the Cloudflare door. When enabled the tunnel starts immediately.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - normalized config.
 * @param {object} [bag] - provider bag (`logger`).
 * @returns {{ start: () => void, stop: () => void, lines: () => object[], status: () => object }} door.
 */
export function createCloudflareDoor(config, bag = {}) {
  const settings = config.cloudflare
  const label = settings.mode === 'named'
    ? (settings.name || 'Cloudflare')
    : (settings.name || 'Cloudflare 快速隧道')
  const getLogger = () => providerValue(bag, 'logger') ?? console

  let url = settings.mode === 'named' && settings.hostname !== '' ? `https://${settings.hostname}` : ''
  let child = null
  let retry = null
  let restartMs = 1_000
  let disposed = false
  let started = false
  let lastError = ''

  const publish = (next) => {
    if (next && next !== url) getLogger().info?.('cloudflare line ready', { mode: settings.mode, url: next })
    url = next
  }

  const scheduleRestart = () => {
    if (disposed || !settings.enabled) return
    retry = setTimeout(() => {
      retry = null
      spawnTunnel()
    }, restartMs)
    restartMs = Math.min(restartMs * 2, MAX_RESTART_MS)
    retry.unref?.()
  }

  function spawnTunnel() {
    if (disposed || !settings.enabled) return
    if (settings.mode === 'named' && (settings.token === '' || settings.hostname === '')) {
      lastError = 'named tunnel needs token and hostname'
      getLogger().warn?.('cloudflare named tunnel needs token and hostname')
      return
    }
    if (!config.ingress.enabled) {
      // Without the ingress there is no allowlisted entry to expose.
      lastError = 'ingress disabled'
      getLogger().warn?.('cloudflare needs ingress.enabled; tunnel not started')
      return
    }
    const target = ingressTarget(config)
    const args = cloudflaredArgs(settings.mode, {
      target,
      token: settings.token,
      edgeIpVersion: settings.edgeIpVersion ?? 'auto',
    })
    let spawned
    try {
      spawned = spawn(settings.binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      getLogger().warn?.('cloudflared spawn failed', { error: lastError })
      scheduleRestart()
      return
    }
    child = spawned
    restartMs = 1_000
    if (settings.mode === 'named') publish(`https://${settings.hostname}`)

    const onData = (chunk) => {
      if (settings.mode !== 'quick') return
      for (const line of String(chunk).split(/\r?\n/)) {
        const found = parseQuickUrl(line)
        if (found) publish(found)
      }
    }
    spawned.stdout.on('data', onData)
    spawned.stderr.on('data', onData)
    spawned.on('error', (error) => {
      lastError = error instanceof Error ? error.message : String(error)
      getLogger().warn?.('cloudflared failed', { error: lastError })
    })
    spawned.on('exit', (code, signal) => {
      if (child === spawned) child = null
      if (disposed) return
      if (settings.mode === 'quick') publish('')
      getLogger().warn?.('cloudflared exited', { code, signal })
      scheduleRestart()
    })
  }

  function start() {
    if (started) return
    started = true
    if (settings.enabled) spawnTunnel()
  }

  function stop() {
    disposed = true
    if (retry) clearTimeout(retry)
    retry = null
    if (child) {
      try { child.kill('SIGTERM') } catch { /* already gone */ }
      child = null
    }
  }

  start()

  return {
    start,
    stop,
    lines: () => (url === '' ? [] : [{ url, name: label, transport: 'http', source: 'host' }]),
    status: () => ({
      enabled: settings.enabled,
      mode: settings.mode,
      ready: url !== '',
      running: child !== null,
      rotates: settings.mode === 'quick',
      ...(url === '' ? {} : { url }),
      ...(lastError === '' ? {} : { error: lastError }),
    }),
  }
}

/**
 * Legacy effect-scoped mount used by standalone/test callers.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - normalized config.
 * @returns {{ start: () => void, stop: () => void, lines: () => object[], status: () => object }} door.
 */
export function installCloudflare(ctx, config) {
  const settings = config.cloudflare
  if (!settings.enabled) {
    return {
      start: () => {},
      stop: () => {},
      lines: () => [],
      status: () => ({ enabled: false, mode: settings.mode, ready: false, running: false, rotates: settings.mode === 'quick' }),
    }
  }
  const logger = ctx.logger ?? console
  const door = createCloudflareDoor(config, {
    provider: (key) => (key === 'logger' ? () => logger : null),
  })
  ctx.effect(() => () => door.stop())
  return door
}
