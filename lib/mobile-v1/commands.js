/**
 * Slash-command discovery and dispatch (supplement §7.2, M5-02).
 *
 * Discovery reads the Host command registry through the gateway; it never
 * registers a new RPC method. A prompt consisting of one text block that starts
 * with `/` is dispatched through `commands.execute` first, and only falls back
 * to `session.prompt` when the command is unknown or the Host has no registry.
 * @module dsh-mobile-v1/commands
 */
import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'

const READ_TIMEOUT_MS = 15_000
const CACHE_LIMIT = 200

/** Last observed device-level command list for sessions without a live agent. */
let lastDeviceCommands = []

function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

/** Normalize Host command descriptors into the mobile suggestion shape. */
export function normalizeCommands(descriptors) {
  if (!Array.isArray(descriptors)) return []
  return descriptors
    .filter((descriptor) => descriptor && typeof descriptor.name === 'string' && descriptor.name !== '' && typeof descriptor.description === 'string')
    .slice(0, CACHE_LIMIT)
    .map((descriptor) => ({
      name: descriptor.name.slice(0, 128),
      description: descriptor.description.slice(0, 512),
      ...(descriptor.input && typeof descriptor.input === 'object' && typeof descriptor.input.hint === 'string' && descriptor.input.hint !== ''
        ? { input: { hint: descriptor.input.hint.slice(0, 256) } }
        : {}),
    }))
}

async function invokeCommands(ctx, method, args) {
  const proxy = serviceOf(ctx, 'apiProxy')
  const call = proxy?.commands?.[method]
  if (typeof call === 'function') {
    const response = await call({
      rpcId: 'mobile-v1',
      method: `commands.${method}`,
      payload: args,
    })
    const result = response?.result
    if (result?.ok !== true) {
      const error = new Error(typeof result?.error?.message === 'string' ? result.error.message : '命令服务调用失败')
      if (typeof result?.error?.code === 'string') error.code = result.error.code
      throw error
    }
    return result.value
  }
  const gateway = serviceOf(ctx, 'typertGateway')
  if (gateway === null || typeof gateway.invoke !== 'function') {
    const error = new Error('宿主没有提供命令注册表')
    error.code = 'commands-unavailable'
    throw error
  }
  const peer = serviceOf(ctx, 'connection')?.browserPeer ?? null
  return gateway.invoke({
    namespace: 'commands',
    method,
    args,
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    ...(peer === null ? {} : { peer }),
  })
}

/**
 * List commands visible to one session, or the last device-level copy.
 * Empty/unavailable results degrade to an empty list, never a prompt error.
 * @param {object} ctx - plugin context.
 * @param {string} [sessionId] - active session.
 * @returns {Promise<object[]>} normalized commands.
 */
export async function listCommands(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return [...lastDeviceCommands]
  try {
    const items = normalizeCommands(await invokeCommands(ctx, 'list', { agentId: sessionId }))
    if (items.length > 0) lastDeviceCommands = items
    return items
  } catch {
    return []
  }
}

/**
 * Try dispatching one slash line. Unknown commands and a missing registry fall
 * back to a normal prompt; other Host failures surface as errors.
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @param {string} line - trimmed slash text.
 * @returns {Promise<{ handled: boolean, value?: unknown }>} dispatch result.
 */
export async function executeSlashCommand(ctx, sessionId, line) {
  try {
    const value = await invokeCommands(ctx, 'execute', {
      agentId: sessionId,
      line,
      submittedAttachments: [],
    })
    if (value === undefined || value === null) return { handled: false }
    return { handled: true, value }
  } catch (error) {
    if (error?.code === 'commands-unavailable' || error?.code === 'host-unavailable' || error?.code === 'gateway/service-unavailable') {
      return { handled: false }
    }
    if (error?.code === 'gateway/method-unavailable' || error?.code === 'gateway/invocation-unavailable') {
      return { handled: false }
    }
    throw error
  }
}

/**
 * Register `GET /commands?sessionId=…` on the guarded v1 context.
 * @param {object} ctx - guarded context.
 * @param {{ basePath: string }} config - normalized config.
 * @returns {void}
 */
export function registerCommandRoutes(ctx, config) {
  const base = config.basePath
  const route = async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
      return
    }
    const auth = authenticate(req)
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return
    }
    if (!scopeAllows(auth.device, 'viewer')) {
      sendError(res, 403, 'scope-denied', '这台设备不能读取命令目录')
      return
    }
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const sessionId = url.searchParams.get('sessionId') ?? ''
    reply(req, res, auth, { ok: true, items: await listCommands(ctx, sessionId) }, sendJson)
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}/commands`,
    auth: 'anonymous',
    handler: route,
  }))
}
