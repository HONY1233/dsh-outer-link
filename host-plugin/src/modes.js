/**
 * Agent preset ("mode") roster plus an admin-gated switch for blank sessions.
 *
 * DeepSeek Harness fixes a session's preset once its first turn starts, so the
 * phone only offers the switch before then. Host diagnostics never cross the
 * wire: a broken preset is reported as unavailable without its internal text.
 * @module dsh-mobile-gateway/modes
 */
import request from './vendor/e2ee-request.cjs'

import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

const { readRawBody } = request

/** Largest mode-switch body. */
const MAX_MODE_BODY = 8 * 1024
/** Roster reads may wait for host activation; bound them like other reads. */
const READ_TIMEOUT_MS = 15_000
/** Selecting a preset recomposes the Agent, which can take a little longer. */
const SELECT_TIMEOUT_MS = 30_000

/** Built-in preset display copy, shared with the desktop UI. */
const BUILTIN_PRESETS = Object.freeze({
  standard: {
    name: '标准模式',
    description: '处理代码、文件和资料，适合大多数任务。Agent 会按需使用检索、编辑和终端等工具。',
  },
  ptc: {
    name: 'PTC 模式',
    description: '包含标准模式的所有能力，更适合批量调用工具，并对结果进行筛选、整理、去重、统计或汇总的任务。',
  },
  minimal: {
    name: '极简模式',
    description: 'Agent 使用终端和图片读取工具，并支持上下文压缩，适合测试和对比其基础表现。',
  },
  cordis: {
    name: '创造模式',
    description: '用对话定制 DSH：让 Agent 编写插件，添加新功能或界面；也能组合工具和提示词，创建自己的模式。',
  },
})

/**
 * @param {object} ctx - plugin context.
 * @param {string} name - service name.
 * @returns {any|null} the service, when loaded.
 */
function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

/**
 * Race one host promise against a deadline without leaking a rejected loser.
 * @template T
 * @param {Promise<T>} promise - host operation.
 * @param {number} ms - deadline.
 * @returns {Promise<T>} settled value.
 */
async function withTimeout(promise, ms) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @param {number} status - HTTP status.
 * @param {string} code - stable machine code.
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

/**
 * Read the preset roster with display copy resolved for Chinese clients.
 * @param {object} ctx - plugin context.
 * @returns {Promise<{ ok: true, unavailable: boolean, items: object[] }>} roster.
 */
export async function readAgentPresets(ctx) {
  const service = serviceOf(ctx, 'agentPresets')
  if (service === null || typeof service.list !== 'function') {
    return { ok: true, unavailable: true, items: [] }
  }
  let rows
  try {
    rows = await withTimeout(Promise.resolve().then(() => service.list()), READ_TIMEOUT_MS)
  } catch {
    return { ok: true, unavailable: true, items: [] }
  }
  const defaultId = typeof service.defaultId === 'string' ? service.defaultId : undefined
  const items = []
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row === null || typeof row !== 'object') continue
    if (typeof row.id !== 'string' || row.id.trim() === '' || row.id.length > 128) continue
    const builtin = BUILTIN_PRESETS[row.id]
    const name = typeof row.name === 'string' && row.name.trim() !== ''
      ? row.name.trim()
      : builtin?.name ?? row.id
    const description = typeof row.description === 'string' && row.description.trim() !== ''
      ? row.description.trim()
      : builtin?.description ?? ''
    items.push({
      id: row.id,
      name,
      description,
      isDefault: row.id === defaultId,
      available: typeof row.broken === 'string' ? false : true,
    })
  }
  return { ok: true, unavailable: false, items }
}

/**
 * Switch one session's preset before its first turn.
 * @param {object} ctx - plugin context.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @param {unknown} agentPreset - requested preset id.
 * @returns {Promise<{ ok: true, agentPreset: string }>} committed preset.
 */
export async function selectAgentPreset(ctx, controller, sessionId, agentPreset) {
  if (typeof agentPreset !== 'string' || agentPreset.trim() === '' || agentPreset.length > 128) {
    throw failure(400, 'invalid-argument', 'agentPreset 必须是 1–128 个字符', false)
  }
  const wanted = agentPreset.trim()
  const service = serviceOf(ctx, 'agentPresets')
  if (
    service === null ||
    typeof service.select !== 'function' ||
    controller === null ||
    typeof controller.resolveAgent !== 'function'
  ) {
    throw failure(503, 'modes-unavailable', '宿主没有提供会话模式服务', false)
  }
  let found
  try {
    found = await withTimeout(
      Promise.resolve().then(() => controller.resolveAgent(sessionId)),
      READ_TIMEOUT_MS,
    )
  } catch {
    throw failure(503, 'host-error', '读取会话失败，请稍后重试', true)
  }
  if (found === null || typeof found !== 'object') {
    throw failure(503, 'host-error', '读取会话失败，请稍后重试', true)
  }
  if ('error' in found) {
    const code = typeof found.error?.code === 'string' ? found.error.code : ''
    if (code === 'session/not-found') throw failure(404, 'not-found', '会话不存在', false)
    if (code === 'session/agent-busy' || code === 'session/writer-held') {
      throw failure(409, 'host-busy', '会话当前无法切换模式，请稍后重试', true)
    }
    throw failure(503, 'host-error', '读取会话失败，请稍后重试', true)
  }
  try {
    const committed = await withTimeout(
      Promise.resolve().then(() => service.select(found.agent, wanted)),
      SELECT_TIMEOUT_MS,
    )
    if (typeof committed !== 'string' || committed === '') {
      throw failure(503, 'host-error', '切换到该模式失败', true)
    }
    return { ok: true, agentPreset: committed }
  } catch (error) {
    if (Number.isInteger(error?.status)) throw error
    const code = typeof error?.code === 'string' ? error.code : ''
    if (code === 'agent-preset/locked') {
      throw failure(409, 'mode-locked', '会话已开始，模式不可更改', false)
    }
    if (code === 'agent-preset/not-found' || code === 'agent-preset/no-default' || code === 'agent-preset/invalid') {
      throw failure(404, 'mode-not-found', '所选模式不可用或不存在', false)
    }
    if (code === 'session/agent-busy' || code === 'session/writer-held') {
      throw failure(409, 'host-busy', '会话当前无法切换模式，请稍后重试', true)
    }
    throw failure(503, 'host-error', '切换到该模式失败', true)
  }
}

/**
 * Register `/agent-presets` on the Host web server.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ basePath: string }} config - route configuration.
 * @returns {void}
 */
export function registerModeRoutes(ctx, config) {
  const base = config.basePath
  const route = async (req, res) => {
    const auth = authenticate(req, Buffer.alloc(0))
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', {
        headers: { Allow: 'GET' },
      })
      return
    }
    if (!scopeAllows(auth.device, 'viewer')) {
      sendError(res, 403, 'scope-denied', '这台设备不能查看会话模式')
      return
    }
    try {
      const body = await readAgentPresets(ctx)
      reply(req, res, auth, body, sendJson)
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 503
      sendError(
        res,
        status,
        typeof error?.code === 'string' ? error.code : 'host-error',
        error instanceof Error ? error.message : '读取会话模式失败',
        status === 503 ? { retryable: true } : {},
      )
    }
  }
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${base}/agent-presets`,
      auth: 'anonymous',
      handler: route,
    }),
  )
}

/**
 * Parse a mode-switch body; kept small so the route can reuse its error shape.
 * @param {import('node:http').IncomingMessage} req - request.
 * @returns {Promise<Buffer>} raw body.
 */
export async function readModeBody(req) {
  return readRawBody(req, MAX_MODE_BODY)
}
