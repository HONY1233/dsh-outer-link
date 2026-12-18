/**
 * Runtime-panel endpoints: read-only skill catalog, CAS-guarded goal actions
 * and the closed four-operation LSP query (supplement §7.3, M5-03).
 *
 * Skills prefer the Host `apiProxy.skills.list` domain that the desktop Host
 * ships and fall back to the Typert `skills/list` gateway namespace. Goal
 * actions forward the pinned `goals.{edit,pause,resume,clear,complete}`
 * shapes through `apiProxy.goals` (legacy-compatible payload) or the Typert
 * `goals` namespace with `{ agentId, ref, request }`. Missing services answer
 * 503 instead of inventing local state.
 * @module dsh-mobile-v1/runtime-panels
 */
import request from './vendor/e2ee-request.cjs'

import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

const MAX_GOAL_BODY = 64 * 1024
const MAX_LSP_BODY = 64 * 1024
const MAX_LSP_TEXT = 1024
const MAX_LSP_LOCATIONS = 100
const MAX_LSP_CONTENTS = 16_000
const MAX_LSP_URI = 4096
const LSP_OPERATIONS = new Set(['goToDefinition', 'findReferences', 'goToImplementation', 'hover'])
const MAX_CORDIS_BODY = 64 * 1024
const MAX_CORDIS_INPUT_BYTES = 16 * 1024
const MAX_CORDIS_RESULT_BYTES = 256 * 1024
const MAX_CORDIS_SCHEMA_BYTES = 32 * 1024
const MAX_CORDIS_PROVIDERS = 100
const MAX_CORDIS_METHODS = 64
const MAX_CORDIS_TEXT = 1024
const CORDIS_PLATFORMS = new Set(['host', 'client'])
const SKILL_MAX_ITEMS = 200
const SKILL_NAME_MAX = 120
const SKILL_DESCRIPTION_MAX = 400
const MAX_ID = 200
const MAX_OBJECTIVE = 4000
const MAX_GOAL_ROUNDS = 1_000_000
const MAX_LABEL = 200
const READ_TIMEOUT_MS = 15_000
const GOAL_ACTIONS = new Set(['edit', 'pause', 'resume', 'clear', 'complete'])
const GOAL_PHASES = new Set(['active', 'paused', 'blocked', 'complete'])
const GATEWAY_MISSING_CODES = new Set([
  'invocation-unavailable',
  'service-unavailable',
  'method-unavailable',
  'definition-unavailable',
  'ambiguous-endpoint',
  'host-unavailable',
])
const { readRawBody } = request

function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

function requiredId(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text === '' || text.length > MAX_ID) return ''
  return text
}

function normalizeSkillName(value) {
  if (typeof value !== 'string') return ''
  const name = value.trim()
  if (!name) return ''
  return name.length > SKILL_NAME_MAX ? name.slice(0, SKILL_NAME_MAX) : name
}

function normalizeSkillDescription(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (!text) return ''
  return text.length > SKILL_DESCRIPTION_MAX ? `${text.slice(0, SKILL_DESCRIPTION_MAX)}…` : text
}

/** Normalize one Host skill row, dropping nameless rows. */
export function normalizeSkill(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const name = normalizeSkillName(item.name)
  if (!name) return null
  return {
    name,
    description: normalizeSkillDescription(item.description),
    modelInvocable: item.modelInvocable === true,
  }
}

/** Normalize a skill list value (`{ skills }` or array). */
export function normalizeSkills(value) {
  const rows = Array.isArray(value) ? value : Array.isArray(value?.skills) ? value.skills : []
  const seen = new Set()
  const skills = []
  for (const row of rows) {
    const skill = normalizeSkill(row)
    if (skill === null || seen.has(skill.name)) continue
    seen.add(skill.name)
    skills.push(skill)
    if (skills.length >= SKILL_MAX_ITEMS) break
  }
  return skills
}

/** Normalize the Host `goal` session projection into a display object. */
export function normalizeGoalProjection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const snapshot = value.goal && typeof value.goal === 'object' ? value.goal : null
  if (snapshot === null || Array.isArray(snapshot)) return null
  const id = requiredId(snapshot.id)
  if (!id) return null
  const revision = snapshot.revision
  if (!Number.isSafeInteger(revision) || revision < 1) return null
  if (!GOAL_PHASES.has(snapshot.phase)) return null
  if (typeof snapshot.objective !== 'string') return null
  const objective = snapshot.objective.length > MAX_OBJECTIVE
    ? snapshot.objective.slice(0, MAX_OBJECTIVE)
    : snapshot.objective
  const maxGoalRounds = Number.isSafeInteger(snapshot.maxGoalRounds) && snapshot.maxGoalRounds >= 1
    ? snapshot.maxGoalRounds
    : 0
  let blockedReason
  if (snapshot.blockedReason && typeof snapshot.blockedReason === 'object') {
    const code = typeof snapshot.blockedReason.code === 'string' ? snapshot.blockedReason.code.slice(0, 80) : ''
    const message = typeof snapshot.blockedReason.message === 'string'
      ? snapshot.blockedReason.message.slice(0, MAX_LABEL)
      : ''
    if (code || message) blockedReason = { code, message }
  }
  return {
    id,
    revision,
    objective,
    phase: snapshot.phase,
    maxGoalRounds,
    ...(blockedReason === undefined ? {} : { blockedReason }),
    roundsStarted: Number.isSafeInteger(value.roundsStarted) && value.roundsStarted >= 0 ? value.roundsStarted : 0,
    createdAt: Number.isSafeInteger(value.createdAt) && value.createdAt >= 0 ? value.createdAt : 0,
    updatedAt: Number.isSafeInteger(value.updatedAt) && value.updatedAt >= 0 ? value.updatedAt : 0,
  }
}

function normalizeGoalRef(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const id = requiredId(value.id)
  if (!id) return null
  if (!Number.isSafeInteger(value.revision) || value.revision < 1) return null
  return { id, revision: value.revision }
}

function parseRef(value) {
  const id = requiredId(value?.id)
  if (!id) return { ok: false, message: `ref.id 必须是 1–${MAX_ID} 字符` }
  if (!Number.isSafeInteger(value?.revision) || value.revision < 1) {
    return { ok: false, message: 'ref.revision 必须是正整数' }
  }
  return { ok: true, ref: { id, revision: value.revision } }
}

/** Parse one goal action body (`{ sessionId, action, ref, objective?, maxGoalRounds? }`). */
export function parseGoalAction(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: '请求体必须是 JSON 对象' }
  }
  const sessionId = requiredId(body.sessionId)
  if (!sessionId) return { ok: false, message: `sessionId 必须是 1–${MAX_ID} 字符` }
  if (!GOAL_ACTIONS.has(body.action)) {
    return { ok: false, message: 'action 必须是 edit / pause / resume / complete / clear' }
  }
  const parsedRef = parseRef(body.ref)
  if (!parsedRef.ok) return parsedRef
  const request = { sessionId, action: body.action, ref: parsedRef.ref }
  if (body.action === 'edit') {
    let objective
    if (body.objective !== undefined) {
      if (typeof body.objective !== 'string') return { ok: false, message: 'objective 必须是字符串' }
      const trimmed = body.objective.trim()
      if (!trimmed) return { ok: false, message: 'objective 不能为空' }
      if (trimmed.length > MAX_OBJECTIVE) return { ok: false, message: `objective 上限 ${MAX_OBJECTIVE} 字符` }
      objective = trimmed
    }
    let maxGoalRounds
    if (body.maxGoalRounds !== undefined) {
      if (!Number.isSafeInteger(body.maxGoalRounds) || body.maxGoalRounds < 1 || body.maxGoalRounds > MAX_GOAL_ROUNDS) {
        return { ok: false, message: `maxGoalRounds 必须是 1–${MAX_GOAL_ROUNDS} 的整数` }
      }
      maxGoalRounds = body.maxGoalRounds
    }
    if (objective === undefined && maxGoalRounds === undefined) {
      return { ok: false, message: 'edit 需要 objective 或 maxGoalRounds' }
    }
    return {
      ok: true,
      request: {
        ...request,
        ...(objective === undefined ? {} : { objective }),
        ...(maxGoalRounds === undefined ? {} : { maxGoalRounds }),
      },
    }
  }
  return { ok: true, request }
}

function unavailableError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function errorFromEnvelope(envelope) {
  const error = new Error(typeof envelope.message === 'string' && envelope.message ? envelope.message : '宿主调用失败')
  if (typeof envelope.code === 'string') error.code = envelope.code
  if (envelope.details && typeof envelope.details === 'object') error.details = envelope.details
  return error
}

function unwrapProxyResult(response, label) {
  const result = response && typeof response === 'object' && response.result !== undefined
    ? response.result
    : response
  if (result && typeof result === 'object' && result.ok === false) {
    throw errorFromEnvelope(result.error && typeof result.error === 'object' ? result.error : {})
  }
  if (result && typeof result === 'object' && result.ok === true) return result.value
  if (response && typeof response === 'object' && response.ok === false) {
    throw errorFromEnvelope(response.error && typeof response.error === 'object' ? response.error : {})
  }
  if (response && typeof response === 'object' && response.ok === true) return response.value
  if (result === undefined) throw new Error(`${label} 返回为空`)
  return result
}

function gatewayOf(ctx) {
  const gateway = serviceOf(ctx, 'typertGateway')
  return gateway !== null && typeof gateway.invoke === 'function' ? gateway : null
}

function peerOf(ctx) {
  try {
    return serviceOf(ctx, 'connection')?.browserPeer ?? null
  } catch {
    return null
  }
}

function isUnavailableError(error) {
  if (!error || typeof error !== 'object') return false
  const code = typeof error.code === 'string' ? error.code.replace(/^gateway\//, '') : ''
  if (GATEWAY_MISSING_CODES.has(code)) return true
  const message = typeof error.message === 'string' ? error.message : ''
  return /is absent|no .* service|without the gateway|service-unavailable/i.test(message)
}

async function invokeGateway(ctx, namespace, method, args) {
  const gateway = gatewayOf(ctx)
  if (gateway === null) throw unavailableError('host-unavailable', '宿主没有提供网关服务')
  const peer = peerOf(ctx)
  const result = await gateway.invoke({
    namespace,
    method,
    args,
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    ...(peer === null ? {} : { peer }),
  })
  if (result && typeof result === 'object' && result.ok === false) {
    throw errorFromEnvelope(result.error && typeof result.error === 'object' ? result.error : {})
  }
  return result && typeof result === 'object' && result.ok === true ? result.value : result
}

/**
 * List user-invocable skills visible to one session.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @returns {Promise<object[]>} normalized skills.
 */
export async function listSkills(ctx, sessionId) {
  const proxy = serviceOf(ctx, 'apiProxy')
  const proxyList = proxy?.skills?.list
  if (typeof proxyList === 'function') {
    const response = await proxyList({
      rpcId: 'mobile-v1',
      method: 'skill.list',
      payload: { sessionId },
    })
    const value = unwrapProxyResult(response, 'skills.list')
    return normalizeSkills(value)
  }
  if (gatewayOf(ctx) !== null) {
    const value = await invokeGateway(ctx, 'skills', 'list', { request: { sessionId } })
    return normalizeSkills(value)
  }
  throw unavailableError('skills-unavailable', '宿主没有提供技能目录服务')
}

async function callGoal(ctx, request) {
  const proxy = serviceOf(ctx, 'apiProxy')
  const proxyCall = proxy?.goals?.[request.action]
  if (typeof proxyCall === 'function') {
    const payload = {
      sessionId: request.sessionId,
      ref: request.ref,
      ...(request.objective === undefined ? {} : { objective: request.objective }),
      ...(request.maxGoalRounds === undefined ? {} : { maxGoalRounds: request.maxGoalRounds }),
    }
    const response = await proxyCall({
      rpcId: 'mobile-v1',
      method: `goals.${request.action}`,
      payload,
    })
    return unwrapProxyResult(response, `goals.${request.action}`)
  }
  const args = {
    agentId: request.sessionId,
    ref: request.ref,
    ...(request.action === 'edit'
      ? {
        request: {
          ...(request.objective === undefined ? {} : { objective: request.objective }),
          ...(request.maxGoalRounds === undefined ? {} : { maxGoalRounds: request.maxGoalRounds }),
        },
      }
      : {}),
  }
  return invokeGateway(ctx, 'goals', request.action, args)
}

function goalErrorCode(error) {
  if (!error || typeof error !== 'object') return ''
  if (typeof error.goalCode === 'string') return error.goalCode
  if (typeof error.details?.goalCode === 'string') return error.details.goalCode
  return typeof error.code === 'string' ? error.code.replace(/^gateway\//, '') : ''
}

function sendGoalFailure(res, error) {
  const goalCode = goalErrorCode(error)
  const message = typeof error?.message === 'string' && error.message
    ? error.message.slice(0, 200)
    : '目标操作失败'
  const mappings = {
    GOAL_STALE_REVISION: { status: 409, code: 'goal-stale-revision', message: '目标刚被更新，请刷新后重试' },
    GOAL_NOT_FOUND: { status: 404, code: 'goal-not-found', message: '当前会话没有目标' },
    GOAL_INVALID_TRANSITION: { status: 409, code: 'goal-invalid-transition', message: '当前目标状态不允许这个动作' },
    GOAL_AGENT_NOT_LIVE: { status: 409, code: 'goal-agent-not-live', message: '会话当前不在运行，不能修改目标' },
    GOAL_INVALID_EDIT: { status: 400, code: 'invalid-argument', message: '需要修改 objective 或 maxGoalRounds' },
    GOAL_INVALID_OBJECTIVE: { status: 400, code: 'invalid-argument', message: 'objective 不能为空' },
    GOAL_INVALID_MAX_ROUNDS: { status: 400, code: 'invalid-argument', message: 'maxGoalRounds 必须是正整数' },
    'session-not-found': { status: 404, code: 'session-not-found', message: '会话不存在' },
  }
  const mapped = mappings[goalCode]
  if (mapped !== undefined) {
    sendError(res, mapped.status, mapped.code, mapped.message)
    return
  }
  if (isUnavailableError(error)) {
    sendError(res, 503, 'goals-unavailable', '宿主没有提供目标服务')
    return
  }
  sendError(res, 502, 'goal-failed', message)
}

function sendSkillFailure(res, error) {
  const code = typeof error?.code === 'string' ? error.code.replace(/^gateway\//, '') : ''
  if (code === 'session-not-found') {
    sendError(res, 404, 'skills-session-not-found', '会话不存在')
    return
  }
  if (code === 'skills-unavailable' || isUnavailableError(error)) {
    sendError(res, 503, 'skills-unavailable', '宿主没有提供技能目录服务')
    return
  }
  const message = typeof error?.message === 'string' && error.message
    ? error.message.slice(0, 200)
    : '读取技能目录失败'
  sendError(res, 502, 'skills-failed', message)
}

function pathText(value, max) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text === '' || text.length > max) return ''
  return text
}

function normalizeLspPosition(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (!Number.isSafeInteger(value.line) || value.line < 0 || value.line > 10_000_000) return null
  if (!Number.isSafeInteger(value.character) || value.character < 0 || value.character > 10_000_000) return null
  return { line: value.line, character: value.character }
}

function normalizeLspRange(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const start = normalizeLspPosition(value.start)
  const end = normalizeLspPosition(value.end)
  if (start === null || end === null) return null
  return { start, end }
}

/** Parse one LSP query body using the seam's zero-based UTF-16 coordinates. */
export function parseLspQuery(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: '请求体必须是 JSON 对象' }
  }
  if (!LSP_OPERATIONS.has(body.operation)) {
    return { ok: false, message: 'operation 必须是 goToDefinition / findReferences / goToImplementation / hover' }
  }
  const filePath = pathText(body.filePath, MAX_LSP_TEXT)
  if (!filePath) return { ok: false, message: `filePath 必须是 1–${MAX_LSP_TEXT} 字符` }
  const workspaceRoot = pathText(body.workspaceRoot, MAX_LSP_TEXT)
  if (!workspaceRoot) return { ok: false, message: `workspaceRoot 必须是 1–${MAX_LSP_TEXT} 字符` }
  const position = normalizeLspPosition(body.position)
  if (position === null) return { ok: false, message: 'position.line 与 position.character 必须是非负整数' }
  return {
    ok: true,
    request: { operation: body.operation, filePath, position, workspaceRoot },
  }
}

function displayPathForUri(uri, workspaceUri) {
  if (typeof uri !== 'string') return ''
  if (!uri.startsWith('file:')) return uri.slice(0, MAX_LSP_URI)
  try {
    const target = new URL(uri)
    if (target.protocol !== 'file:') return uri.slice(0, MAX_LSP_URI)
    const targetPath = decodeURIComponent(target.pathname)
    if (typeof workspaceUri === 'string' && workspaceUri.startsWith('file:')) {
      const base = new URL(workspaceUri)
      if (base.protocol === 'file:') {
        const basePath = decodeURIComponent(base.pathname).replace(/\/+$/, '')
        if (targetPath === basePath) return '.'
        if (targetPath.startsWith(`${basePath}/`)) return targetPath.slice(basePath.length + 1).slice(0, MAX_LSP_URI)
      }
    }
    return targetPath.slice(0, MAX_LSP_URI)
  } catch {
    return uri.slice(0, MAX_LSP_URI)
  }
}

/** Normalize the closed LSP result union; malformed payloads are a host error. */
export function normalizeLspResult(value, operation) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    const error = new Error('LSP 返回结果形状不对')
    error.code = 'lsp-malformed'
    throw error
  }
  if (value.kind === 'locations') {
    if (!Array.isArray(value.locations)) {
      const error = new Error('LSP 返回结果缺少 locations')
      error.code = 'lsp-malformed'
      throw error
    }
    const resolvedWorkspaceUri = typeof value.resolvedWorkspaceUri === 'string'
      ? value.resolvedWorkspaceUri.slice(0, MAX_LSP_URI)
      : ''
    const locations = []
    for (const row of value.locations) {
      if (locations.length >= MAX_LSP_LOCATIONS) break
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue
      if (typeof row.uri !== 'string' || row.uri === '' || row.uri.length > MAX_LSP_URI) continue
      const range = normalizeLspRange(row.range)
      if (range === null) continue
      locations.push({
        uri: row.uri,
        displayPath: displayPathForUri(row.uri, resolvedWorkspaceUri),
        range,
      })
    }
    return {
      kind: 'locations',
      operation,
      locations,
      resolvedWorkspaceUri,
    }
  }
  if (value.kind === 'hover') {
    if (value.hover === null || value.hover === undefined) {
      return { kind: 'hover', operation, hover: null }
    }
    if (typeof value.hover !== 'object' || Array.isArray(value.hover) || typeof value.hover.contents !== 'string') {
      const error = new Error('LSP hover 结果形状不对')
      error.code = 'lsp-malformed'
      throw error
    }
    const contents = value.hover.contents.length > MAX_LSP_CONTENTS
      ? `${value.hover.contents.slice(0, MAX_LSP_CONTENTS)}…`
      : value.hover.contents
    const range = value.hover.range === undefined ? null : normalizeLspRange(value.hover.range)
    if (value.hover.range !== undefined && range === null) {
      const error = new Error('LSP hover range 形状不对')
      error.code = 'lsp-malformed'
      throw error
    }
    return {
      kind: 'hover',
      operation,
      hover: { contents, ...(range === null ? {} : { range }) },
    }
  }
  const error = new Error('LSP 返回了未知结果类型')
  error.code = 'lsp-malformed'
  throw error
}

function cordisError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function serializeBoundedJson(value, maxBytes, tooLargeCode, invalidCode) {
  let serialized
  try {
    serialized = JSON.stringify(value)
  } catch {
    throw cordisError(invalidCode, '值不是可序列化的 JSON')
  }
  if (serialized === undefined) throw cordisError(invalidCode, '值不是可序列化的 JSON')
  if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
    throw cordisError(tooLargeCode, `JSON 值超过 ${maxBytes} 字节上限`)
  }
  return { serialized, value: JSON.parse(serialized) }
}

function normalizeInspectSchema(value) {
  if (value === undefined) return null
  try {
    return serializeBoundedJson(
      value,
      MAX_CORDIS_SCHEMA_BYTES,
      'cordis-invalid-output',
      'cordis-invalid-output',
    ).value
  } catch {
    return null
  }
}

/** Normalize the Host `cordisInspect.list()` directory into a bounded JSON shape. */
export function normalizeCordisDirectory(value) {
  if (!Array.isArray(value)) {
    throw cordisError('cordis-invalid-output', 'Cordis 提供方目录形状不对')
  }
  const providers = []
  const seen = new Set()
  for (const row of value) {
    if (providers.length >= MAX_CORDIS_PROVIDERS) break
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    if (!CORDIS_PLATFORMS.has(row.platform)) continue
    const id = pathText(row.id, 120)
    if (!id) continue
    const key = `${row.platform}:${id}`
    if (seen.has(key)) continue
    seen.add(key)
    const description = typeof row.description === 'string'
      ? row.description.slice(0, MAX_CORDIS_TEXT)
      : ''
    const methods = []
    const seenMethods = new Set()
    for (const method of Array.isArray(row.methods) ? row.methods : []) {
      if (methods.length >= MAX_CORDIS_METHODS) break
      if (!method || typeof method !== 'object' || Array.isArray(method)) continue
      const name = pathText(method.name, 120)
      if (!name || seenMethods.has(name)) continue
      seenMethods.add(name)
      methods.push({
        name,
        description: typeof method.description === 'string'
          ? method.description.slice(0, MAX_CORDIS_TEXT)
          : '',
        inputSchema: normalizeInspectSchema(method.inputSchema),
        outputSchema: normalizeInspectSchema(method.outputSchema),
      })
    }
    providers.push({
      platform: row.platform,
      id,
      description,
      methods,
    })
  }
  return providers
}

/** Parse one `POST /cordis/inspect` body. */
export function parseCordisQuery(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: '请求体必须是 JSON 对象' }
  }
  const sessionId = requiredId(body.sessionId)
  if (!sessionId) return { ok: false, message: `sessionId 必须是 1–${MAX_ID} 字符` }
  if (!CORDIS_PLATFORMS.has(body.platform)) {
    return { ok: false, message: 'platform 必须是 host 或 client' }
  }
  const provider = pathText(body.provider, 120)
  if (!provider) return { ok: false, message: 'provider 必须是 1–120 字符' }
  const method = pathText(body.method, 120)
  if (!method) return { ok: false, message: 'method 必须是 1–120 字符' }
  const request = { sessionId, platform: body.platform, provider, method }
  if (Object.prototype.hasOwnProperty.call(body, 'input') && body.input !== undefined) {
    try {
      const bounded = serializeBoundedJson(
        body.input,
        MAX_CORDIS_INPUT_BYTES,
        'cordis-input-too-large',
        'cordis-invalid-input',
      )
      request.input = bounded.value
    } catch (error) {
      if (error?.code === 'cordis-input-too-large') {
        return { ok: false, message: `input 上限 ${MAX_CORDIS_INPUT_BYTES} 字节` }
      }
      return { ok: false, message: 'input 必须是合法 JSON 值' }
    }
  }
  return { ok: true, request }
}

function cordisInspectService(ctx) {
  const inspect = serviceOf(ctx, 'cordisInspect')
  if (
    inspect === null
    || typeof inspect.list !== 'function'
    || typeof inspect.query !== 'function'
  ) {
    throw unavailableError('cordis-unavailable', '宿主没有组合 Cordis 运行态检查服务')
  }
  return inspect
}

/** List the read-only Host/Client Cordis inspect provider directory. */
export function listCordisProviders(ctx) {
  const inspect = cordisInspectService(ctx)
  return normalizeCordisDirectory(inspect.list())
}

async function queryCordis(ctx, request) {
  const inspect = cordisInspectService(ctx)
  const agents = serviceOf(ctx, 'agents')
  if (agents === null || typeof agents.get !== 'function') {
    throw unavailableError('cordis-unavailable', '宿主没有组合 Agent 注册表')
  }
  let agent = null
  try {
    agent = agents.get(request.sessionId) ?? null
  } catch {
    agent = null
  }
  if (agent === null) {
    throw unavailableError('cordis-agent-not-live', '会话当前不在运行，不能查询 Cordis 运行时')
  }
  const input = Object.prototype.hasOwnProperty.call(request, 'input') ? request.input : undefined
  const data = await inspect.query(
    request.platform,
    request.provider,
    request.method,
    input,
    agent,
    AbortSignal.timeout(READ_TIMEOUT_MS),
  )
  return serializeBoundedJson(
    data,
    MAX_CORDIS_RESULT_BYTES,
    'cordis-result-too-large',
    'cordis-invalid-output',
  ).value
}

function sendCordisFailure(res, error) {
  const code = typeof error?.code === 'string' ? error.code.replace(/^gateway\//, '') : ''
  const name = typeof error?.name === 'string' ? error.name : ''
  const mappings = {
    'cordis-unavailable': { status: 503, code: 'cordis-unavailable', message: '宿主没有组合 Cordis 运行态检查服务' },
    'cordis-agent-not-live': { status: 409, code: 'cordis-agent-not-live', message: '会话当前不在运行，不能查询 Cordis 运行时' },
    INSPECT_PROVIDER_NOT_FOUND: { status: 404, code: 'cordis-provider-not-found', message: 'Cordis 提供方不存在' },
    INSPECT_METHOD_NOT_FOUND: { status: 404, code: 'cordis-method-not-found', message: 'Cordis 查询方法不存在' },
    INSPECT_TARGET_NOT_FOUND: { status: 404, code: 'cordis-target-not-found', message: 'Cordis 查询目标不存在' },
    INSPECT_INVALID_INPUT: { status: 400, code: 'invalid-argument', message: 'Cordis 查询参数不符合方法 schema' },
    INSPECT_INVALID_OUTPUT: { status: 502, code: 'cordis-invalid-output', message: 'Cordis 返回结果形状不对' },
    INSPECT_CLIENT_UNAVAILABLE: { status: 503, code: 'cordis-client-unavailable', message: '没有已连接的 Harness 页面响应客户端查询' },
    INSPECT_TIMEOUT: { status: 504, code: 'cordis-timeout', message: 'Cordis 查询超时', retryable: true },
    INSPECT_FAILED: { status: 502, code: 'cordis-failed', message: 'Cordis 提供方查询失败' },
    'cordis-invalid-output': { status: 502, code: 'cordis-invalid-output', message: 'Cordis 返回结果形状不对' },
    'cordis-result-too-large': { status: 502, code: 'cordis-result-too-large', message: `Cordis 查询结果超过 ${MAX_CORDIS_RESULT_BYTES} 字节，请缩小查询范围` },
  }
  const mapped = mappings[code]
  if (mapped !== undefined) {
    const { retryable, ...rest } = mapped
    sendError(res, rest.status, rest.code, rest.message, retryable ? { retryable: true } : {})
    return
  }
  if (isUnavailableError(error)) {
    sendError(res, 503, 'cordis-unavailable', '宿主没有组合 Cordis 运行态检查服务')
    return
  }
  if (name === 'TimeoutError' || name === 'AbortError' || code === 'ABORT_ERR') {
    sendError(res, 504, 'cordis-timeout', 'Cordis 查询超时', { retryable: true })
    return
  }
  const message = typeof error?.message === 'string' && error.message
    ? error.message.slice(0, 200)
    : 'Cordis 查询失败'
  sendError(res, 502, 'cordis-failed', message)
}

function sendLspFailure(res, error) {
  const code = typeof error?.code === 'string' ? error.code : ''
  const name = typeof error?.name === 'string' ? error.name : ''
  if (code === 'lsp-unavailable' || code === 'LSP_UNAVAILABLE' || isUnavailableError(error)) {
    sendError(res, 503, 'lsp-unavailable', '宿主没有提供 LSP 服务或该文件没有匹配的提供方')
    return
  }
  if (code === 'LSP_UNSUPPORTED_OPERATION') {
    sendError(res, 409, 'lsp-unsupported-operation', 'LSP 提供方不支持这个查询')
    return
  }
  if (code === 'LSP_MALFORMED_RESPONSE' || code === 'lsp-malformed') {
    sendError(res, 502, 'lsp-malformed', 'LSP 返回结果形状不对')
    return
  }
  if (name === 'TimeoutError' || name === 'AbortError' || code === 'ABORT_ERR') {
    sendError(res, 504, 'lsp-timeout', 'LSP 查询超时', { retryable: true })
    return
  }
  const message = typeof error?.message === 'string' && error.message
    ? error.message.slice(0, 200)
    : 'LSP 查询失败'
  sendError(res, 502, 'lsp-failed', message)
}

async function queryLsp(ctx, request) {
  const lsp = serviceOf(ctx, 'lsp')
  if (lsp === null || typeof lsp.query !== 'function') {
    throw unavailableError('lsp-unavailable', '宿主没有提供 LSP 服务')
  }
  const result = await lsp.query(request, AbortSignal.timeout(READ_TIMEOUT_MS))
  return normalizeLspResult(result, request.operation)
}

/**
 * Register `/skills` and `/session/goal` on the guarded v1 context.
 * @param {object} ctx - guarded context.
 * @param {{ basePath: string }} config - normalized config.
 * @returns {void}
 */
export function registerRuntimePanelRoutes(ctx, config) {
  const base = config.basePath

  const withAuth = async (req, res, mode = 'read', maxBody = mode === 'query' ? MAX_LSP_BODY : MAX_GOAL_BODY) => {
    let raw
    if (mode === 'write' || mode === 'query') {
      if (req.method !== 'POST') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
        return null
      }
      try {
        raw = await readRawBody(req, maxBody)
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
    const scope = mode === 'write' ? 'admin' : 'viewer'
    if (!scopeAllows(auth.device, scope)) {
      sendError(res, 403, 'scope-denied', mode === 'write' ? '需要管理员设备才能修改目标' : '这台设备不能读取运行态面板')
      return null
    }
    return auth
  }

  const register = (path, handler, mode = 'read') => {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: `${base}${path}`,
      auth: 'anonymous',
      handler: async (req, res) => {
        const auth = await withAuth(req, res, mode)
        if (auth === null) return
        await handler(req, res, auth)
      },
    }))
  }

  register('/skills', async (req, res, auth) => {
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const sessionId = requiredId(url.searchParams.get('sessionId'))
    if (!sessionId) {
      sendError(res, 400, 'invalid-argument', `sessionId 必须是 1–${MAX_ID} 字符`)
      return
    }
    let skills
    try {
      skills = await listSkills(ctx, sessionId)
    } catch (error) {
      sendSkillFailure(res, error)
      return
    }
    reply(req, res, auth, { ok: true, sessionId, skills }, sendJson)
  })

  register('/session/goal', async (req, res, auth) => {
    const parsed = parseGoalAction(auth.body)
    if (!parsed.ok) {
      sendError(res, 400, 'invalid-argument', parsed.message)
      return
    }
    let value
    try {
      value = await callGoal(ctx, parsed.request)
    } catch (error) {
      sendGoalFailure(res, error)
      return
    }
    const record = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    const ref = normalizeGoalRef(record.ref) ?? (parsed.request.action === 'clear' ? normalizeGoalRef(record) : null)
    const cleared = record.cleared === true
    reply(req, res, auth, {
      ok: true,
      action: parsed.request.action,
      ...(ref === null ? {} : { ref }),
      ...(cleared ? { cleared: true } : {}),
    }, sendJson)
  }, 'write')

  register('/lsp/query', async (req, res, auth) => {
    const parsed = parseLspQuery(auth.body)
    if (!parsed.ok) {
      sendError(res, 400, 'invalid-argument', parsed.message)
      return
    }
    let result
    try {
      result = await queryLsp(ctx, parsed.request)
    } catch (error) {
      sendLspFailure(res, error)
      return
    }
    reply(req, res, auth, { ok: true, ...result }, sendJson)
  }, 'query')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}/cordis/inspect`,
    auth: 'anonymous',
    handler: async (req, res) => {
      if (req.method === 'POST') {
        const auth = await withAuth(req, res, 'query', MAX_CORDIS_BODY)
        if (auth === null) return
        const parsed = parseCordisQuery(auth.body)
        if (!parsed.ok) {
          sendError(res, 400, 'invalid-argument', parsed.message)
          return
        }
        let data
        try {
          data = await queryCordis(ctx, parsed.request)
        } catch (error) {
          sendCordisFailure(res, error)
          return
        }
        reply(req, res, auth, {
          ok: true,
          platform: parsed.request.platform,
          provider: parsed.request.provider,
          method: parsed.request.method,
          data,
        }, sendJson)
        return
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        const auth = await withAuth(req, res, 'read')
        if (auth === null) return
        let providers
        try {
          providers = listCordisProviders(ctx)
        } catch (error) {
          sendCordisFailure(res, error)
          return
        }
        reply(req, res, auth, { ok: true, providers }, sendJson)
        return
      }
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET, POST' } })
    },
  }))
}
