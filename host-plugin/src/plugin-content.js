/**
 * Session-scoped plugin content for the mobile right drawer.
 *
 * The desktop session panel is browser UI, but its five shipped sections read
 * host data: presented deliverables, the subagent catalog, the Team task board
 * and background jobs. This module reduces that data to display-only rows. It
 * also exposes a conservative fallback for third-party plugins that publish
 * wire projections (and, when explicitly enabled, plugin records).
 * @module dsh-mobile-gateway/plugin-content
 */
import { lstat, readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'

import { pluginDisplayTitles } from './plugins.js'

/** Bound one projection read; the Host reads `signal.aborted` directly. */
const READ_TIMEOUT_MS = 15_000
/** History pages scanned for delivered files and plugin records. */
const MAX_PAGES = 10
/** Records per history page. */
const PAGE_MESSAGES = 200
/** Rows one section may return. */
const LIMITS = Object.freeze({ deliverables: 30, subagents: 30, tasks: 50, jobs: 30, others: 10, plan: 30 })
/** Largest file the phone may preview or open. */
const MAX_FILE_BYTES = 25 * 1024 * 1024
/** Largest inline text preview. */
const MAX_TEXT_BYTES = 512 * 1024
/** Largest inline image preview. */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
/** Largest inline fallback file (base64 travels through the sealed bridge). */
const MAX_FILE_BASE64_BYTES = 12 * 1024 * 1024
/** Largest one job-output page. */
const MAX_JOB_BYTES = 32 * 1024
/** Bound for one fallback JSON value. */
const MAX_JSON_BYTES = 8 * 1024
/** Stable index of the built-in content groups; mirrors the official six sections. */
const BUILTIN_SOURCES = Object.freeze([
  Object.freeze({ id: 'builtin:plan', title: '计划与待办', kind: 'builtin' }),
  Object.freeze({ id: 'builtin:deliverables', title: '交付物', kind: 'builtin' }),
  Object.freeze({ id: 'builtin:subagents', title: '子智能体', kind: 'builtin' }),
  Object.freeze({ id: 'builtin:tasks', title: '共享任务', kind: 'builtin' }),
  Object.freeze({ id: 'builtin:jobs', title: '后台任务', kind: 'builtin' }),
])
/** Projections the official sections already cover. */
const KNOWN_PROJECTIONS = new Set([
  'title', 'modelSelection', 'sessionStats', 'tokenUsage', 'contextPressure', 'contextBreakdown',
  'subagentCatalog', 'subagentTiming', 'subagent', 'agentTeam', 'todos', 'goal', 'plan',
  'workingDirectory', 'permissions', 'actionCards', 'userQuestions', 'timeline',
  'forgeChangeRequests', 'forgeWorktree', 'sideConversations', 'turnOutline', 'agentPreset',
  'inbox', 'sessionListMetadata',
])
/** Keys whose values are never returned by the fallback. */
const SENSITIVE_KEY = /token|secret|key|password|credential|authorization|cookie/i
/** Image formats the phone can preview inline. */
const IMAGE_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
])
/** Media types for files the phone hands to a system viewer. */
const FILE_TYPES = new Map([
  ['.pdf', 'application/pdf'],
  ['.doc', 'application/msword'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.xls', 'application/vnd.ms-excel'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['.ppt', 'application/vnd.ms-powerpoint'],
  ['.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['.zip', 'application/zip'],
  ['.html', 'text/html'],
  ['.htm', 'text/html'],
  ['.md', 'text/markdown'],
  ['.txt', 'text/plain'],
  ['.csv', 'text/csv'],
  ['.json', 'application/json'],
])

/**
 * @param {object} ctx - plugin context.
 * @param {string} name - service name.
 * @returns {any|null} the service, or null when the profile does not compose it.
 */
function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

/**
 * @param {number} status - HTTP status.
 * @param {string} code - machine code.
 * @param {string} message - display message.
 * @param {boolean} retryable - whether the phone may retry.
 * @returns {Error & { status: number, code: string, retryable: boolean }} error.
 */
function failure(status, code, message, retryable) {
  const error = /** @type {Error & { status: number, code: string, retryable: boolean }} */ (
    new Error(message)
  )
  error.status = status
  error.code = code
  error.retryable = retryable
  return error
}

/** @returns {AbortSignal} read timeout signal. */
function readSignal() {
  return AbortSignal.timeout(READ_TIMEOUT_MS)
}

/**
 * Read every wire projection the Host exposes for one session.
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
    signal: readSignal(),
    ...(peer === null ? {} : { peer }),
  })
  const values = result?.values
  return values !== null && typeof values === 'object' ? values : {}
}

/**
 * Read the direct subagent catalog and the Team board.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @returns {Promise<{ catalog: any[], team: any|null }>} projection values.
 */
async function readPluginProjections(ctx, sessionId) {
  const values = await readProjections(ctx, sessionId)
  return {
    catalog: Array.isArray(values.subagentCatalog) ? values.subagentCatalog : [],
    team: values.agentTeam !== null && typeof values.agentTeam === 'object' ? values.agentTeam : null,
  }
}

/**
 * Scan recent history once; deliverables and plugin records both come from
 * durable events, so a single bounded backward walk serves both.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @returns {Promise<{ events: any[], truncated: boolean }>} events in seq order.
 */
async function foldEvents(controller, sessionId, signal) {
  const seen = new Map()
  let before
  let truncated = false
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex++) {
    const page = await controller.page({
      address: { kind: 'session', sessionId },
      maxMessages: PAGE_MESSAGES,
      ...(before === undefined ? {} : { beforeSeq: before }),
    }, signal)
    const records = Array.isArray(page?.records) ? page.records : []
    let oldest
    for (const record of records) {
      const event = record?.event
      const seq = event?.seq
      if (!Number.isSafeInteger(seq)) continue
      seen.set(seq, event)
      if (oldest === undefined || seq < oldest) oldest = seq
    }
    if (page?.hasMore !== true) break
    if (oldest === undefined || oldest === before) {
      truncated = true
      break
    }
    before = oldest
    if (pageIndex === MAX_PAGES - 1) truncated = true
  }
  return {
    events: [...seen.values()].sort((a, b) => a.seq - b.seq),
    truncated,
  }
}

/**
 * @param {any} event - durable event.
 * @param {string} type - wanted event type.
 * @returns {boolean} whether the event has that type.
 */
function isEvent(event, type) {
  return event?.type === type
}

/**
 * Project delivered files from `deliverables/presented` records.
 * @param {any[]} events - folded events.
 * @returns {{ count: number, items: object[] }} section body.
 */
function deliverablesOf(events) {
  const rows = []
  for (const event of events) {
    if (!isEvent(event, 'deliverables/presented')) continue
    const files = Array.isArray(event.data?.files) ? event.data.files : []
    for (let index = 0; index < files.length; index++) {
      const file = files[index]
      if (file === null || typeof file !== 'object' || typeof file.path !== 'string' || file.path === '') continue
      rows.push({
        path: file.path,
        ...(typeof file.description === 'string' && file.description !== '' ? { description: file.description } : {}),
        turn: Number.isSafeInteger(event.data?.turn) ? event.data.turn : 0,
        seq: event.seq,
        index,
      })
    }
  }
  rows.sort((a, b) => b.seq - a.seq)
  return { count: rows.length, items: rows.slice(0, LIMITS.deliverables) }
}

/**
 * Sum the four token buckets.
 * @param {any} usage - tokenUsage projection.
 * @returns {number|undefined} total tokens.
 */
function tokensOf(usage) {
  if (usage === null || typeof usage !== 'object') return undefined
  const keys = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
  let total = 0
  for (const key of keys) {
    const value = usage[key]
    if (!Number.isFinite(value) || value < 0) return undefined
    total += value
  }
  return total
}

/**
 * Project direct children with the child session's live summary.
 * @param {object} ctx - plugin context.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - parent session.
 * @param {any[]} catalog - subagentCatalog entries.
 * @param {AbortSignal} signal - read bound.
 * @returns {Promise<object[]>} rows.
 */
async function subagentsOf(ctx, controller, sessionId, catalog, signal) {
  if (catalog.length === 0) return []
  const listed = await controller.list({}, signal)
  const summaries = new Map(
    (Array.isArray(listed?.items) ? listed.items : []).map((item) => [String(item.sessionId), item]),
  )
  const valuesByChild = new Map()
  const missing = catalog.slice(0, 20).filter((entry) => {
    const child = summaries.get(String(entry.id))
    const values = child?.projections?.values
    if (values !== null && typeof values === 'object') {
      valuesByChild.set(String(entry.id), values)
      return false
    }
    return true
  })
  await Promise.all(missing.map(async (entry) => {
    try {
      valuesByChild.set(String(entry.id), await readProjections(ctx, String(entry.id)))
    } catch {
      valuesByChild.set(String(entry.id), {})
    }
  }))
  const rows = []
  for (const entry of catalog) {
    const id = String(entry.id)
    const child = summaries.get(id)
    const values = valuesByChild.get(id) ?? child?.projections?.values ?? {}
    const timing = values.subagentTiming
    const active = timing?.active
    const status = child?.running === true || active !== undefined
      ? 'running'
      : timing?.lastTurnCompleted === true
      ? 'completed'
      : 'idle'
    const settled = Number.isFinite(timing?.settledMs) && timing.settledMs >= 0 ? timing.settledMs : 0
    const activeMs = active !== undefined && Number.isFinite(active.since) && Number.isFinite(active.through)
      ? Math.max(0, active.through - active.since)
      : 0
    const title = typeof values.title === 'string' ? values.title : ''
    rows.push({
      id,
      ...(typeof entry.name === 'string' && entry.name !== '' ? { name: entry.name } : {}),
      ...(typeof entry.label === 'string' && entry.label !== '' ? { label: entry.label } : {}),
      mode: entry.mode === 'continuable' ? 'continuable' : entry.mode === 'external' ? 'external' : 'one-shot',
      status,
      ...(title !== '' ? { title } : {}),
      ...(tokensOf(values.tokenUsage) === undefined ? {} : { tokens: tokensOf(values.tokenUsage) }),
      durationMs: settled + activeMs,
    })
  }
  rows.sort((a, b) => {
    if (a.status === 'running' && b.status !== 'running') return -1
    if (b.status === 'running' && a.status !== 'running') return 1
    return 0
  })
  return rows
}

/**
 * Project the Team board, hiding deleted tasks and keeping active work first.
 * @param {any} team - agentTeam projection.
 * @returns {{ count: number, items: object[] }|null} section body.
 */
function tasksOf(team) {
  if (team === null || !Array.isArray(team.tasks)) return null
  const order = { in_progress: 0, pending: 1, completed: 2 }
  const rows = team.tasks
    .filter((task) => task !== null && typeof task === 'object' && task.status !== 'deleted')
    .map((task) => ({
      id: String(task.id),
      subject: typeof task.subject === 'string' ? task.subject : '',
      description: typeof task.description === 'string' ? task.description : '',
      status: ['pending', 'in_progress', 'completed'].includes(task.status) ? task.status : 'pending',
      ...(typeof task.ownerName === 'string' && task.ownerName !== '' ? { ownerName: task.ownerName } : {}),
      ...(typeof task.ownerId === 'string' && task.ownerId !== '' ? { ownerId: task.ownerId } : {}),
      blockedBy: Array.isArray(task.blockedBy) ? task.blockedBy.map(String) : [],
    }))
  rows.sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3))
  return { count: rows.length, items: rows.slice(0, LIMITS.tasks) }
}

/**
 * Project jobs owned by this session.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @returns {{ count: number, items: object[] }} section body.
 */
function jobsOf(ctx, sessionId) {
  const jobs = serviceOf(ctx, 'jobs')
  if (jobs === null || typeof jobs.list !== 'function') {
    throw failure(503, 'jobs-unavailable', '宿主没有加载后台任务服务', true)
  }
  const rows = jobs.list(sessionId)
    .filter((job) => job?.owner === sessionId)
    .map((job) => ({
      id: String(job.id),
      kind: typeof job.kind === 'string' ? job.kind : 'job',
      label: typeof job.label === 'string' ? job.label : '',
      status: typeof job.status === 'string' ? job.status : 'running',
      ...(typeof job.progress === 'string' && job.progress !== '' ? { progress: job.progress } : {}),
      ...(typeof job.detail === 'string' && job.detail !== '' ? { detail: job.detail } : {}),
      ...(Number.isSafeInteger(job.exitCode) ? { exitCode: job.exitCode } : {}),
      startedAt: Number.isFinite(job.startedAt) ? job.startedAt : 0,
      ...(Number.isFinite(job.finishedAt) ? { finishedAt: job.finishedAt } : {}),
      output: {
        total: Number.isFinite(job.output?.total) ? job.output.total : 0,
        earliest: Number.isFinite(job.output?.earliest) ? job.output.earliest : 0,
      },
    }))
  const order = { running: 0, stopping: 1 }
  rows.sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2) || b.startedAt - a.startedAt)
  return { count: rows.length, items: rows.slice(0, LIMITS.jobs) }
}

/**
 * Redact and bound one JSON value for the fallback list.
 * @param {unknown} value - raw value.
 * @param {number} depth - current depth.
 * @returns {unknown} sanitized value.
 */
function sanitize(value, depth = 0) {
  if (depth > 4) return '[truncated]'
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') return value.length > 2_000 ? `${value.slice(0, 2_000)}…` : value
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitize(item, depth + 1))
  }
  if (typeof value !== 'object') return undefined
  const out = {}
  for (const [key, item] of Object.entries(value).slice(0, 50)) {
    out[key] = SENSITIVE_KEY.test(key) ? '[已隐藏]' : sanitize(item, depth + 1)
  }
  return out
}

/**
 * Bound one sanitized value to the fallback byte cap.
 * @param {unknown} value - sanitized JSON.
 * @returns {{ json: unknown, summary: string }|null} row body, or null when too large.
 */
function boundedJson(value) {
  let json
  try {
    const text = JSON.stringify(value)
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_JSON_BYTES) return null
    json = JSON.parse(text)
  } catch {
    return null
  }
  const summary = JSON.stringify(json)
  return {
    json,
    summary: summary.length > 200 ? `${summary.slice(0, 200)}…` : summary,
  }
}

/**
 * Conservative fallback: wire projections and, when enabled, plugin records.
 * @param {Record<string, unknown>} values - session projection values.
 * @param {any[]} events - folded events.
 * @param {{ pluginRecords?: boolean }} options - feature switches.
 * @returns {{ count: number, items: object[] }} section body.
 */
function othersOf(values, events, options) {
  const rows = []
  for (const [key, value] of Object.entries(values)) {
    if (KNOWN_PROJECTIONS.has(key) || value === null || value === undefined) continue
    const bounded = boundedJson(sanitize(value))
    if (bounded === null) continue
    rows.push({
      id: `projection:${key}`,
      plugin: 'projection',
      kind: 'projection',
      title: key,
      summary: bounded.summary,
      json: bounded.json,
    })
    if (rows.length >= LIMITS.others) break
  }
  if (options.pluginRecords === true) {
    for (const event of events) {
      if (typeof event?.type !== 'string' || !event.type.startsWith('plugin:')) continue
      const rest = event.type.slice('plugin:'.length)
      const slash = rest.indexOf('/')
      const plugin = slash === -1 ? rest : rest.slice(0, slash)
      const type = slash === -1 ? rest : rest.slice(slash + 1)
      const bounded = boundedJson(sanitize(event.data))
      if (bounded === null) continue
      rows.push({
        id: `record:${event.seq}:${event.type}`,
        plugin: plugin === '' ? 'plugin' : plugin,
        kind: 'record',
        title: type === '' ? event.type : type,
        summary: bounded.summary,
        json: bounded.json,
        seq: event.seq,
      })
      if (rows.length >= LIMITS.others) break
    }
  }
  return { count: rows.length, items: rows }
}

/**
 * Add resolved display titles to fallback rows and group them by plugin id.
 * A row is only labelled with a title the Host actually knows; unknown ids
 * keep their raw prefix rather than being guessed.
 * @param {object} section - `others` section body.
 * @param {Map<string, string>} titles - plugin id/module title index.
 * @returns {{ section: object, sources: object[] }} labelled section and plugin sources.
 */
function withPluginSources(section, titles) {
  const items = Array.isArray(section.items) ? section.items : []
  if (items.length === 0 || !Array.isArray(section.items)) return { section, sources: [] }
  const groups = new Map()
  const labelled = items.map((item) => {
    if (item === null || typeof item !== 'object' || typeof item.plugin !== 'string' || item.plugin === '') {
      return item
    }
    const title = titles.get(item.plugin)
    const group = groups.get(item.plugin) ?? {
      id: `plugin:${item.plugin}`,
      title: title ?? item.plugin,
      kind: 'plugin',
      count: 0,
    }
    group.count += 1
    groups.set(item.plugin, group)
    return title === undefined ? item : { ...item, pluginTitle: title }
  })
  return { section: { ...section, items: labelled }, sources: [...groups.values()] }
}

/**
 * Run one section, turning a failure into an inline retryable body so one
 * missing service does not blank the whole drawer.
 * @param {() => Promise<object>|object} build - section builder.
 * @returns {Promise<object>} section body.
 */
async function guarded(build) {
  try {
    return await build()
  } catch (error) {
    return {
      count: 0,
      items: [],
      error: error instanceof Error ? error.message : '读取失败',
      retryable: true,
    }
  }
}

/**
 * Fold the todo list and plan-mode state into one drawer section.
 * @param {Record<string, unknown>} values - session projection values.
 * @returns {{ count: number, items: object[], active: boolean, pending?: boolean }} plan body.
 */
function planOf(values) {
  const todos = Array.isArray(values.todos) ? values.todos : []
  const items = []
  for (const todo of todos) {
    if (items.length >= LIMITS.plan) break
    if (todo === null || typeof todo !== 'object') continue
    const content = typeof todo.content === 'string' ? todo.content : ''
    if (content === '') continue
    const status = ['pending', 'in_progress', 'completed'].includes(todo.status) ? todo.status : 'pending'
    items.push({ id: `todo:${items.length}`, subject: content, status })
  }
  const plan = values.plan !== null && typeof values.plan === 'object' ? values.plan : null
  return {
    count: items.length,
    items,
    active: plan?.active === true,
    ...(plan?.pending === true ? { pending: true } : {}),
  }
}

/**
 * Read the drawer's plugin content.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @param {{ pluginRecords?: boolean }} [options] - fallback switches.
 * @returns {Promise<object>} contract body.
 */
export async function readPluginContent(ctx, sessionId, options = {}) {
  const controller = serviceOf(ctx, 'sessionController')
  if (controller === null || typeof controller.page !== 'function') {
    throw failure(503, 'host-error', '宿主没有加载会话服务', false)
  }
  const signal = readSignal()
  const eventsReady = foldEvents(controller, sessionId, signal)
  // Projections are independent of history; both begin immediately.
  const projectionsReady = readProjections(ctx, sessionId)
  const titlesReady = pluginDisplayTitles(ctx).catch(() => new Map())

  const [folded, values, titles] = await Promise.all([eventsReady, projectionsReady, titlesReady])
  const events = folded.events
  const catalog = Array.isArray(values.subagentCatalog) ? values.subagentCatalog : []
  const team = values.agentTeam !== null && typeof values.agentTeam === 'object' ? values.agentTeam : null

  const [deliverables, subagents, tasks, jobs, others, plan] = await Promise.all([
    guarded(() => deliverablesOf(events)),
    guarded(() => subagentsOf(ctx, controller, sessionId, catalog, signal)),
    guarded(() => tasksOf(team) ?? { count: 0, items: [] }),
    guarded(() => jobsOf(ctx, sessionId)),
    guarded(() => othersOf(values, events, options)),
    guarded(() => planOf(values)),
  ])
  // Section builders return either a ready body or a plain row list.
  const listSection = (body, limit) => Array.isArray(body)
    ? { count: body.length, items: body.slice(0, limit) }
    : body
  const { section: labelledOthers, sources: pluginSources } = withPluginSources(others, titles)
  return {
    ok: true,
    sessionId,
    ...(events.length === 0 ? {} : { asOfSeq: events[events.length - 1].seq }),
    // Optional additive index: old clients ignore it; new ones group content
    // by source and can bind a floating window to a stable source id.
    sources: [...BUILTIN_SOURCES.map((source) => ({ ...source })), ...pluginSources],
    sections: {
      deliverables,
      subagents: listSection(subagents, LIMITS.subagents),
      tasks: listSection(tasks, LIMITS.tasks),
      jobs: listSection(jobs, LIMITS.jobs),
      plan,
      others: labelledOthers,
    },
    ...(folded.truncated ? { truncated: true } : {}),
  }
}

/**
 * Read one bounded page of a job's retained output.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - owning session.
 * @param {string} jobId - target job.
 * @param {number} from - absolute byte offset.
 * @returns {object} output page.
 */
export function readJobOutput(ctx, sessionId, jobId, from) {
  const jobs = serviceOf(ctx, 'jobs')
  if (jobs === null || typeof jobs.readAt !== 'function') {
    throw failure(503, 'jobs-unavailable', '宿主没有加载后台任务服务', true)
  }
  if (!Number.isSafeInteger(from) || from < 0) {
    throw failure(400, 'invalid-argument', 'from 必须是非负整数', false)
  }
  const job = jobs.get(jobId, sessionId)
  const read = jobs.readAt(jobId, from, sessionId)
  const chunks = []
  let bytes = 0
  let next = read.next
  for (const chunk of read.chunks ?? []) {
    const text = typeof chunk.text === 'string' ? chunk.text : ''
    const size = Buffer.byteLength(text)
    if (chunks.length > 0 && bytes + size > MAX_JOB_BYTES) {
      next = chunk.at
      break
    }
    chunks.push({
      at: chunk.at,
      text,
      ...(typeof chunk.channel === 'string' ? { channel: chunk.channel } : {}),
    })
    bytes += size
    next = chunk.at + size
  }
  return {
    ok: true,
    jobId,
    status: job.status,
    chunks,
    next,
    lossy: read.lossy === true,
    total: job.output?.total ?? next,
  }
}

/**
 * Ask the Host to stop one job owned by this session.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - owning session.
 * @param {string} jobId - target job.
 * @returns {{ ok: true, requested: boolean, status: string }} result.
 */
export function stopJob(ctx, sessionId, jobId) {
  const jobs = serviceOf(ctx, 'jobs')
  if (jobs === null || typeof jobs.kill !== 'function') {
    throw failure(503, 'jobs-unavailable', '宿主没有加载后台任务服务', true)
  }
  const job = jobs.get(jobId, sessionId)
  if (job.owner !== sessionId) throw failure(403, 'scope-denied', '这个后台任务不属于当前会话', false)
  const result = jobs.kill(jobId, sessionId, 'stopped from mobile')
  return { ok: true, requested: result === 'requested', status: jobs.get(jobId, sessionId).status }
}

/**
 * Find one delivered path in this session's present records.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @param {string} path - absolute path to verify.
 * @param {AbortSignal} signal - read bound.
 * @returns {Promise<object>} the matching presented row.
 */
async function presentedRow(controller, sessionId, path, signal) {
  const { events } = await foldEvents(controller, sessionId, signal)
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (!isEvent(event, 'deliverables/presented')) continue
    const files = Array.isArray(event.data?.files) ? event.data.files : []
    const offset = files.findIndex((file) => file?.path === path)
    if (offset !== -1) return { path, seq: event.seq, index: offset, turn: event.data?.turn ?? 0 }
  }
  throw failure(404, 'not-found', '这个文件不在当前会话的交付物中', false)
}

/**
 * Read one delivered file for preview or system opening.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @param {string} path - absolute presented path.
 * @returns {Promise<object>} text/image/file body.
 */
export async function readDeliverable(ctx, sessionId, path) {
  const controller = serviceOf(ctx, 'sessionController')
  if (controller === null) throw failure(503, 'host-error', '宿主没有加载会话服务', false)
  if (typeof path !== 'string' || path === '') {
    throw failure(400, 'invalid-argument', '缺少 path', false)
  }
  await presentedRow(controller, sessionId, path, readSignal())
  let info
  try {
    info = await lstat(path)
  } catch {
    throw failure(404, 'not-found', '交付物文件不存在', false)
  }
  if (info.isSymbolicLink()) throw failure(403, 'forbidden', '不读取符号链接', false)
  if (!info.isFile()) throw failure(404, 'not-found', '交付物不是普通文件', false)
  if (info.size > MAX_FILE_BYTES) {
    throw failure(413, 'too-large', '文件超过 25 MB，请在电脑端打开', false)
  }
  const extension = extname(path).toLowerCase()
  const mediaType = IMAGE_TYPES.get(extension) ?? FILE_TYPES.get(extension) ?? 'application/octet-stream'
  const bytes = await readFile(path)
  if (IMAGE_TYPES.has(extension) && bytes.byteLength <= MAX_IMAGE_BYTES) {
    return {
      ok: true,
      kind: 'image',
      path,
      name: basename(path),
      mediaType,
      bytes: bytes.byteLength,
      base64: bytes.toString('base64'),
    }
  }
  if (bytes.byteLength <= MAX_TEXT_BYTES && bytes.indexOf(0) === -1) {
    const text = bytes.toString('utf8')
    if (!text.includes('\uFFFD')) {
      return {
        ok: true,
        kind: 'text',
        path,
        name: basename(path),
        mediaType: mediaType.startsWith('text/') ? mediaType : 'text/plain',
        bytes: bytes.byteLength,
        text,
      }
    }
  }
  if (bytes.byteLength <= MAX_FILE_BASE64_BYTES) {
    return {
      ok: true,
      kind: 'file',
      path,
      name: basename(path),
      mediaType,
      bytes: bytes.byteLength,
      base64: bytes.toString('base64'),
    }
  }
  return {
    ok: true,
    kind: 'file',
    path,
    name: basename(path),
    mediaType,
    bytes: bytes.byteLength,
    tooLarge: true,
  }
}
