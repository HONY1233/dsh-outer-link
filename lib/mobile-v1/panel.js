/**
 * Local-only operator page for v1 pairing.
 *
 * Served at `/__mobile_v1/pair` only for direct loopback requests; any proxy
 * forwarded request (`x-dsh-via`, `x-dsh-instance`, v1 cookies, forwarding
 * headers) is rejected. The page shows read-only status and a freshly issued
 * one-shot pairing QR, never credentials or Cloudflare tokens.
 * @module dsh-mobile-v1/panel
 */
import QRCode from 'qrcode'

import { resolveLocale } from './locale.js'
import { issuePairing } from './pairing.js'
import { DeviceStore } from './store.js'
import { evaluateRequestTrust } from './trust-fence.js'

const PANEL_PATH = '/__mobile_v1/pair'
const SUPPORTED_PANEL_LOCALES = Object.freeze(['zh-CN', 'zh', 'en'])

const PANEL_TEXT = Object.freeze({
  'zh-CN': Object.freeze({
    lang: 'zh-CN',
    title: 'DSH Mobile v1 配对',
    heading: 'DSH Mobile v1 配对',
    instance: '实例',
    pairedDevices: '已配对设备',
    unknown: '未知',
    hosting: '线路托管',
    continuity: '外壳 adopt（换代不断）',
    direct: '直建（旧外壳，重启后恢复不断）',
    noLines: '暂无宿主线路（可在 mobile-v1.json 配置 ingress/Cloudflare，或由手机手填地址）',
    scan: '请用 App 扫描下方一次性配对码（120 秒内有效）：',
    qrNote: '二维码包含一次性配对权限，请勿截图或转发。面板与 CLI 共用当前有效票据；撤销或过期后请重新生成。',
    localOnly: '仅本机直连可访问此页；接口前缀',
    period: '。',
  }),
  en: Object.freeze({
    lang: 'en',
    title: 'DSH Mobile v1 Pairing',
    heading: 'DSH Mobile v1 Pairing',
    instance: 'Instance',
    pairedDevices: 'Paired devices',
    unknown: 'unknown',
    hosting: 'Line hosting',
    continuity: 'shell adopt (survives generation swaps)',
    direct: 'direct (old shell; recovers after restart)',
    noLines: 'No host lines yet (configure ingress/Cloudflare in mobile-v1.json, or enter the address on the phone)',
    scan: 'Scan the one-time pairing code below with the app (valid for 120 seconds):',
    qrNote: 'The QR code carries one-time pairing authority; do not screenshot or share it. The panel and CLI share the active ticket; regenerate after revoking or expiry.',
    localOnly: 'Only direct loopback requests can view this page; API prefix',
    period: '.',
  }),
})

/**
 * Resolve the panel locale from an explicit tag or `Accept-Language` header.
 * Unsupported tags fall back to the existing zh-CN default.
 * @param {string|undefined} preferred - requested locale/header.
 * @returns {'zh-CN'|'en'} resolved presentation locale.
 */
export function resolvePanelLocale(preferred) {
  const resolved = resolveLocale(preferred, {
    supported: [...SUPPORTED_PANEL_LOCALES],
    defaultLocale: 'zh-CN',
  })
  return resolved === 'en' ? 'en' : 'zh-CN'
}

function isLoopbackSocket(req) {
  const raw = String(req?.socket?.remoteAddress ?? '').toLowerCase()
  const address = raw.startsWith('::ffff:') ? raw.slice(7) : raw
  return address === '::1' || address === '0:0:0:0:0:0:0:1' || address.startsWith('127.')
}

function trustedLocal(req) {
  if (!isLoopbackSocket(req)) return false
  const headers = req?.headers && typeof req.headers === 'object' ? req.headers : {}
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase()
    if (lower === 'x-dsh-via') return false
    if (lower === 'x-dsh-instance' && String(value ?? '').trim() !== '') return false
    if (/^(?:forwarded|x-forwarded-|x-real-ip|via|true-client-ip|cf-connecting-ip)$/.test(lower) && String(value ?? '').trim() !== '') return false
  }
  const cookie = String(headers.cookie ?? '')
  if (/(?:^|;\s*)dsh_(?:pair|lan)=/.test(cookie)) return false
  const host = String(headers.host ?? '')
  if (host !== '') {
    try {
      const hostname = new URL(`http://${host}`).hostname.toLowerCase().replace(/^\[|\]$/g, '')
      if (!(hostname === 'localhost' || hostname === '::1' || hostname.startsWith('127.'))) return false
    } catch {
      return false
    }
  }
  const decision = evaluateRequestTrust(req, { trustedHosts: [], allowLoopback: true })
  return decision.ok
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function deviceCount() {
  try {
    return new DeviceStore().list().length
  } catch {
    return null
  }
}

/**
 * Build the pair page HTML.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - normalized config.
 * @param {object} lines - mounted lines result.
 * @param {{ locale?: string, acceptLanguage?: string }} [options] - presentation locale inputs.
 * @returns {Promise<string>} HTML page.
 */
export async function renderPairPage(config, lines, options = {}) {
  const locale = resolvePanelLocale(options.locale ?? options.acceptLanguage)
  const text = PANEL_TEXT[locale]
  const hostLines = typeof lines?.lines === 'function' ? lines.lines() : []
  const urls = hostLines.map((line) => line.url)
  const pairing = issuePairing({
    instanceId: config.instanceId,
    urls,
    ...(config.instanceName === '' ? {} : { name: config.instanceName }),
  })
  const svg = await QRCode.toString(pairing.uri, { type: 'svg', errorCorrectionLevel: 'M', margin: 2, width: 360 })
  const status = typeof lines?.status === 'function' ? lines.status() : {}
  const lineRows = hostLines.length === 0
    ? `<li>${escapeHtml(text.noLines)}</li>`
    : hostLines.map((line) => `<li>${escapeHtml(line.name)}${colon}<code>${escapeHtml(line.url)}</code></li>`).join('')
  const count = deviceCount()
  const colon = locale === 'en' ? ': ' : '：'
  const openParen = locale === 'en' ? ' (' : '（'
  const closeParen = locale === 'en' ? ')' : '）'
  return `<!doctype html>
<html lang="${text.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(text.title)}</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;padding:24px;background:#111;color:#eee;line-height:1.5}
main{max-width:560px;margin:0 auto}
h1{font-size:20px}
section{margin:16px 0;padding:16px;border:1px solid #333;border-radius:12px;background:#1a1a1a}
code{word-break:break-all;color:#9cf}
.qr{display:flex;justify-content:center;background:#fff;border-radius:12px;padding:12px}
.qr svg{width:100%;max-width:320px;height:auto}
.muted{opacity:.7;font-size:13px}
</style>
</head>
<body>
<main>
<h1>${escapeHtml(text.heading)}</h1>
<section>
<p>${escapeHtml(text.instance)}${colon}<strong>${escapeHtml(config.instanceId)}</strong>${config.instanceName ? `${openParen}${escapeHtml(config.instanceName)}${closeParen}` : ''}</p>
<p>${escapeHtml(text.pairedDevices)}${colon}${count === null ? escapeHtml(text.unknown) : count}</p>
<p>${escapeHtml(text.hosting)}${colon}${escapeHtml(status.continuity === true ? text.continuity : text.direct)}</p>
<ul>${lineRows}</ul>
</section>
<section>
<p>${escapeHtml(text.scan)}</p>
<div class="qr">${svg}</div>
<p class="muted">${escapeHtml(text.qrNote)}</p>
</section>
<section class="muted">
<p>${escapeHtml(text.localOnly)} <code>${escapeHtml(config.basePath)}</code>${escapeHtml(text.period)}</p>
</section>
</main>
</body>
</html>`
}

/**
 * Register the local-only pair panel route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - normalized config.
 * @param {object} lines - mounted lines result.
 * @returns {void}
 */
export function installPanelRoute(ctx, config, lines) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PANEL_PATH,
    auth: 'anonymous',
    handler: async (req, res) => {
      if (!trustedLocal(req)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ ok: false, error: { code: 'local-only', message: '仅本机可访问' } }))
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET, HEAD', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ ok: false, error: { code: 'method-not-allowed', message: '仅支持 GET' } }))
        return
      }
      try {
        const html = await renderPairPage(config, lines, {
          acceptLanguage: req.headers?.['accept-language'],
        })
        const body = Buffer.from(html, 'utf8')
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store' })
        res.end(req.method === 'HEAD' ? undefined : body)
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(error instanceof Error ? error.message : 'panel failed')
      }
    },
  }), 'dsh-mobile-v1: pair panel')
}
