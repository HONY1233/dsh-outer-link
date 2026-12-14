/**
 * Local-only operator page for v2 pairing.
 *
 * Served at `/__mobile_v2/pair` only for direct loopback requests; any proxy
 * forwarded request (`x-dsh-via`, `x-dsh-instance`, v1 cookies, forwarding
 * headers) is rejected. The page shows read-only status and a freshly issued
 * one-shot pairing QR, never credentials or Cloudflare tokens.
 * @module dsh-mobile-v2/panel
 */
import QRCode from 'qrcode'

import { issuePairing } from './pairing.js'
import { DeviceStore } from './store.js'

const PANEL_PATH = '/__mobile_v2/pair'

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
  return true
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
 * @returns {Promise<string>} HTML page.
 */
export async function renderPairPage(config, lines) {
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
    ? '<li>暂无宿主线路（可在 mobile-v2.json 配置 ingress/Cloudflare，或由手机手填地址）</li>'
    : hostLines.map((line) => `<li>${escapeHtml(line.name)}：<code>${escapeHtml(line.url)}</code></li>`).join('')
  const count = deviceCount()
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DSH Mobile v2 配对</title>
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
<h1>DSH Mobile v2 配对</h1>
<section>
<p>实例：<strong>${escapeHtml(config.instanceId)}</strong>${config.instanceName ? `（${escapeHtml(config.instanceName)}）` : ''}</p>
<p>已配对设备：${count === null ? '未知' : count}</p>
<p>线路托管：${status.continuity === true ? '外壳 adopt（换代不断）' : '直建（旧外壳，重启后恢复不断）'}</p>
<ul>${lineRows}</ul>
</section>
<section>
<p>请用 App 扫描下方一次性配对码（120 秒内有效）：</p>
<div class="qr">${svg}</div>
<p class="muted">二维码包含一次性配对权限，请勿截图或转发。刷新本页会生成新票据并使上一张失效。</p>
</section>
<section class="muted">
<p>仅本机直连可访问此页；接口前缀 <code>${escapeHtml(config.basePath)}</code>。</p>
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
        const html = await renderPairPage(config, lines)
        const body = Buffer.from(html, 'utf8')
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store' })
        res.end(req.method === 'HEAD' ? undefined : body)
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(error instanceof Error ? error.message : 'panel failed')
      }
    },
  }), 'dsh-mobile-v2: pair panel')
}
