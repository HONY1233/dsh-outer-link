/**
 * Read-only schedule panel endpoints (supplement §7.3, M5-03).
 *
 * The Host `schedule` service is looked up through `ctx.get('schedule')` and
 * is optional: a profile without it answers 503 `schedule-unavailable` rather
 * than pretending the list is empty. This module only reads catalog/list/view/
 * history; it never mutates a schedule or registers a new Host method.
 * @module dsh-mobile-v1/schedule
 */
import request from './vendor/e2ee-request.cjs'

import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

const SCHEDULE_MAX_ENTRIES = 500
const SCHEDULE_MAX_RECORDS = 100
const SCHEDULE_ID_MAX = 200
const SCHEDULE_TITLE_MAX = 200
const SCHEDULE_PROMPT_MAX = 4000
const SCHEDULE_EXPRESSION_MAX = 200
const SCHEDULE_RRULE_MAX = 1000
const SCHEDULE_TIMEZONE_MAX = 64
const SCHEDULE_TIME_MAX = 40
const SCHEDULE_DEFAULT_LIMIT = 20
const SCHEDULE_MAX_LIMIT = 100
const SCHEDULE_KINDS = new Set(['after', 'at', 'every', 'daily', 'weekly', 'cron', 'rrule'])
const MAX_SCHEDULE_BODY = 64 * 1024
const { readRawBody } = request

function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

function requiredText(value, max) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (!text) return ''
  return text.length > max ? text.slice(0, max) : text
}

function optionalText(value, max) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!text) return undefined
  return text.length > max ? text.slice(0, max) : text
}

function promptText(value) {
  if (typeof value !== 'string' || value.length === 0) return ''
  return value.length > SCHEDULE_PROMPT_MAX ? value.slice(0, SCHEDULE_PROMPT_MAX) : value
}

function optionalPositive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function optionalWeekdays(value) {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const days = new Set()
  for (const day of value) {
    if (!Number.isInteger(day) || day < 1 || day > 7) return undefined
    days.add(day)
  }
  return [...days].sort((a, b) => a - b)
}

function optionalCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

/** Normalize one delivery record; `messageId` is the cursor and required. */
export function normalizeDeliveryRecord(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const messageId = requiredText(item.messageId, SCHEDULE_ID_MAX)
  if (!messageId) return null
  const scheduledAt = optionalText(item.scheduledAt, SCHEDULE_TIME_MAX)
  const deliveredAt = optionalText(item.deliveredAt, SCHEDULE_TIME_MAX)
  const prompt = optionalText(item.prompt, SCHEDULE_PROMPT_MAX)
  const targetSessionId = optionalText(item.targetSessionId, SCHEDULE_ID_MAX)
  return {
    messageId,
    ...(scheduledAt === undefined ? {} : { scheduledAt }),
    ...(deliveredAt === undefined ? {} : { deliveredAt }),
    ...(prompt === undefined ? {} : { prompt }),
    ...(targetSessionId === undefined ? {} : { targetSessionId }),
  }
}

function normalizeLastDelivery(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const scheduledAt = optionalText(value.scheduledAt, SCHEDULE_TIME_MAX)
  const deliveredAt = optionalText(value.deliveredAt, SCHEDULE_TIME_MAX)
  if (scheduledAt === undefined || deliveredAt === undefined) return undefined
  const messageId = optionalText(value.messageId, SCHEDULE_ID_MAX)
  const targetSessionId = optionalText(value.targetSessionId, SCHEDULE_ID_MAX)
  return {
    scheduledAt,
    deliveredAt,
    ...(messageId === undefined ? {} : { messageId }),
    ...(targetSessionId === undefined ? {} : { targetSessionId }),
  }
}

function normalizeCreateSpec(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const cwd = optionalText(value.cwd, 4096)
  const agentPreset = optionalText(value.agentPreset, SCHEDULE_ID_MAX)
  return {
    ...(cwd === undefined ? {} : { cwd }),
    ...(agentPreset === undefined ? {} : { agentPreset }),
  }
}

function normalizeStoredTarget(value, legacySessionId) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const sessionId = optionalText(value.sessionId, SCHEDULE_ID_MAX)
    if (value.kind === 'session' && sessionId) return { kind: 'session', sessionId }
    if (value.kind === 'new_once') {
      return {
        kind: 'new_once',
        ...(sessionId ? { sessionId } : {}),
        create: normalizeCreateSpec(value.create),
      }
    }
    if (value.kind === 'new') return { kind: 'new', create: normalizeCreateSpec(value.create) }
  }
  return legacySessionId ? { kind: 'session', sessionId: legacySessionId } : undefined
}

/** Every session id a schedule row is involved with, in stable order. */
export function scheduleRowSessionIds(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return []
  const out = []
  const push = (value) => {
    const resolved = requiredText(value, SCHEDULE_ID_MAX)
    if (resolved && !out.includes(resolved)) out.push(resolved)
  }
  push(item.sessionId)
  const target = item.target
  if (target && typeof target === 'object' && !Array.isArray(target)) push(target.sessionId)
  const involved = item.involvedSessionIds
  if (Array.isArray(involved)) for (const candidate of involved) push(candidate)
  const delivery = item.lastDelivery
  if (delivery && typeof delivery === 'object' && !Array.isArray(delivery)) push(delivery.targetSessionId)
  return out
}

function stateOf(status) {
  return status === 'inactive' || status === 'paused' || status === 'ended' ? 'inactive' : 'active'
}

/** Normalize one Host schedule record into the mobile display shape. */
export function normalizeScheduleEntry(item, sessionId, state) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const id = requiredText(item.id, SCHEDULE_ID_MAX)
  if (!id) return null
  if (typeof item.kind !== 'string' || !SCHEDULE_KINDS.has(item.kind)) return null
  const title = requiredText(item.title, SCHEDULE_TITLE_MAX)
  if (!title) return null
  const resolvedSessionId = sessionId || scheduleRowSessionIds(item)[0] || ''
  const legacySessionId = requiredText(item.sessionId, SCHEDULE_ID_MAX)
  const target = normalizeStoredTarget(item.target, legacySessionId)
  if (!resolvedSessionId && !target) return null
  const involvedSessionIds = scheduleRowSessionIds({
    involvedSessionIds: Array.isArray(item.involvedSessionIds)
      ? item.involvedSessionIds
      : (legacySessionId ? [legacySessionId] : []),
  })
  const status = ['active', 'paused', 'ended', 'inactive'].includes(item.status) ? item.status : 'active'
  const entry = {
    id,
    sessionId: resolvedSessionId,
    kind: item.kind,
    title,
    prompt: promptText(item.prompt),
    state: state || stateOf(status),
    status,
    involvedSessionIds,
    ...(target === undefined ? {} : { target }),
  }
  const targetSessionId = optionalText(item.targetSessionId, SCHEDULE_ID_MAX)
    || optionalText(target?.sessionId, SCHEDULE_ID_MAX)
    || optionalText(item.lastDelivery?.targetSessionId, SCHEDULE_ID_MAX)
  if (targetSessionId !== undefined) entry.targetSessionId = targetSessionId
  for (const key of ['createdAt', 'deliveryFloorEndsAt']) {
    const value = optionalText(item[key], SCHEDULE_TIME_MAX)
    if (value !== undefined) entry[key] = value
  }
  if (item.executionActive === true) entry.executionActive = true

  const scheduledAt = optionalText(item.scheduledAt, SCHEDULE_TIME_MAX)
  if (scheduledAt !== undefined) entry.scheduledAt = scheduledAt

  if (item.kind === 'after' || item.kind === 'every') {
    const seconds = optionalPositive(item.kind === 'after' ? item.afterSeconds : item.everySeconds)
    if (seconds !== undefined) {
      if (item.kind === 'after') entry.afterSeconds = seconds
      else entry.everySeconds = seconds
    }
  } else if (item.kind === 'rrule') {
    const rrule = optionalText(item.rrule, SCHEDULE_RRULE_MAX)
    if (rrule !== undefined) {
      entry.rrule = rrule
      const zone = /^DTSTART;TZID=([^:]+):/m.exec(rrule)
      const timeZone = zone === null ? undefined : optionalText(zone[1], SCHEDULE_TIMEZONE_MAX)
      if (timeZone !== undefined) entry.timeZone = timeZone
    }
  } else if (item.kind !== 'at') {
    const time = optionalText(item.time, SCHEDULE_TIME_MAX)
    const timeZone = optionalText(item.timeZone, SCHEDULE_TIMEZONE_MAX)
    if (time !== undefined) entry.time = time
    if (timeZone !== undefined) entry.timeZone = timeZone
    if (item.kind === 'weekly') {
      const weekdays = optionalWeekdays(item.weekdays)
      if (weekdays !== undefined) entry.weekdays = weekdays
    } else if (item.kind === 'cron') {
      const expression = optionalText(item.expression, SCHEDULE_EXPRESSION_MAX)
      if (expression !== undefined) entry.expression = expression
    }
  }

  const updatedAt = optionalText(item.updatedAt, SCHEDULE_TIME_MAX)
  if (updatedAt !== undefined) entry.updatedAt = updatedAt

  const lastDelivery = normalizeLastDelivery(item.lastDelivery)
  if (lastDelivery !== undefined) entry.lastDelivery = lastDelivery
  return entry
}

/** Normalize a Host catalog/list payload, dropping malformed/duplicate rows. */
export function normalizeScheduleEntries(value, sessionId, state) {
  const raw = Array.isArray(value)
    ? value
    : (value && typeof value === 'object' && Array.isArray(value.records) ? value.records
      : (value && typeof value === 'object' && Array.isArray(value.items) ? value.items : []))
  const out = []
  const seen = new Set()
  for (const item of raw) {
    const entry = normalizeScheduleEntry(item, sessionId, state)
    if (!entry || seen.has(entry.id)) continue
    seen.add(entry.id)
    out.push(entry)
    if (out.length >= SCHEDULE_MAX_ENTRIES) break
  }
  return out
}

/** Parse the history limit: absent -> default, invalid -> 0. */
export function parseLimit(raw) {
  if (raw === null) return SCHEDULE_DEFAULT_LIMIT
  if (!/^\d+$/.test(raw.trim())) return 0
  const limit = Number(raw)
  return Number.isInteger(limit) && limit >= 1 && limit <= SCHEDULE_MAX_LIMIT ? limit : 0
}

function normalizeRetention(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  return {
    days: optionalCount(source.days) ?? 0,
    records: optionalCount(source.records) ?? 0,
  }
}

/** Write-side session create spec: omitted when empty (Host decides defaults). */
function normalizeWriteCreateSpec(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const spec = {}
  const cwd = optionalText(value.cwd, 4096)
  const preset = optionalText(value.agentPreset ?? value.agent_preset, SCHEDULE_ID_MAX)
  if (cwd !== undefined) spec.cwd = cwd
  if (preset !== undefined) spec.agentPreset = preset
  return Object.keys(spec).length === 0 ? undefined : spec
}

/** Validate a schedule timing object in Host snake_case wire shape. */
export function normalizeTiming(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const kind = value.kind
  if (typeof kind !== 'string' || !SCHEDULE_KINDS.has(kind)) return null
  if (kind === 'after') {
    const seconds = optionalPositive(value.after_seconds)
    return seconds === undefined ? null : { kind: 'after', after_seconds: seconds }
  }
  if (kind === 'every') {
    const seconds = optionalPositive(value.every_seconds)
    return seconds === undefined ? null : { kind: 'every', every_seconds: seconds }
  }
  if (kind === 'at') {
    const at = value.at
    if (typeof at === 'string') {
      const text = at.trim()
      return text ? { kind: 'at', at: text.slice(0, SCHEDULE_ID_MAX) } : null
    }
    if (at && typeof at === 'object' && !Array.isArray(at)) {
      const date = requiredText(at.date, SCHEDULE_TIME_MAX)
      const time = requiredText(at.time, SCHEDULE_TIME_MAX)
      const zone = requiredText(at.time_zone, SCHEDULE_TIMEZONE_MAX)
      if (!date || !time || !zone) return null
      return { kind: 'at', at: { date, time, time_zone: zone } }
    }
    return null
  }
  if (kind === 'rrule') {
    const rrule = optionalText(value.rrule, SCHEDULE_RRULE_MAX)
    return rrule === undefined ? null : { kind: 'rrule', rrule }
  }
  const nested = value[kind]
  const body = nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : value
  if (kind === 'daily') {
    const time = requiredText(body.time, SCHEDULE_TIME_MAX)
    const zone = requiredText(body.time_zone, SCHEDULE_TIMEZONE_MAX)
    if (!time || !zone) return null
    return { kind: 'daily', daily: { time, time_zone: zone } }
  }
  if (kind === 'weekly') {
    const time = requiredText(body.time, SCHEDULE_TIME_MAX)
    const zone = requiredText(body.time_zone, SCHEDULE_TIMEZONE_MAX)
    const weekdays = optionalWeekdays(body.weekdays)
    if (!time || !zone || weekdays === undefined) return null
    return { kind: 'weekly', weekly: { time, time_zone: zone, weekdays } }
  }
  const expression = optionalText(body.expression, SCHEDULE_EXPRESSION_MAX)
  const zone = requiredText(body.time_zone, SCHEDULE_TIMEZONE_MAX)
  if (expression === undefined || !zone) return null
  return { kind: 'cron', cron: { expression, time_zone: zone } }
}

/** Validate a schedule delivery target; undefined input keeps the Host default. */
export function normalizeTarget(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const kind = value.kind
  if (kind === 'session') {
    const sessionId = requiredText(value.sessionId, SCHEDULE_ID_MAX)
    return sessionId ? { kind: 'session', sessionId } : null
  }
  if (kind === 'new_once' || kind === 'new') {
    const spec = normalizeWriteCreateSpec(value.create)
    return spec === undefined ? { kind } : { kind, create: spec }
  }
  return null
}

/** Whitelist fields accepted by `POST /schedule/update`; null means invalid. */
export function normalizePatch(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const patch = {}
  if ('title' in value) {
    const title = requiredText(value.title, 120)
    if (!title) return null
    patch.title = title
  }
  if ('prompt' in value) {
    const prompt = promptText(value.prompt)
    if (!prompt.trim()) return null
    patch.prompt = prompt
  }
  if ('timing' in value) {
    const timing = normalizeTiming(value.timing)
    if (!timing) return null
    patch.timing = timing
  }
  if ('target' in value) {
    const target = normalizeTarget(value.target)
    if (target === null) return null
    if (target !== undefined) patch.target = target
  }
  if ('active' in value) {
    if (typeof value.active !== 'boolean') return null
    patch.active = value.active
  }
  return patch
}

function expectedFrom(body) {
  if (!body || body.expectedUpdatedAt === undefined) return undefined
  if (body.expectedUpdatedAt === null) return null
  return typeof body.expectedUpdatedAt === 'string' && body.expectedUpdatedAt.trim()
    ? body.expectedUpdatedAt.trim()
    : false
}

function resultCodeError(result) {
  const source = typeof result === 'string' ? { code: result } : result
  const code = typeof source?.code === 'string' ? source.code : ''
  const messages = {
    schedule_not_found: '没有这条定时任务',
    schedule_conflict: '这条任务刚被改过，刷新后再试',
    schedule_execution_pending: '这条任务正在执行中',
  }
  if (messages[code]) {
    return {
      status: code === 'schedule_not_found' ? 404 : 409,
      code,
      message: typeof source.message === 'string' && source.message ? source.message.slice(0, 200) : messages[code],
    }
  }
  return null
}

function hostErrorFailure(error) {
  const code = error && typeof error.code === 'string' ? error.code.trim().slice(0, 64) : ''
  if (code === 'schedule/input-invalid' || code === 'invalid_rule') {
    return { status: 400, code: 'invalid-argument', message: errorText(error) }
  }
  const mapped = resultCodeError({ code, message: error?.message })
  if (mapped !== null) return mapped
  return { status: 502, code: code || 'schedule-failed', message: errorText(error) }
}

function errorText(error) {
  if (error === undefined || error === null) return '未知错误'
  if (typeof error.message === 'string' && error.message) return error.message.slice(0, 200)
  return '宿主定时任务调用失败'
}

/**
 * Register the read-only schedule routes on the guarded v1 context.
 * @param {import('@deepseek-ai/cordis').Context} ctx - guarded context.
 * @param {{ basePath: string }} config - normalized config.
 * @returns {void}
 */
export function registerScheduleRoutes(ctx, config) {
  const base = config.basePath

  const withAuth = async (req, res, write = false) => {
    let raw
    if (write) {
      if (req.method !== 'POST') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
        return null
      }
      try {
        raw = await readRawBody(req, MAX_SCHEDULE_BODY)
      } catch {
        sendError(res, 413, 'invalid-argument', '请求体过大')
        return null
      }
    } else if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
      return null
    }
    const auth = authenticate(req, raw)
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return null
    }
    const scope = write ? 'admin' : 'viewer'
    if (!scopeAllows(auth.device, scope)) {
      sendError(res, 403, 'scope-denied', write ? '需要管理员设备才能管理定时任务' : '这台设备不能读取定时任务')
      return null
    }
    return auth
  }

  const unavailable = (res) => sendError(res, 503, 'schedule-unavailable', '宿主没有定时任务服务')
  const hostFailure = (res, error) => {
    const code = error && typeof error.code === 'string' && error.code.trim()
      ? error.code.trim().slice(0, 64)
      : 'schedule-failed'
    sendError(res, code === 'schedule_conflict' ? 409 : 502, code, errorText(error))
  }

  const register = (path, handler, write = false) => {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: `${base}${path}`,
      auth: 'anonymous',
      handler: async (req, res) => {
        const auth = await withAuth(req, res, write)
        if (auth === null) return
        await handler(req, res, auth)
      },
    }))
  }

  register('/schedule/catalog', async (_req, res, auth) => {
    const service = serviceOf(ctx, 'schedule')
    if (service === null || typeof service.catalog !== 'function') {
      unavailable(res)
      return
    }
    let value
    try {
      value = await service.catalog()
    } catch (error) {
      hostFailure(res, error)
      return
    }
    reply(_req, res, auth, {
      ok: true,
      records: normalizeScheduleEntries(value, undefined, undefined),
      serverNow: Date.now(),
    }, sendJson)
  })

  register('/schedule/list', async (req, res, auth) => {
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const sessionId = (url.searchParams.get('sessionId') ?? '').trim()
    if (sessionId === '' || sessionId.length > SCHEDULE_ID_MAX) {
      sendError(res, 400, 'invalid-argument', `sessionId 必须是 1–${SCHEDULE_ID_MAX} 字符`)
      return
    }
    const service = serviceOf(ctx, 'schedule')
    if (service === null || typeof service.catalog !== 'function') {
      unavailable(res)
      return
    }
    let value
    try {
      value = await service.catalog()
    } catch (error) {
      hostFailure(res, error)
      return
    }
    const all = normalizeScheduleEntries(value, undefined, undefined)
    const records = all.filter((entry) => scheduleRowSessionIds(entry).includes(sessionId))
    if ((url.searchParams.get('brief') ?? '') === '1') {
      const active = records
        .filter((entry) => entry.state === 'active')
        .sort((a, b) => (Date.parse(a.scheduledAt ?? '') || Infinity) - (Date.parse(b.scheduledAt ?? '') || Infinity))
      reply(req, res, auth, {
        ok: true,
        brief: true,
        count: active.length,
        ...(active[0]?.id === undefined ? {} : { firstTaskId: active[0].id }),
        serverNow: Date.now(),
      }, sendJson)
      return
    }
    reply(req, res, auth, { ok: true, records, serverNow: Date.now() }, sendJson)
  })

  register('/schedule/view', async (req, res, auth) => {
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const id = (url.searchParams.get('id') ?? '').trim()
    if (id === '' || id.length > SCHEDULE_ID_MAX) {
      sendError(res, 400, 'invalid-argument', `id 必须是 1–${SCHEDULE_ID_MAX} 字符`)
      return
    }
    const service = serviceOf(ctx, 'schedule')
    if (service === null) {
      unavailable(res)
      return
    }
    let value
    try {
      if (typeof service.view === 'function') value = await service.view({ id })
      else if (typeof service.catalog === 'function') {
        const entry = normalizeScheduleEntries(await service.catalog(), undefined, undefined).find((item) => item.id === id)
        value = entry || { id, code: 'schedule_not_found' }
      } else {
        unavailable(res)
        return
      }
    } catch (error) {
      hostFailure(res, error)
      return
    }
    if (value && value.code === 'schedule_not_found') {
      sendError(res, 404, 'schedule_not_found', '没有这条定时任务')
      return
    }
    const record = normalizeScheduleEntry(value, '', undefined)
    if (record === null) {
      sendError(res, 502, 'schedule-failed', '宿主返回的任务形状不对')
      return
    }
    reply(req, res, auth, { ok: true, record, serverNow: Date.now() }, sendJson)
  })

  register('/schedule/history', async (req, res, auth) => {
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const sessionId = (url.searchParams.get('sessionId') ?? '').trim()
    const id = (url.searchParams.get('id') ?? '').trim()
    if (id === '' || id.length > SCHEDULE_ID_MAX) {
      sendError(res, 400, 'invalid-argument', `id 必须是 1–${SCHEDULE_ID_MAX} 字符`)
      return
    }
    const limit = parseLimit(url.searchParams.get('limit'))
    if (limit === 0) {
      sendError(res, 400, 'invalid-argument', `limit 必须是 1–${SCHEDULE_MAX_LIMIT} 的整数`)
      return
    }
    const before = (url.searchParams.get('before') ?? '').trim()
    if (before !== '' && before.length > SCHEDULE_ID_MAX) {
      sendError(res, 400, 'invalid-argument', `before 上限 ${SCHEDULE_ID_MAX} 字符`)
      return
    }
    const service = serviceOf(ctx, 'schedule')
    if (service === null) {
      unavailable(res)
      return
    }
    const payload = { id, limit, ...(before === '' ? {} : { before }) }
    let value
    try {
      if (typeof service.remoteHistory === 'function') value = await service.remoteHistory(payload)
      else if (typeof service.history === 'function') {
        value = await service.history({ ...(sessionId === '' ? {} : { sessionId }), ...payload })
      } else {
        unavailable(res)
        return
      }
    } catch (error) {
      hostFailure(res, error)
      return
    }
    const source = value && typeof value === 'object' ? value : {}
    if (source.code === 'schedule_not_found') {
      sendError(res, 404, 'schedule_not_found', '没有这条定时任务')
      return
    }
    if (source.code === 'delivery_cursor_not_found') {
      sendError(res, 409, 'delivery_cursor_not_found', '运行记录游标已失效')
      return
    }
    if (typeof source.code === 'string' && source.code !== '') {
      sendError(res, 502, 'schedule-failed', '宿主回了未知结果码')
      return
    }
    const records = []
    for (const item of Array.isArray(source.records) ? source.records : []) {
      const record = normalizeDeliveryRecord(item)
      if (!record) continue
      records.push(record)
      if (records.length >= SCHEDULE_MAX_RECORDS) break
    }
    const nextBefore = optionalText(source.nextBefore, SCHEDULE_ID_MAX)
    reply(req, res, auth, {
      ok: true,
      id: requiredText(source.id, SCHEDULE_ID_MAX) || id,
      records,
      earlierRecordsUnavailable: source.earlierRecordsUnavailable === true,
      earlierRecordsPruned: source.earlierRecordsPruned === true,
      retention: normalizeRetention(source.retention),
      ...(nextBefore === undefined ? {} : { nextBefore }),
    }, sendJson)
  })
  const sendResultCode = (res, result) => {
    const mapped = resultCodeError(result)
    if (mapped !== null) {
      sendError(res, mapped.status, mapped.code, mapped.message)
      return
    }
    sendError(res, 502, 'schedule-failed', '宿主回了未知结果码')
  }

  const invokeCreate = (service, request) => {
    if (typeof service.remoteCreate === 'function') return service.remoteCreate(request)
    return service.create(request, undefined)
  }

  const invokeEdit = (service, request) => {
    if (typeof service.remoteEdit === 'function') return service.remoteEdit(request)
    return service.edit(request, undefined)
  }

  const respondRecord = (req, res, auth, raw, fallbackSessionId) => {
    if (!raw || typeof raw !== 'object') {
      sendError(res, 502, 'schedule-failed', '宿主没有返回任务')
      return
    }
    if (typeof raw.code === 'string') {
      sendResultCode(res, raw)
      return
    }
    const record = normalizeScheduleEntry(raw, fallbackSessionId, undefined)
    if (record === null) {
      sendError(res, 502, 'schedule-failed', '宿主返回的任务形状不对')
      return
    }
    if (typeof raw.status === 'string') record.status = raw.status
    reply(req, res, auth, { ok: true, record }, sendJson)
  }

  register('/schedule/create', async (req, res, auth) => {
    const body = auth.body && typeof auth.body === 'object' && !Array.isArray(auth.body) ? auth.body : {}
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
    const title = requiredText(body.title, 120)
    if (!title) {
      sendError(res, 400, 'invalid-argument', '标题必填，且不超过 120 字')
      return
    }
    const prompt = promptText(body.prompt)
    if (!prompt.trim()) {
      sendError(res, 400, 'invalid-argument', '指令不能为空')
      return
    }
    const timing = normalizeTiming(body.timing)
    if (!timing) {
      sendError(res, 400, 'invalid-argument', '时间规则不合法')
      return
    }
    let target
    if (body.target !== undefined && body.target !== null) {
      target = normalizeTarget(body.target)
      if (target === null || target === undefined) {
        sendError(res, 400, 'invalid-argument', '投递目标不合法')
        return
      }
    } else if (sessionId) {
      target = { kind: 'session', sessionId }
    }
    const service = serviceOf(ctx, 'schedule')
    if (service === null || (typeof service.remoteCreate !== 'function' && typeof service.create !== 'function')) {
      unavailable(res)
      return
    }
    const request = { title, prompt, timing, ...(target === undefined ? {} : { target }) }
    try {
      const result = await invokeCreate(service, request)
      respondRecord(req, res, auth, result, sessionId)
    } catch (error) {
      const failure = hostErrorFailure(error)
      sendError(res, failure.status, failure.code, failure.message)
    }
  }, true)

  const applyUpdate = async (req, res, auth, service, id, patch, expected, fallbackSessionId) => {
    const request = { id, action: 'update', patch, ...(expected === undefined ? {} : { expectedUpdatedAt: expected }) }
    try {
      const result = await invokeEdit(service, request)
      respondRecord(req, res, auth, result, fallbackSessionId)
    } catch (error) {
      const failure = hostErrorFailure(error)
      sendError(res, failure.status, failure.code, failure.message)
    }
  }

  register('/schedule/update', async (req, res, auth) => {
    const body = auth.body && typeof auth.body === 'object' && !Array.isArray(auth.body) ? auth.body : {}
    const id = requiredText(body.id, SCHEDULE_ID_MAX)
    if (!id) {
      sendError(res, 400, 'invalid-argument', '需要 id')
      return
    }
    const patch = normalizePatch(body.patch)
    if (patch === null) {
      sendError(res, 400, 'invalid-argument', 'patch 字段不合法')
      return
    }
    if (Object.keys(patch).length === 0) {
      sendError(res, 400, 'invalid-argument', 'patch 至少要有一个字段')
      return
    }
    const service = serviceOf(ctx, 'schedule')
    if (service === null || (typeof service.remoteEdit !== 'function' && typeof service.edit !== 'function')) {
      unavailable(res)
      return
    }
    const expected = expectedFrom(body)
    if (expected === false) {
      sendError(res, 400, 'invalid-argument', 'expectedUpdatedAt 必须是修订时刻或 null')
      return
    }
    await applyUpdate(req, res, auth, service, id, patch, expected, '')
  }, true)

  const setActive = async (req, res, auth, active) => {
    const body = auth.body && typeof auth.body === 'object' && !Array.isArray(auth.body) ? auth.body : {}
    const id = requiredText(body.id, SCHEDULE_ID_MAX)
    if (!id) {
      sendError(res, 400, 'invalid-argument', '需要 id')
      return
    }
    const service = serviceOf(ctx, 'schedule')
    if (service === null || (typeof service.remoteEdit !== 'function' && typeof service.edit !== 'function')) {
      unavailable(res)
      return
    }
    const expected = expectedFrom(body)
    if (expected === false) {
      sendError(res, 400, 'invalid-argument', 'expectedUpdatedAt 必须是修订时刻或 null')
      return
    }
    await applyUpdate(req, res, auth, service, id, { active }, expected, '')
  }

  register('/schedule/pause', async (req, res, auth) => {
    await setActive(req, res, auth, false)
  }, true)

  register('/schedule/resume', async (req, res, auth) => {
    await setActive(req, res, auth, true)
  }, true)

  register('/schedule/run', async (req, res, auth) => {
    const body = auth.body && typeof auth.body === 'object' && !Array.isArray(auth.body) ? auth.body : {}
    const id = requiredText(body.id, SCHEDULE_ID_MAX)
    if (!id) {
      sendError(res, 400, 'invalid-argument', '需要 id')
      return
    }
    const service = serviceOf(ctx, 'schedule')
    if (service === null || typeof service.run !== 'function') {
      unavailable(res)
      return
    }
    let result
    try {
      result = await service.run({ id })
    } catch (error) {
      const failure = hostErrorFailure(error)
      sendError(res, failure.status, failure.code, failure.message)
      return
    }
    if (!result || typeof result !== 'object') {
      sendError(res, 502, 'schedule-failed', '宿主没有返回任务')
      return
    }
    if (result.code === 'schedule_execution_pending') {
      reply(req, res, auth, { ok: true, id, ran: false, code: 'schedule_execution_pending' }, sendJson)
      return
    }
    if (typeof result.code === 'string') {
      sendResultCode(res, result)
      return
    }
    const record = normalizeScheduleEntry(result, '', undefined)
    if (record === null) {
      sendError(res, 502, 'schedule-failed', '宿主返回的任务形状不对')
      return
    }
    if (typeof result.status === 'string') record.status = result.status
    reply(req, res, auth, { ok: true, id: record.id, ran: true, record }, sendJson)
  }, true)

  register('/schedule/delete', async (req, res, auth) => {
    const body = auth.body && typeof auth.body === 'object' && !Array.isArray(auth.body) ? auth.body : {}
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
    const id = requiredText(body.id, SCHEDULE_ID_MAX)
    if (!id) {
      sendError(res, 400, 'invalid-argument', '需要 id')
      return
    }
    const service = serviceOf(ctx, 'schedule')
    if (service === null) {
      unavailable(res)
      return
    }
    const canEdit = typeof service.remoteEdit === 'function' || typeof service.edit === 'function'
    if (!canEdit && typeof service.delete !== 'function') {
      unavailable(res)
      return
    }
    if (!canEdit && !sessionId) {
      sendError(res, 400, 'invalid-argument', '旧宿主删除需要 sessionId')
      return
    }
    const expected = expectedFrom(body)
    if (expected === false) {
      sendError(res, 400, 'invalid-argument', 'expectedUpdatedAt 必须是修订时刻或 null')
      return
    }
    let result
    try {
      if (canEdit) {
        result = await invokeEdit(service, {
          id,
          action: 'delete',
          ...(expected === undefined ? {} : { expectedUpdatedAt: expected }),
        })
      } else {
        result = await service.delete({ sessionId, id })
      }
    } catch (error) {
      const failure = hostErrorFailure(error)
      sendError(res, failure.status, failure.code, failure.message)
      return
    }
    const source = result && typeof result === 'object' ? result : {}
    if (source.code === 'schedule_conflict') {
      sendResultCode(res, source)
      return
    }
    if (typeof source.code === 'string' && source.code !== '' && source.code !== 'schedule_not_found') {
      sendResultCode(res, source)
      return
    }
    const notFound = source.deleted !== true && source.code === 'schedule_not_found'
    reply(req, res, auth, {
      ok: true,
      id: requiredText(source.id, SCHEDULE_ID_MAX) || id,
      deleted: source.deleted === true,
      ...(notFound ? { code: 'schedule_not_found' } : {}),
    }, sendJson)
  }, true)

}
