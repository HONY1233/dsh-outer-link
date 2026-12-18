/**
 * External-channel provider publication and localOnly login panel (M2-06/M2-07).
 *
 * Four host-side providers own the five external channels: Tailscale
 * (`tailnet`), Cloudflare named tunnel (`cloudflared`), ZeroNews (`zeronews`)
 * and iepose (`iepose-map` / `iepose-mesh`). Provider clients and credentials
 * never enter this module: records hold only an opaque credential reference
 * handed to an optional host credential sink, never returned in status, lines,
 * audit or diagnostics. Provider panel states are a closed five-state machine
 * and do not leak into `capabilities` or `ConnectionLine` derivation; writes
 * only advance the monotonic `linesRevision`.
 * @module dsh-mobile-v1/providers
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { ACCESS_LAYERS, LINE_CHANNELS, normalizeLineMetadata } from './diagnostics.js'
import { verifySixStepCookie } from './auth/official-cookie.js'
import { sendError, sendJson } from './http.js'

/** Provider identifiers accepted by the panel. */
export const PROVIDERS = Object.freeze(['tailnet', 'cloudflared', 'zeronews', 'iepose'])

/** Five-state provider panel state machine. */
export const PROVIDER_STATES = Object.freeze(['absent', 'authorizing', 'online', 'degraded', 'revoked'])

/** Channels each provider may publish. */
export const PROVIDER_CHANNELS = Object.freeze({
  tailnet: Object.freeze(['tailnet']),
  cloudflared: Object.freeze(['cloudflared']),
  zeronews: Object.freeze(['zeronews']),
  iepose: Object.freeze(['iepose-map', 'iepose-mesh']),
})

/** Closed panel actions. */
export const PANEL_ACTIONS = Object.freeze(['login', 'bind', 'degrade', 'recover', 'unbind', 'reset'])

const TRANSITIONS = Object.freeze({
  absent: new Set(['authorizing']),
  authorizing: new Set(['online', 'absent', 'revoked']),
  online: new Set(['degraded', 'revoked']),
  degraded: new Set(['online', 'revoked']),
  revoked: new Set(['authorizing', 'absent']),
})

const ACTION_TRANSITIONS = Object.freeze({
  login: { from: ['absent', 'revoked', 'authorizing'], to: 'authorizing' },
  bind: { from: ['authorizing'], to: 'online' },
  degrade: { from: ['online'], to: 'degraded' },
  recover: { from: ['degraded'], to: 'online' },
  unbind: { from: ['authorizing', 'online', 'degraded', 'revoked'], to: 'revoked' },
  reset: { from: ['revoked', 'absent'], to: 'absent' },
})

const CHANNEL_ACCESS_LAYERS = Object.freeze({
  zeronews: Object.freeze(['basic-auth', 'ip-allowlist', 'geo-fence']),
  'iepose-map': Object.freeze(['geo-fence', 'access-password', 'source-limit']),
  'iepose-mesh': Object.freeze(['access-password', 'source-limit']),
  tailnet: Object.freeze([]),
  cloudflared: Object.freeze([]),
})

function providerOf(provider) {
  if (!PROVIDERS.includes(provider)) throw new Error('dsh-mobile-v1: unknown provider')
  return provider
}

function redactUrlForError() {
  return 'provider endpoint is invalid'
}

/**
 * Validate an optional credential reference. The value itself is opaque and is
 * never stored in the provider record or returned anywhere.
 * @param {unknown} ref - candidate reference.
 * @returns {string|undefined} validated reference.
 */
function validateCredentialRef(ref) {
  if (ref === undefined || ref === null || ref === '') return undefined
  if (typeof ref !== 'string' || !/^[A-Za-z0-9_.:/-]{1,256}$/.test(ref)) {
    throw panelError(400, 'bad-request', 'credentialRef 格式无效')
  }
  return ref
}

function panelError(status, code, message, details = {}) {
  const error = new Error(message)
  error.status = status
  error.code = code
  error.details = details
  return error
}

function validateChannelRow(provider, channel, raw) {
  if (!PROVIDER_CHANNELS[provider].includes(channel)) {
    throw panelError(400, 'bad-request', `${provider} 不能发布通道 ${channel}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw panelError(400, 'bad-request', '通道配置必须是对象')
  }
  const url = typeof raw.url === 'string' ? raw.url.trim() : ''
  if (url === '') throw panelError(400, 'bad-request', '通道需要 url')
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw panelError(400, 'bad-request', redactUrlForError())
  }
  // Credentials in a published line URL would leak through capabilities.lines.
  if (parsed.username !== '' || parsed.password !== '') {
    throw panelError(400, 'bad-request', '通道 URL 不能包含凭据')
  }
  const httpsRequired = channel === 'zeronews' || channel === 'iepose-map'
  if (httpsRequired && parsed.protocol !== 'https:') {
    throw panelError(400, 'bad-request', `${channel} 只接受 HTTPS 入口`)
  }
  if (channel !== 'iepose-mesh' && !['https:', 'http:'].includes(parsed.protocol)) {
    throw panelError(400, 'bad-request', '通道只支持 http/https')
  }
  if (channel === 'iepose-mesh') {
    const host = parsed.hostname.toLowerCase()
    if (httpsRequired || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
      throw panelError(400, 'bad-request', 'iepose-mesh 只接受组网地址')
    }
    // Virtual mesh address must stay in 100.64.0.0/10; never loopback/trustedHosts.
    const parts = host.split('.')
    const secondOctet = parts.length === 4 ? Number(parts[1]) : NaN
    if (parts.length !== 4 || parts[0] !== '100' || !parts.slice(1).every((part) => /^\d+$/.test(part)) || !(secondOctet >= 64 && secondOctet <= 127)) {
      throw panelError(400, 'bad-request', 'iepose-mesh 需要 100.x 虚拟组网地址')
    }
  }
  const accessLayer = raw.accessLayer === undefined ? [] : raw.accessLayer
  if (!Array.isArray(accessLayer) || accessLayer.some((item) => !ACCESS_LAYERS.includes(item))) {
    throw panelError(400, 'bad-request', 'accessLayer 含未知值')
  }
  for (const layer of accessLayer) {
    if (!CHANNEL_ACCESS_LAYERS[channel].includes(layer)) {
      throw panelError(400, 'bad-request', `${channel} 不支持门禁 ${layer}`)
    }
  }
  if (raw.quota !== undefined) {
    if (raw.quota === null || typeof raw.quota !== 'object' || Array.isArray(raw.quota)) {
      throw panelError(400, 'bad-request', 'quota 必须是对象')
    }
    if (raw.quota.exhausted === true) throw panelError(409, 'QUOTA_EXHAUSTED', '通道配额已耗尽')
  }
  if (raw.regionRejected === true) throw panelError(403, 'ACCESS_LAYER_REJECTED', '访问区域被拒绝')
  if (raw.tunnelConflict === true) throw panelError(409, 'TUNNEL_CONFLICT', '隧道与已有绑定冲突')
  const name = typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name.trim().slice(0, 64) : provider
  const rotates = channel === 'iepose-map' ? true : channel === 'zeronews' ? false : raw.rotates === true
  const urlRow = { url: parsed.toString(), name, transport: 'http', source: 'host', channel, accessLayer: [...accessLayer], rotates }
  if (raw.p2p !== undefined) urlRow.p2p = raw.p2p === true
  if (raw.quota !== undefined) urlRow.quota = { ...raw.quota }
  return normalizeLineMetadata(urlRow)
}

function validateBindPayload(provider, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw panelError(400, 'bad-request', 'bind 需要对象载荷')
  }
  const channels = Array.isArray(payload.channels) ? payload.channels : null
  if (!channels || channels.length === 0) throw panelError(400, 'bad-request', 'bind 需要 channels')
  const seen = new Set()
  const rows = []
  for (const entry of channels) {
    if (!entry || typeof entry !== 'object') throw panelError(400, 'bad-request', '通道项必须是对象')
    const channel = typeof entry.channel === 'string' ? entry.channel : ''
    if (!PROVIDER_CHANNELS[provider].includes(channel)) {
      throw panelError(400, 'bad-request', `${provider} 不支持通道 ${channel}`)
    }
    if (seen.has(channel)) throw panelError(400, 'bad-request', `重复通道 ${channel}`)
    seen.add(channel)
    rows.push(validateChannelRow(provider, channel, entry))
  }
  // iepose-mesh is absent when the host reports no client; caller supplies
  // `clientInstalled: false` to model that state honestly.
  if (payload.clientInstalled === false) {
    const mesh = rows.findIndex((row) => row.channel === 'iepose-mesh')
    if (mesh !== -1) rows.splice(mesh, 1)
  }
  return rows
}

/**
 * Create a provider publication service.
 * @param {{
 *   audit?: (record: object) => void,
 *   credentialSink?: (input: { provider: string, credentialRef: string }) => void,
 *   statePath?: string,
 *   now?: () => number,
 * }} [options] - service options.
 * @returns {{
 *   statusRows: () => object[],
 *   lines: () => object[],
 *   linesRevision: () => number,
 *   stateOf: (provider: string) => string,
 *   write: (input: { provider: string, action: string, payload?: object, actor?: object, confirmed?: boolean, requestId?: string }) => object,
 *   transition: (provider: string, next: string) => object,
 *   adopt: (provider: string, input: { lines: object[] }) => object,
 * }} service.
 */
export function createProviderService(options = {}) {
  const audit = typeof options.audit === 'function' ? options.audit : null
  const credentialSink = typeof options.credentialSink === 'function' ? options.credentialSink : null
  const statePath = typeof options.statePath === 'string' && options.statePath !== '' ? options.statePath : null
  const now = options.now ?? Date.now
  /** @type {Map<string, object>} */
  const providers = new Map()
  for (const provider of PROVIDERS) {
    providers.set(provider, { provider, state: 'absent', lines: [], updatedAt: now() })
  }
  let revision = 0
  const results = new Map()

  if (statePath !== null && existsSync(statePath)) {
    try {
      const raw = JSON.parse(readFileSync(statePath, 'utf8'))
      if (!raw || typeof raw !== 'object' || raw.schema !== 1 || !Array.isArray(raw.providers)) throw new Error('malformed')
      for (const row of raw.providers) {
        if (!row || !PROVIDERS.includes(row.provider) || !PROVIDER_STATES.includes(row.state)) continue
        const lines = Array.isArray(row.lines) ? row.lines.filter((line) => line && typeof line.url === 'string').map((line) => normalizeLineMetadata(line)) : []
        providers.set(row.provider, { provider: row.provider, state: row.state, lines, updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : now() })
      }
      revision = Number.isSafeInteger(raw.linesRevision) && raw.linesRevision >= 0 ? raw.linesRevision : 0
    } catch (error) {
      throw new Error(`dsh-mobile-v1: provider state file rejected: ${error instanceof Error ? error.message : 'malformed'}`)
    }
  }

  function persist() {
    if (statePath === null) return
    mkdirSync(dirname(statePath), { recursive: true, mode: 0o700 })
    const payload = {
      schema: 1,
      linesRevision: revision,
      providers: [...providers.values()].map((record) => ({
        provider: record.provider,
        state: record.state,
        lines: record.lines.map((line) => ({ ...line, accessLayer: [...line.accessLayer] })),
        updatedAt: record.updatedAt,
      })),
    }
    const tmp = `${statePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, statePath)
  }

  function requireWriteActor(actor = {}, requestId) {
    if ((actor.scope ?? 'viewer') !== 'admin') throw panelError(403, 'SCOPE_DENIED', '需要管理员权限')
    if (actor.sixStepVerified !== true) throw panelError(401, 'AUTH_REQUIRED', '需要完成 6 步验签')
    if (actor.confirmed !== true) throw panelError(400, 'confirmation-required', '需要二次确认')
    if (typeof requestId !== 'string' || requestId === '') throw panelError(400, 'requestId-required', '需要 requestId')
    if (audit === null) throw panelError(403, 'SCOPE_DENIED', '面板写需要审计')
    if (actor.phase !== undefined && actor.phase !== 'connected') throw panelError(503, 'ACTIVATING', '宿主正在切换实现，请复用同一 requestId 重试')
  }

  function write(input = {}) {
    const provider = providerOf(input.provider)
    const action = input.action
    if (!PANEL_ACTIONS.includes(action)) throw panelError(400, 'bad-request', '未知面板动作')
    const requestId = typeof input.requestId === 'string' ? input.requestId : ''
    const actor = { ...(input.actor ?? {}), confirmed: input.confirmed === true || input.actor?.confirmed === true }
    requireWriteActor(actor, requestId)
    const idKey = `${provider}:${action}:${requestId}`
    if (results.has(idKey)) return { ...results.get(idKey), replayed: true }

    const record = providers.get(provider)
    const rule = ACTION_TRANSITIONS[action]
    if (!rule.from.includes(record.state)) {
      throw panelError(409, 'PROVIDER_OFFLINE', `${provider} 当前状态 ${record.state} 不能执行 ${action}`)
    }
    if (!TRANSITIONS[record.state].has(rule.to) && record.state !== rule.to) {
      throw panelError(409, 'PROVIDER_OFFLINE', `${provider} 状态迁移不允许`)
    }

    let nextLines = record.lines
    let credentialRef
    if (action === 'bind') {
      nextLines = validateBindPayload(provider, input.payload)
      credentialRef = validateCredentialRef(input.payload?.credentialRef)
      if (credentialRef !== undefined && credentialSink !== null) credentialSink({ provider, credentialRef })
      if (!nextLines.some((line) => PROVIDER_CHANNELS[provider].includes(line.channel))) {
        throw panelError(400, 'bad-request', 'bind 后没有可发布线路')
      }
    } else if (action === 'degrade') {
      const reason = typeof input.payload?.reason === 'string' && input.payload.reason !== '' ? input.payload.reason.slice(0, 160) : 'provider-degraded'
      const quota = input.payload?.quota && typeof input.payload.quota === 'object' ? { ...input.payload.quota } : undefined
      nextLines = record.lines.map((line) => ({
        ...line,
        state: 'locked',
        reason,
        ...(quota === undefined ? {} : { quota }),
      }))
      // Validate closed metadata still holds with `state`/`reason` extras.
      nextLines = nextLines.map((line) => normalizeLineMetadata(line))
    } else if (action === 'recover') {
      nextLines = record.lines.map((line) => {
        const { state: _ignored, reason: _ignoredReason, ...rest } = line
        return normalizeLineMetadata(rest)
      })
    } else if (action === 'unbind' || action === 'reset') {
      nextLines = []
    }

    const next = { provider, state: rule.to, lines: nextLines, updatedAt: now() }
    providers.set(provider, next)
    revision += 1
    persist()
    const recordOut = { ok: true, provider, state: next.state, linesRevision: revision }
    if (audit !== null) audit({ kind: 'panel', provider, action: action === 'bind' ? 'bind' : action, operation: action })
    results.set(idKey, recordOut)
    return { ...recordOut, replayed: false }
  }

  function transition(provider, nextState) {
    const name = providerOf(provider)
    if (!PROVIDER_STATES.includes(nextState)) throw new Error('dsh-mobile-v1: invalid provider state')
    const record = providers.get(name)
    if (record.state === nextState) return { ok: true, provider: name, state: nextState, linesRevision: revision }
    if (!TRANSITIONS[record.state].has(nextState)) throw panelError(409, 'PROVIDER_OFFLINE', `${name} 状态迁移不允许`)
    if (nextState === 'revoked' || nextState === 'absent') record.lines = []
    record.state = nextState
    record.updatedAt = now()
    revision += 1
    persist()
    return { ok: true, provider: name, state: nextState, linesRevision: revision }
  }

  /**
   * Host-side discovery/adoption (not a panel write): publish lines that the
   * host actually found from its provider clients/config. It may move an
   * `absent` provider to `online`, or refresh the channel rows of an already
   * `online` provider. `authorizing`, `degraded` and `revoked` records are
   * panel-owned and never overwritten by discovery.
   * @param {string} providerName - provider id.
   * @param {{ lines?: object[] }} input - discovered channel rows.
   * @returns {{ ok: boolean, provider: string, state: string, linesRevision: number, adopted: boolean }} adoption result.
   */
  function adopt(providerName, input = {}) {
    const name = providerOf(providerName)
    const record = providers.get(name)
    if (record.state !== 'absent' && record.state !== 'online') {
      return { ok: true, provider: name, state: record.state, linesRevision: revision, adopted: false }
    }
    const rawLines = Array.isArray(input.lines) ? input.lines : []
    const discovered = []
    const seen = new Set()
    for (const raw of rawLines) {
      if (!raw || typeof raw !== 'object' || typeof raw.channel !== 'string') continue
      if (!PROVIDER_CHANNELS[name].includes(raw.channel)) continue
      let row
      try {
        row = validateChannelRow(name, raw.channel, raw)
      } catch {
        // Discovery must fail closed on an invalid URL/gate; never publish it.
        continue
      }
      if (seen.has(row.url)) continue
      seen.add(row.url)
      discovered.push(row)
    }
    if (discovered.length === 0) {
      return { ok: true, provider: name, state: record.state, linesRevision: revision, adopted: false }
    }
    let nextLines
    if (record.state === 'absent') {
      nextLines = discovered
    } else {
      const discoveredChannels = new Set(discovered.map((line) => line.channel))
      nextLines = [
        ...record.lines.filter((line) => !discoveredChannels.has(line.channel)),
        ...discovered,
      ]
    }
    const same = record.state === 'online' && JSON.stringify(record.lines) === JSON.stringify(nextLines)
    if (same) {
      return { ok: true, provider: name, state: record.state, linesRevision: revision, adopted: false }
    }
    const next = { provider: name, state: 'online', lines: nextLines, updatedAt: now() }
    providers.set(name, next)
    revision += 1
    persist()
    return { ok: true, provider: name, state: next.state, linesRevision: revision, adopted: true }
  }

  return {
    statusRows: () => [...providers.values()].map((record) => ({
      provider: record.provider,
      state: record.state,
      channels: PROVIDER_CHANNELS[record.provider].map((channel) => ({
        channel,
        published: record.lines.some((line) => line.channel === channel),
        ...(record.lines.find((line) => line.channel === channel)?.state === 'locked' ? { state: 'locked' } : {}),
      })),
    })),
    lines: () => [...providers.values()].flatMap((record) => record.lines.map((line) => ({ ...line, accessLayer: [...(line.accessLayer ?? [])] }))),
    linesRevision: () => revision,
    stateOf: (provider) => providers.get(providerOf(provider)).state,
    write,
    transition,
    adopt,
  }
}

function trustedLocal(req) {
  const raw = String(req?.socket?.remoteAddress ?? '').toLowerCase()
  const address = raw.startsWith('::ffff:') ? raw.slice(7) : raw
  if (!(address === '::1' || address === '0:0:0:0:0:0:0:1' || address.startsWith('127.'))) return false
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

/** Render the localOnly provider panel page without exposing credentials. */
export function renderProviderPanel(service) {
  const rows = service.statusRows()
  const body = rows.map((row) => `<tr><td>${escapeHtml(row.provider)}</td><td>${escapeHtml(row.state)}</td><td>${escapeHtml(row.channels.map((c) => `${c.channel}:${c.published ? (c.state ?? 'published') : 'absent'}`).join(', '))}</td></tr>`).join('')
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>DSH Mobile 登录接口面板</title>
<style>body{font-family:system-ui,sans-serif;margin:0;padding:24px;background:#111;color:#eee}main{max-width:720px;margin:0 auto}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #333;text-align:left}.muted{opacity:.7;font-size:13px}</style></head>
<body><main><h1>登录接口面板</h1>
<p class="muted">localOnly：仅本机直连可访问；凭据留在宿主，不进入手机、二维码、日志或诊断包。</p>
<table><thead><tr><th>provider</th><th>状态</th><th>通道</th></tr></thead><tbody>${body}</tbody></table>
<p class="muted">写操作需要 admin + 6 步验签 + 二次确认 + requestId，并记录审计；状态变更只递增 linesRevision。</p>
</main></body></html>`
}

/**
 * Register the localOnly provider panel route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<typeof createProviderService>} service - provider service.
 * @param {{ cookie?: { secret: string|Buffer, authority: string, now?: () => number }, resolveScope?: (req: object, cookie: object) => string, path?: string, refresh?: () => void }} [options] - route options.
 * @returns {void}
 */
export function registerProviderPanelRoutes(ctx, service, options = {}) {
  const path = typeof options.path === 'string' && options.path !== '' ? options.path : '/__mobile_v1/providers'
  const cookie = options.cookie ?? null
  const resolveScope = typeof options.resolveScope === 'function' ? options.resolveScope : () => 'admin'
  const refresh = typeof options.refresh === 'function' ? options.refresh : null
  const route = async (req, res) => {
    if (!trustedLocal(req)) {
      sendError(res, 403, 'local-only', '仅本机可访问')
      return
    }
    const url = new URL(req.url ?? '/', 'http://panel.invalid')
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (refresh !== null) {
        try { refresh() } catch { /* read-only status still renders without discovery */ }
      }
      if (url.searchParams.get('format') === 'json' || String(req.headers?.accept ?? '').includes('application/json')) {
        sendJson(res, 200, { ok: true, linesRevision: service.linesRevision(), providers: service.statusRows() })
        return
      }
      const html = renderProviderPanel(service)
      const bytes = Buffer.from(html, 'utf8')
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': String(bytes.length), 'cache-control': 'no-store' })
      res.end(req.method === 'HEAD' ? undefined : bytes)
      return
    }
    if (req.method !== 'POST') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET, HEAD, POST' } })
      return
    }
    if (cookie === null) {
      sendError(res, 401, 'AUTH_REQUIRED', '面板写需要登录 Cookie')
      return
    }
    const verdict = verifySixStepCookie({
      cookieHeader: String(req.headers?.cookie ?? ''),
      secret: cookie.secret,
      authority: cookie.authority,
      ...(cookie.now === undefined ? {} : { now: cookie.now() }),
    })
    if (!verdict.ok) {
      sendError(res, 401, 'AUTH_REQUIRED', '面板登录 Cookie 无效或已过期')
      return
    }
    let raw = ''
    try {
      raw = await new Promise((resolve, reject) => {
        let size = 0
        const chunks = []
        req.on('data', (chunk) => {
          size += chunk.length
          if (size > 32 * 1024) { reject(new Error('too large')); req.destroy(); return }
          chunks.push(chunk)
        })
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        req.on('error', reject)
      })
    } catch {
      sendError(res, 413, 'invalid-argument', '请求体过大')
      return
    }
    let body
    try { body = JSON.parse(raw) } catch {
      sendError(res, 400, 'invalid-argument', '请求体不是合法 JSON')
      return
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendError(res, 400, 'invalid-argument', '请求体必须是 JSON 对象')
      return
    }
    try {
      const result = service.write({
        provider: body.provider,
        action: body.action,
        payload: body.payload,
        confirmed: body.confirmed === true,
        requestId: typeof body.requestId === 'string' ? body.requestId : '',
        actor: {
          scope: resolveScope(req, verdict),
          sixStepVerified: true,
          ...(typeof body.phase === 'string' ? { phase: body.phase } : {}),
        },
      })
      sendJson(res, 200, result)
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 400
      sendError(res, status, typeof error?.code === 'string' ? error.code : 'bad-request', error instanceof Error ? error.message : '面板操作失败')
    }
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path,
    auth: 'anonymous',
    handler: route,
  }))
}

export { trustedLocal as isTrustedLocalRequest }
