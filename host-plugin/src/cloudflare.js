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
 * the DeepSeek Harness web origin, so the Host rewrite and path allowlist still apply.
 * @module dsh-mobile-gateway/cloudflare
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'

const QUICK_URL = /https:\/\/[a-z0-9][a-z0-9-]*\.trycloudflare\.com/i
const MAX_RESTART_MS = 30_000
const TOKEN_KEYS = new Set(['CLOUDFLARE_TUNNEL_TOKEN', 'TUNNEL_TOKEN', 'token'])

/**
 * Resolve the named-tunnel token from inline config or a secret file.
 * A token file may contain a raw token or `KEY=VALUE` lines; only the
 * dedicated tunnel-token keys are accepted so an unrelated env file cannot be
 * used by accident. The value is never logged or returned in state.
 * @param {{ token?: string, tokenFile?: string }} settings - cloudflare config.
 * @returns {string} token, or empty when unavailable.
 */
export function resolveTunnelToken(settings) {
  const inline = typeof settings.token === 'string' ? settings.token.trim() : ''
  if (inline !== '') return inline
  const file = typeof settings.tokenFile === 'string' ? settings.tokenFile.trim() : ''
  if (file === '') return ''
  const text = readFileSync(file, 'utf8')
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const at = line.indexOf('=')
    if (at === -1) return line
    const key = line.slice(0, at).trim()
    if (TOKEN_KEYS.has(key)) return line.slice(at + 1).trim()
  }
  return ''
}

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
 * @param {{ target: string, token?: string, edgeIpVersion?: string, protocol?: string }} input
 * @returns {string[]}
 */
export function cloudflaredArgs(mode, { target, token = '', edgeIpVersion = '', protocol = '' }) {
  const edge = edgeIpVersion === '4' || edgeIpVersion === '6' ? ['--edge-ip-version', edgeIpVersion] : []
  const transport = protocol === 'auto' || protocol === 'quic' || protocol === 'http2' ? ['--protocol', protocol] : []
  if (mode === 'named') {
    return ['tunnel', '--no-autoupdate', '--loglevel', 'info', ...edge, ...transport, 'run', '--token', token]
  }
  return ['tunnel', '--no-autoupdate', '--loglevel', 'info', ...edge, ...transport, '--url', target]
}

/**
 * Start the configured tunnel and publish its URL as a host line.
 *
 * Returns a provider even when disabled so callers can call `lines()`
 * unconditionally; `lines()` then yields an empty array.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ ingress: { enabled: boolean, host: string, port: number }, cloudflare: {
 *   enabled: boolean, mode: 'quick' | 'named', binary: string, token: string,
 *   tokenFile?: string, edgeIpVersion?: string, protocol?: string, hostname: string, name: string,
 * }}} config
 * @returns {{ lines: () => Array<{ url: string, name: string, transport: 'http', source: 'host' }> }}
 */
export function installCloudflare(ctx, config) {
  const settings = config.cloudflare
  if (!settings.enabled) return { lines: () => [] }

  const logger = ctx.logger ?? console
  const target = `http://127.0.0.1:${config.ingress.port}`
  const label = settings.mode === 'named'
    ? (settings.name || 'Cloudflare')
    : (settings.name || 'Cloudflare 快速隧道')

  /** @type {string} */
  let url = settings.mode === 'named' ? `https://${settings.hostname}` : ''
  let child = null
  let retry = null
  let restartMs = 1_000
  let disposed = false

  const publish = (next) => {
    if (next && next !== url) logger.info?.('cloudflare line ready', { mode: settings.mode, url: next })
    url = next
  }

  const scheduleRestart = () => {
    if (disposed) return
    retry = setTimeout(() => {
      retry = null
      start()
    }, restartMs)
    restartMs = Math.min(restartMs * 2, MAX_RESTART_MS)
  }

  function start() {
    if (disposed) return
    let token = ''
    if (settings.mode === 'named') {
      if (settings.hostname === '') {
        logger.warn?.('cloudflare named tunnel needs hostname')
        return
      }
      try {
        token = resolveTunnelToken(settings)
      } catch (error) {
        logger.warn?.('cloudflare token file failed', { error: error.message })
        scheduleRestart()
        return
      }
      if (token === '') {
        logger.warn?.('cloudflare named tunnel needs token or tokenFile')
        scheduleRestart()
        return
      }
    }
    if (!config.ingress.enabled) {
      // Without the ingress there is no allowlisted entry to expose.
      logger.warn?.('cloudflare needs ingress.enabled; tunnel not started')
      return
    }
    const args = cloudflaredArgs(settings.mode, {
      target,
      token,
      ...(typeof settings.edgeIpVersion === 'string' ? { edgeIpVersion: settings.edgeIpVersion } : {}),
      ...(typeof settings.protocol === 'string' ? { protocol: settings.protocol } : {}),
    })
    let spawned
    try {
      spawned = spawn(settings.binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      logger.warn?.('cloudflared spawn failed', { error: error.message })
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
      logger.warn?.('cloudflared failed', { error: error.message })
    })
    spawned.on('exit', (code, signal) => {
      child = null
      if (disposed) return
      if (settings.mode === 'quick') publish('')
      logger.warn?.('cloudflared exited', { code, signal })
      scheduleRestart()
    })
  }

  ctx.effect(() => {
    start()
    return () => {
      disposed = true
      if (retry) clearTimeout(retry)
      retry = null
      child?.kill('SIGTERM')
      child = null
    }
  })

  return {
    lines: () => (url === ''
      ? []
      : [{ url, name: label, transport: 'http', source: 'host', stable: settings.mode !== 'quick' }]),
  }
}
