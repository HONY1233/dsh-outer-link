/**
 * Session read routes: list, history page, and the live SSE stream.
 *
 * Calls the Host `sessionController` service in process, so the gateway stays a
 * projection layer rather than a second source of session truth.
 * @module dsh-mobile-gateway/sessions
 */
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { replayableWrite, requestIdFromRequest, sharedActivationGate } from './activation-gate.js'
import { executeSlashCommand } from './commands.js'
import { authenticate, reply } from './auth.js'
import { sendError, sendJson } from './http.js'
import { readDeliverable, readJobOutput, readPluginContent, stopJob } from './plugin-content.js'
import { readSessionStats } from './stats.js'
import { handleTerminalRequest, installTerminalCleanup } from './terminals.js'
import { expireInteractions, pendingApprovalCount, pendingInteractions, subscribe } from './interactions.js'
import { foldChunk, foldHistory, foldLiveEntry } from './project.js'
import { sanitizeSearchQuery } from './model-catalog.js'
import { readModels } from './models.js'
import { scopeAllows } from './store.js'
import { resolveWorkspaceFile } from './workspaces.js'
import e2ee from './vendor/e2ee.cjs'
import request from './vendor/e2ee-request.cjs'

const { readRawBody } = request

/** Heartbeat cadence required by the contract. */
const HEARTBEAT_MS = 15_000
/** List read bound; a stuck Host read must not hold the phone's request open. */
const READ_TIMEOUT_MS = 15_000
/** Sealed body bound for text-only writes; attachment writes take the larger cap. */
const MAX_INPUT_BODY = 256 * 1024
/** Admission bound; the Host may hold a prompt, but not indefinitely. */
const PROMPT_TIMEOUT_MS = 60_000
/** Refuse runaway text before it reaches the Host. */
const MAX_PROMPT_CHARS = 100_000
/** Image formats the Host attachment store accepts. */
const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
/** Images one prompt may carry. */
const MAX_PROMPT_IMAGES = 8
/** Longest sealed body accepted for a prompt or upload. */
const MAX_ATTACHMENT_BODY = 48 * 1024 * 1024
/** Backfill pages one reconnect repair may read before asking for a full resync. */
const BACKFILL_MAX_PAGES = 10

/** Live streams per device, so revoking a device also drops its open SSE. */
const deviceStreams = new Map()

/**
 * Abort every live stream owned by one device.
 * @param {string} deviceId - revoked device.
 * @returns {number} streams aborted.
 */
export function dropDeviceStreams(deviceId) {
  const streams = deviceStreams.get(deviceId)
  if (!streams) return 0
  let dropped = 0
  for (const abort of [...streams]) {
    dropped += 1
    abort.abort()
  }
  deviceStreams.delete(deviceId)
  return dropped
}

/**
 * Resolve the Host session controller without making the plugin unloadable when
 * the profile does not compose it.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @returns {any|null} the service, or null when absent.
 */
export function controllerOf(ctx) {
  try {
    return ctx.get('sessionController') ?? null
  } catch {
    return null
  }
}

/**
 * Resolve the Host workspace registry, which owns the pin/archive sets.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @returns {any|null} the registry, or null when absent.
 */
function registryOf(ctx) {
  try {
    return ctx.get('workspaceRegistry') ?? null
  } catch {
    return null
  }
}

/**
 * Map a registry lifecycle failure onto the contract error vocabulary.
 * @param {unknown} error - failure thrown by the registry.
 * @returns {{ status: number, code: string, message: string, retryable?: boolean }} failure.
 */
function lifecycleFailure(error) {
  const name = error instanceof Error ? error.name : ''
  if (name.includes('UnknownSession')) return { status: 404, code: 'not-found', message: '会话不存在' }
  if (name.includes('ActiveSession')) {
    return { status: 409, code: 'session-active', message: '会话正在运行，先停止再归档' }
  }
  if (name.includes('ArchivedSessionPin')) {
    return { status: 409, code: 'session-archived', message: '已归档的会话不能置顶' }
  }
  return {
    status: 503,
    code: 'host-error',
    message: error instanceof Error ? error.message : '会话状态更新失败',
    retryable: true,
  }
}

/** @returns {AbortSignal} read timeout signal. */
function readSignal() {
  return AbortSignal.timeout(READ_TIMEOUT_MS)
}

/**
 * Project one Host summary into a contract session row.
 * @param {any} summary - Host session summary.
 * @param {Set<string>} [pinned] - registry pin set.
 * @param {Set<string>} [archived] - registry archive set.
 * @returns {object} contract row.
 */
function summaryRow(summary, pinned = new Set(), archived = new Set()) {
  const title = summary?.projections?.values?.title
  return {
    sessionId: summary.sessionId,
    title: typeof title === 'string' ? title : '',
    running: summary.running === true,
    blank: summary.blank === true,
    updatedAt: summary.updatedAt,
    pinned: pinned.has(summary.sessionId),
    archived: archived.has(summary.sessionId),
    ...(typeof summary.cwd === 'string' ? { cwd: summary.cwd } : {}),
    ...(typeof summary.origin === 'string' ? { origin: summary.origin } : {}),
    ...(typeof summary.agentPreset === 'string' ? { agentPreset: summary.agentPreset } : {}),
  }
}

/**
 * List sessions.
 * @param {any} controller - Host session controller.
 * @param {AbortSignal} signal - read bound.
 * @param {{ pinned?: Set<string>, archived?: Set<string>, archivedOnly?: boolean }} [lifecycle] - registry state.
 * @returns {Promise<object[]>} contract rows.
 */
export async function listSessions(controller, signal = readSignal(), lifecycle = {}) {
  const value = await controller.list({}, signal)
  const items = Array.isArray(value?.items) ? value.items : []
  const pinned = lifecycle.pinned instanceof Set ? lifecycle.pinned : new Set()
  const archived = lifecycle.archived instanceof Set ? lifecycle.archived : new Set()
  const archivedOnly = lifecycle.archivedOnly === true
  return items
    .filter((summary) => archived.has(summary.sessionId) === archivedOnly)
    .map((summary) => summaryRow(summary, pinned, archived))
}

/**
 * Read one message page.
 *
 * Without `afterSeq` this is a plain tail page. With `afterSeq` it repairs a
 * reconnect gap: pages walk backwards from the tail until a raw event at or
 * below the phone's watermark is seen, so continuity is proven with dense event
 * seqs rather than the sparse projected item seqs. Gaps older than the bounded
 * window ask the client for a full resync.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @param {{ beforeSeq?: number, afterSeq?: number, limit: number }} query - paging request.
 * @param {AbortSignal} signal - read bound.
 * @returns {Promise<object>} contract page.
 */
export async function readMessages(controller, sessionId, { beforeSeq, afterSeq, limit }, signal = readSignal()) {
  if (afterSeq === undefined) {
    const request = {
      address: { kind: 'session', sessionId },
      maxMessages: limit,
      ...(beforeSeq === undefined ? {} : { beforeSeq }),
    }
    const page = await controller.page(request, signal)
    const folded = foldHistory(page.records ?? [], page.cursor)
    return {
      ok: true,
      items: folded.items,
      hasMore: page.hasMore === true,
      lastSeq: page.cursor,
      ...(folded.oldestSeq === undefined ? {} : { oldestSeq: folded.oldestSeq }),
    }
  }

  const collected = []
  let cursor
  let lastSeq
  let lastPageHasMore = false
  let covered = afterSeq <= 0
  for (let pageIndex = 0; pageIndex < BACKFILL_MAX_PAGES; pageIndex += 1) {
    const page = await controller.page({
      address: { kind: 'session', sessionId },
      maxMessages: Math.min(limit, 200),
      ...(cursor === undefined ? {} : { beforeSeq: cursor }),
    }, signal)
    if (lastSeq === undefined) lastSeq = page.cursor
    const records = Array.isArray(page.records) ? page.records : []
    collected.push(...records)
    if (records.some((record) => (record.event?.seq ?? -1) <= afterSeq)) {
      covered = true
      break
    }
    lastPageHasMore = page.hasMore === true
    if (!lastPageHasMore) break
    cursor = page.cursor
  }

  const bySeq = new Map()
  for (const record of collected) {
    const seq = record.event?.seq
    if (typeof seq === 'number') bySeq.set(seq, record)
  }
  const ordered = [...bySeq.values()].sort((a, b) => a.event.seq - b.event.seq)
  const folded = foldHistory(ordered, lastSeq)
  return {
    ok: true,
    items: folded.items.filter((item) => item.seq > afterSeq),
    hasMore: lastPageHasMore,
    lastSeq,
    ...(folded.oldestSeq === undefined ? {} : { oldestSeq: folded.oldestSeq }),
    resyncRequired: !covered,
  }
}

/**
 * Map a Host failure onto the contract's error vocabulary.
 *
 * `RemoteError` is identified structurally (`code` + `isDSHRemoteError`) so the
 * gateway does not depend on a specific Harness package instance.
 * @param {unknown} error - failure thrown by the Host service.
 * @returns {{ status: number, code: string, message: string, retryable?: boolean, details?: object }} contract failure.
 */
function hostFailure(error) {
  const hostCode = error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
  const message = error instanceof Error ? error.message : '宿主拒绝了这次请求'
  if (hostCode === 'session/not-found') {
    return { status: 404, code: 'not-found', message: '会话不存在' }
  }
  if (hostCode === 'session/agent-busy' || hostCode === 'session/steer-unavailable' || hostCode === 'session/queue-item-not-found') {
    return {
      status: 409,
      code: 'invalid-argument',
      message: '会话当前无法接受这条输入，请稍后重试',
      retryable: true,
      details: { reason: hostCode },
    }
  }
  if (hostCode === 'session/attachment-invalid' || hostCode === 'gateway/bad-request') {
    return { status: 400, code: 'invalid-argument', message, details: { reason: hostCode } }
  }
  if (hostCode === 'models-unavailable') {
    return { status: 503, code: 'host-error', message, retryable: false, details: { reason: hostCode } }
  }
  if (hostCode === 'attachment-unavailable') {
    return { status: 503, code: 'host-error', message, retryable: false, details: { reason: hostCode } }
  }
  if (hostCode === 'model-unavailable' || hostCode === 'session/model-unavailable') {
    return { status: 400, code: 'invalid-argument', message, details: { reason: hostCode } }
  }
  return {
    status: 503,
    code: 'host-error',
    message,
    retryable: true,
    ...(hostCode === '' ? {} : { details: { reason: hostCode } }),
  }
}

/**
 * Host codes that mean the session can no longer be followed. These are
 * business/continuity failures: the stream must terminate visibly and the
 * client must not retry automatically. Physical transport failures (network
 * errors without one of these codes, or explicit retryable=true) stay
 * retryable so the client can reconnect with jitter.
 */
const STREAM_CONTINUITY_CODES = new Set([
  'session/not-found',
  'session/archived',
  'session/closed',
  'session/terminated',
  'session/deleted',
  'session/revoked',
  'scope-denied',
  'permission/denied',
  'invalid-argument',
  'gateway/bad-request',
  'credential-expired',
  'unpaired',
  'unsupported-version',
  'capability-disabled',
])

/**
 * Classify a failure thrown while following a session stream.
 * @param {unknown} error - failure from controller.follow().
 * @returns {{ code: string, message: string, retryable: boolean }} SSE error payload.
 */
export function classifyStreamFailure(error) {
  const hostCode = error !== null && typeof error === 'object' && typeof error.code === 'string'
    ? error.code
    : ''
  const explicitRetryable = error !== null && typeof error === 'object' && typeof error.retryable === 'boolean'
    ? error.retryable
    : undefined
  const retryable = explicitRetryable !== undefined
    ? explicitRetryable
    : !STREAM_CONTINUITY_CODES.has(hostCode)
  if (hostCode === 'session/not-found' || hostCode === 'session/deleted') {
    return { code: 'not-found', message: '会话不存在', retryable: false }
  }
  if (hostCode === 'session/archived') {
    return { code: 'not-found', message: '会话已归档', retryable: false }
  }
  if (hostCode === 'session/closed' || hostCode === 'session/terminated' || hostCode === 'session/revoked') {
    return { code: 'not-found', message: '会话已结束', retryable: false }
  }
  if (hostCode === 'scope-denied' || hostCode === 'permission/denied') {
    return { code: 'scope-denied', message: '这台设备没有查看这条会话的权限', retryable: false }
  }
  if (hostCode === 'invalid-argument' || hostCode === 'gateway/bad-request') {
    return { code: 'invalid-argument', message: '流请求参数无效', retryable: false }
  }
  if (hostCode === 'credential-expired' || hostCode === 'unpaired') {
    return { code: 'credential-expired', message: '设备凭据已失效，请重新配对', retryable: false }
  }
  if (hostCode === 'unsupported-version') {
    return { code: 'unsupported-version', message: '宿主契约版本过旧，请升级宿主', retryable: false }
  }
  if (hostCode === 'capability-disabled') {
    return { code: 'capability-disabled', message: '宿主未启用会话流', retryable: false }
  }
  return {
    code: 'host-error',
    message: error instanceof Error && error.message !== '' ? error.message : 'stream failed',
    retryable,
  }
}

/**
 * Ask the Host whether a turn is running.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @returns {Promise<boolean|undefined>} running flag, or undefined when unknown.
 */
async function runningOf(controller, sessionId) {
  try {
    const state = await controller.state({ sessionId }, readSignal())
    return typeof state?.running === 'boolean' ? state.running : undefined
  } catch {
    return undefined
  }
}

/**
 * Decoded length of a canonical base64 string, or -1 when it is not canonical.
 * @param {string} data - base64 text.
 * @returns {number} decoded byte count, or -1.
 */
function base64Bytes(data) {
  if (data.length === 0 || data.length % 4 !== 0) return -1
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return -1
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return (data.length / 4) * 3 - padding
}

/**
 * Validate one prompt body from the contract vocabulary: text, inline images,
 * and file receipts staged by `/upload`.
 * @param {unknown} body - decrypted request body.
 * @param {{ maxAttachmentBytes?: number }} [options] - deployment attachment bound.
 * @returns {{ ok: true, request: { content: object[], clientMessageId: string, mode: 'auto'|'queue'|'steer' } }
 *          | { ok: false, message: string }} parsed request or a validation message.
 */
export function parsePrompt(body, options = {}) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: '请求体必须是 JSON 对象' }
  }
  const maxAttachmentBytes = Number.isSafeInteger(options.maxAttachmentBytes) && options.maxAttachmentBytes > 0
    ? options.maxAttachmentBytes
    : 26_214_400
  const clientMessageId = body.clientMessageId
  if (typeof clientMessageId !== 'string' || clientMessageId === '' || clientMessageId.length > 64) {
    return { ok: false, message: 'clientMessageId 必须是 1–64 个字符' }
  }
  const mode = body.mode ?? 'auto'
  if (mode !== 'auto' && mode !== 'queue' && mode !== 'steer') {
    return { ok: false, message: 'mode 必须是 auto / queue / steer' }
  }
  if (!Array.isArray(body.content) || body.content.length === 0) {
    return { ok: false, message: 'content 至少要有一个文本块' }
  }
  const content = []
  let chars = 0
  let images = 0
  let attachmentBytes = 0
  for (const part of body.content) {
    if (part === null || typeof part !== 'object') {
      return { ok: false, message: 'content 里有无效的块' }
    }
    if (part.type === 'text') {
      if (typeof part.text !== 'string') return { ok: false, message: '文本块缺少 text' }
      chars += part.text.length
      if (chars > MAX_PROMPT_CHARS) return { ok: false, message: `文本超过 ${MAX_PROMPT_CHARS} 字符上限` }
      content.push({ type: 'text', text: part.text })
      continue
    }
    if (part.type === 'image') {
      if (!IMAGE_MEDIA_TYPES.has(part.mediaType)) {
        return { ok: false, message: '图片必须是 png / jpeg / webp / gif' }
      }
      if (typeof part.data !== 'string') return { ok: false, message: '图片块缺少 data' }
      const bytes = base64Bytes(part.data)
      if (bytes < 0) return { ok: false, message: '图片 data 不是合法 base64' }
      if (bytes > maxAttachmentBytes) {
        return { ok: false, message: `单张图片超过 ${maxAttachmentBytes} 字节上限` }
      }
      images += 1
      if (images > MAX_PROMPT_IMAGES) return { ok: false, message: `一条消息最多 ${MAX_PROMPT_IMAGES} 张图片` }
      attachmentBytes += bytes
      if (attachmentBytes > maxAttachmentBytes) {
        return { ok: false, message: `附件合计超过 ${maxAttachmentBytes} 字节上限` }
      }
      content.push({
        type: 'image',
        mediaType: part.mediaType,
        data: part.data,
        ...(typeof part.name === 'string' && part.name !== '' ? { name: part.name.slice(0, 255) } : {}),
      })
      continue
    }
    if (part.type === 'file') {
      if (typeof part.receiptId !== 'string' || part.receiptId === '' || part.receiptId.length > 128) {
        return { ok: false, message: '文件块需要 1–128 字符的 receiptId' }
      }
      content.push({ type: 'file', receiptId: part.receiptId })
      continue
    }
    return { ok: false, message: 'content 只支持 text / image / file 块' }
  }
  return { ok: true, request: { content, clientMessageId, mode } }
}

/**
 * Admit one prompt into the Host session.
 *
 * The contract's `auto` resolves to `queue`: that is the Web composer's default
 * busy behavior, and steering stays an explicit client choice.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @param {{ content: { type: 'text', text: string }[], clientMessageId: string, mode: 'auto'|'queue'|'steer' }} input - parsed request.
 * @param {AbortSignal} [signal] - admission bound.
 * @returns {Promise<{ ok: true, mode: 'sent'|'queued'|'steered' }>} contract receipt.
 */
export async function promptSession(controller, sessionId, input, signal = AbortSignal.timeout(PROMPT_TIMEOUT_MS)) {
  const running = await runningOf(controller, sessionId)
  const mode = input.mode === 'steer' ? 'steer' : 'queue'
  await controller.prompt({
    requestId: input.clientMessageId,
    sessionId,
    mode,
    content: input.content,
  }, signal)
  return {
    ok: true,
    mode: mode === 'steer' ? 'steered' : running === true ? 'queued' : 'sent',
  }
}

/**
 * Cancel the running turn, if any.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @returns {Promise<{ ok: true, cancelled: boolean }>} contract receipt.
 */
export async function cancelSession(controller, sessionId) {
  const running = await runningOf(controller, sessionId)
  controller.cancel({ sessionId })
  return { ok: true, cancelled: running === true }
}

/**
 * Resolve one optional Host service.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} name - service name.
 * @returns {any|null} the service, or null.
 */
function serviceOf(ctx, name) {
  try {
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

/**
 * Stage one verbatim file upload under a session.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} sessionId - receiving session.
 * @param {unknown} body - decrypted `{ name?, data }` body.
 * @param {number} maxBytes - decoded byte cap.
 * @returns {Promise<{ ok: true, value: object } | { ok: false, status: number, code: string, message: string }>} staged receipt or a refusal.
 */
async function uploadFile(ctx, sessionId, body, maxBytes, transferService = null) {
  const object = body !== null && typeof body === 'object' ? body : {}
  let bytes
  let defaultName
  if (typeof object.fileId === 'string' && object.fileId !== '') {
    if (transferService === null || typeof transferService.readCompleted !== 'function') {
      return { ok: false, status: 503, code: 'host-error', message: '宿主没有加载分块传输服务' }
    }
    const staged = transferService.readCompleted(object.fileId)
    if (staged.ok !== true) {
      return { ok: false, status: staged.status, code: staged.code, message: staged.message }
    }
    bytes = staged.bytes.length
    if (bytes <= 0) return { ok: false, status: 400, code: 'invalid-argument', message: '文件为空' }
    if (bytes > maxBytes) {
      return { ok: false, status: 413, code: 'invalid-argument', message: `文件超过 ${maxBytes} 字节上限` }
    }
    defaultName = typeof staged.record.name === 'string' && staged.record.name !== '' ? staged.record.name : undefined
    const uploads = serviceOf(ctx, 'fileUploads')
    if (uploads === null || typeof uploads.uploadStream !== 'function') {
      return { ok: false, status: 503, code: 'host-error', message: '宿主没有加载文件上传服务' }
    }
    const name = typeof object.name === 'string' && object.name !== '' ? object.name.slice(0, 255) : defaultName
    const value = await uploads.uploadStream({
      sessionId,
      data: [staged.bytes],
      ...(name === undefined ? {} : { name }),
    })
    return {
      ok: true,
      value: {
        ok: true,
        receiptId: String(value.receiptId),
        ...(value.file === undefined ? {} : { file: value.file }),
      },
    }
  }
  const data = object.data
  if (typeof data !== 'string' || data === '') {
    return { ok: false, status: 400, code: 'invalid-argument', message: '需要 base64 的 data' }
  }
  bytes = base64Bytes(data)
  if (bytes < 0) return { ok: false, status: 400, code: 'invalid-argument', message: 'data 不是合法 base64' }
  if (bytes > maxBytes) {
    return { ok: false, status: 413, code: 'invalid-argument', message: `文件超过 ${maxBytes} 字节上限` }
  }
  const uploads = serviceOf(ctx, 'fileUploads')
  if (uploads === null || typeof uploads.uploadStream !== 'function') {
    return { ok: false, status: 503, code: 'host-error', message: '宿主没有加载文件上传服务' }
  }
  const name = typeof object.name === 'string' && object.name !== '' ? object.name.slice(0, 255) : undefined
  const value = await uploads.uploadStream({
    sessionId,
    data: [Buffer.from(data, 'base64')],
    ...(name === undefined ? {} : { name }),
  })
  return {
    ok: true,
    value: {
      ok: true,
      receiptId: String(value.receiptId),
      ...(value.file === undefined ? {} : { file: value.file }),
    },
  }
}

/**
 * Stage one file that already lives inside a registered workspace. The file is
 * read by the Host, so its bytes never round-trip through the phone.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} sessionId - receiving session.
 * @param {unknown} body - decrypted `{ workspaceId, path }` body.
 * @param {number} maxBytes - byte cap.
 * @returns {Promise<{ ok: true, value: object } | { ok: false, status: number, code: string, message: string }>} staged receipt or a refusal.
 */
async function attachWorkspaceFile(ctx, sessionId, body, maxBytes) {
  const workspaceId = body !== null && typeof body === 'object' && typeof body.workspaceId === 'string'
    ? body.workspaceId.trim()
    : ''
  const path = body !== null && typeof body === 'object' && typeof body.path === 'string' ? body.path : ''
  if (workspaceId === '' || path.trim() === '') {
    return { ok: false, status: 400, code: 'invalid-argument', message: '需要 workspaceId 和 path' }
  }

  let resolved
  try {
    resolved = await resolveWorkspaceFile(ctx, workspaceId, path)
  } catch (error) {
    const code = error?.code
    if (code === 'workspace-unavailable') {
      return { ok: false, status: 503, code: 'host-error', message: '宿主没有加载工作区注册表' }
    }
    if (code === 'workspace-not-found' || code === 'workspace-missing' || code === 'ENOENT') {
      return { ok: false, status: 404, code: 'not-found', message: '工作区或文件不存在' }
    }
    if (code === 'outside-workspace') {
      return { ok: false, status: 403, code: 'invalid-argument', message: '路径不在工作区内' }
    }
    if (code === 'not-file' || code === 'EISDIR') {
      return { ok: false, status: 400, code: 'invalid-argument', message: '只能添加工作区里的普通文件' }
    }
    return { ok: false, status: 400, code: 'invalid-argument', message: '路径无效' }
  }

  if (resolved.size <= 0) {
    return { ok: false, status: 400, code: 'invalid-argument', message: '文件为空' }
  }
  if (resolved.size > maxBytes) {
    return { ok: false, status: 413, code: 'invalid-argument', message: `文件超过 ${maxBytes} 字节上限` }
  }
  const uploads = serviceOf(ctx, 'fileUploads')
  if (uploads === null || typeof uploads.uploadStream !== 'function') {
    return { ok: false, status: 503, code: 'host-error', message: '宿主没有加载文件上传服务' }
  }

  let buffer
  try {
    buffer = await readFile(resolved.target)
  } catch {
    return { ok: false, status: 404, code: 'not-found', message: '文件不存在' }
  }
  if (buffer.length === 0) {
    return { ok: false, status: 400, code: 'invalid-argument', message: '文件为空' }
  }
  if (buffer.length > maxBytes) {
    return { ok: false, status: 413, code: 'invalid-argument', message: `文件超过 ${maxBytes} 字节上限` }
  }

  const value = await uploads.uploadStream({
    sessionId,
    data: [buffer],
    name: resolved.name,
  })
  return {
    ok: true,
    value: {
      ok: true,
      receiptId: String(value.receiptId),
      ...(value.file === undefined ? {} : { file: value.file }),
    },
  }
}

/**
 * Read one durable image reference back as base64 for history rendering.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - owning session.
 * @param {unknown} body - decrypted image reference.
 * @returns {Promise<{ ok: true, attachment: object, data: string } | { ok: false, message: string }>} bytes or a refusal.
 */
async function readAttachment(controller, sessionId, body) {
  const attachment = body !== null && typeof body === 'object' ? body.attachment : undefined
  if (attachment === null || typeof attachment !== 'object' || Array.isArray(attachment)) {
    return { ok: false, message: '需要 attachment' }
  }
  const { attachmentId, mediaType, bytes, width, height } = attachment
  if (typeof attachmentId !== 'string' || attachmentId === '' || attachmentId.length > 128) {
    return { ok: false, message: 'attachmentId 无效' }
  }
  if (!IMAGE_MEDIA_TYPES.has(mediaType)) return { ok: false, message: 'mediaType 无效' }
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return { ok: false, message: 'bytes 无效' }
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    return { ok: false, message: 'width/height 无效' }
  }
  if (typeof controller.attachment !== 'function') {
    const error = new Error('宿主没有加载附件服务')
    error.code = 'attachment-unavailable'
    throw error
  }
  const reference = {
    attachmentId,
    mediaType,
    bytes,
    width,
    height,
    ...(typeof attachment.name === 'string' ? { name: attachment.name.slice(0, 255) } : {}),
    ...(attachment.originalDimensions !== null && typeof attachment.originalDimensions === 'object'
      ? { originalDimensions: { width: attachment.originalDimensions.width, height: attachment.originalDimensions.height } }
      : {}),
  }
  const value = await controller.attachment({ sessionId, attachment: reference })
  return {
    ok: true,
    attachment: value?.attachment ?? reference,
    data: typeof value?.data === 'string' ? value.data : '',
  }
}

/**
 * Rename one session. The Host normalizes the title and returns the accepted
 * value plus the event sequence that carries the change.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @param {string} title - proposed title.
 * @returns {Promise<{ ok: true, title: string, seq: number }>} contract receipt.
 */
async function renameSession(controller, sessionId, title) {
  const value = await controller.rename({ sessionId, title })
  return {
    ok: true,
    title: typeof value?.title === 'string' ? value.title : title,
    seq: Number.isSafeInteger(value?.seq) ? value.seq : 0,
  }
}

/**
 * Search visible session content through the Host. Titles and workspace names
 * are local metadata and stay on the phone; only message hits travel.
 * @param {any} controller - Host session controller.
 * @param {string} query - sanitized query.
 * @param {AbortSignal} signal - read bound.
 * @returns {Promise<{ ok: true, items: { sessionId: string, snippet: string }[], hasMore: boolean }>} contract page.
 */
async function searchSessions(controller, query, signal = readSignal()) {
  const value = await controller.search({ query }, signal)
  const items = (Array.isArray(value?.items) ? value.items : [])
    .filter((item) => item !== null && typeof item === 'object' && typeof item.sessionId === 'string' && item.sessionId !== '')
    .map((item) => ({
      sessionId: item.sessionId,
      snippet: typeof item.snippet === 'string' ? item.snippet : '',
    }))
  return { ok: true, items, hasMore: value?.hasMore === true }
}

/**
 * Read the per-session model catalog. Old hosts answer through apiProxy; 0.2.3
 * hosts serve the catalog through typertGateway (see models.js).
 * @param {object} ctx - plugin context.
 * @param {string} sessionId - target session.
 * @returns {Promise<object>} contract model fields.
 */
async function sessionModels(ctx, sessionId) {
  return readModels(ctx, sessionId)
}

/**
 * Select the model for one session only; the Host persists the default in the
 * background. Unknown shapes are rejected before touching the Host.
 * @param {any} controller - Host session controller.
 * @param {string} sessionId - target session.
 * @param {object} body - decrypted request body.
 * @returns {Promise<{ ok: true, selected: object } | { ok: false, message: string }>} receipt or validation failure.
 */
async function selectModel(controller, sessionId, body) {
  const provider = typeof body?.provider === 'string' ? body.provider.trim() : ''
  const model = typeof body?.model === 'string' ? body.model.trim() : ''
  if (provider === '' || model === '' || provider.length > 256 || model.length > 512) {
    return { ok: false, message: '需要 { provider, model }' }
  }
  const reasoningEffort = typeof body?.reasoningEffort === 'string' ? body.reasoningEffort.trim() : ''
  const request = {
    sessionId,
    provider,
    model,
    ...(reasoningEffort === '' ? {} : { reasoningEffort }),
  }
  const value = await controller.selectModel(request)
  const selected = value?.selected
  return {
    ok: true,
    selected: selected !== null && typeof selected === 'object' ? selected : request,
  }
}

/**
 * Seal one SSE frame.
 * @param {Buffer} downKey - response key.
 * @param {{ path: string, ts: number, nonce: string }} binding - AAD binding of the opening request.
 * @param {number} frameSeq - 1-based frame counter.
 * @param {object} event - logical frame.
 * @returns {{ id: string, data: string }} SSE fields.
 */
function sealFrame(downKey, binding, frameSeq, event) {
  const sealed = e2ee.sealWithNonce(
    downKey,
    randomBytes(12),
    Buffer.from(JSON.stringify(event), 'utf8'),
    e2ee.sseAad(binding.path, binding.ts, binding.nonce, frameSeq),
  )
  const body = Buffer.from(sealed)
  const wire = {
    v: 2,
    n: body.subarray(0, e2ee.NONCE_BYTES).toString('base64url'),
    c: body.subarray(e2ee.NONCE_BYTES).toString('base64'),
  }
  return {
    id: typeof event.seq === 'number' ? String(event.seq) : '',
    data: JSON.stringify(wire),
  }
}

/**
 * Serve one live session stream.
 * @param {any} controller - Host session controller.
 * @param {import('node:http').IncomingMessage} req - opening request.
 * @param {import('node:http').ServerResponse} res - response to own.
 * @param {{ keys: object, request: { ts: number, nonce: string } }} auth - authenticated request.
 * @param {string} sessionId - target session.
 * @param {string} path - signed request path.
 * @returns {Promise<void>} resolves when the stream closes.
 */
export async function streamSession(controller, req, res, auth, sessionId, path) {
  let resumeFrom
  try {
    const streamUrl = new URL(req.url ?? '/', 'http://gateway.invalid')
    resumeFrom = intParam(streamUrl, 'after')
    if (resumeFrom === undefined) {
      const lastEventId = req.headers?.['last-event-id']
      if (typeof lastEventId === 'string' && /^\d+$/.test(lastEventId)) resumeFrom = Number(lastEventId)
    }
  } catch {
    sendError(res, 400, 'invalid-argument', 'invalid after cursor')
    return
  }

  const abort = new AbortController()
  req.on('close', () => abort.abort())
  const deviceId = auth.device?.deviceId
  if (typeof deviceId === 'string' && deviceId !== '') {
    const streams = deviceStreams.get(deviceId) ?? new Set()
    streams.add(abort)
    deviceStreams.set(deviceId, streams)
  }
  const binding = { path, ts: auth.request.ts, nonce: auth.request.nonce }
  const downKey = auth.keys.down
  let frameSeq = 0
  let lastSeq = 0

  const write = (event) => {
    frameSeq += 1
    const { id, data } = sealFrame(downKey, binding, frameSeq, event)
    res.write(`${id === '' ? '' : `id: ${id}\n`}event: message\ndata: ${data}\n\n`)
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  let state
  try {
    state = await controller.state({ sessionId }, abort.signal)
    lastSeq = state.cursor
  } catch {
    state = undefined
  }

  // Snapshot and subscribe in the same tick, so an interaction that starts
  // afterwards is always queued behind the baseline instead of arriving before it.
  const pendingNow = pendingInteractions(sessionId)
  const pendingApprovals = pendingApprovalCount()
  const staleCursor = resumeFrom !== undefined && resumeFrom !== lastSeq
  const queued = []
  let live = false
  const unsubscribe = subscribe(sessionId, (frame) => {
    if (live) write({ ...frame, seq: lastSeq })
    else queued.push(frame)
  })

  write({
    type: 'baseline',
    seq: lastSeq,
    time: Date.now(),
    data: {
      lastSeq,
      // Advisory only: the gateway has no event log, so a resuming client
      // reconciles the gap through /messages?after=. Replay is best-effort.
      ...(resumeFrom === undefined ? {} : { resumeFrom }),
      ...(resumeFrom === undefined ? {} : { cursorState: staleCursor ? 'stale' : 'ok' }),
      running: state?.running === true,
      status: state?.running === true ? 'running' : 'idle',
      pendingInteractions: pendingNow,
      pendingApprovals,
    },
  })
  if (staleCursor) {
    write({
      type: 'stale-cursor',
      seq: lastSeq,
      time: Date.now(),
      data: { code: 'STALE_CURSOR', resumeFrom, lastSeq },
    })
  }

  live = true
  for (const frame of queued.splice(0)) write({ ...frame, seq: lastSeq })

  const heartbeat = setInterval(() => {
    if (abort.signal.aborted) return
    write({ type: 'session/heartbeat', time: Date.now(), data: {} })
  }, HEARTBEAT_MS)

  try {
    const frames = controller.follow({
      address: { kind: 'session', sessionId },
      activate: true,
      assistantStream: true,
    }, abort.signal)
    for await (const frame of frames) {
      if (abort.signal.aborted) break
      if (frame.type === 'snapshot') {
        lastSeq = Math.max(lastSeq, frame.cursor)
        continue
      }
      if (frame.type === 'assistant-stream') {
        const delta = foldChunk(frame.frame)
        if (delta === null) continue
        write({
          type: 'assistant/chunk',
          seq: lastSeq,
          time: frame.frame.type === 'chunk' ? frame.frame.time : Date.now(),
          data: {
            ...delta,
            ...(typeof frame.frame.turn === 'number' ? { turn: frame.frame.turn } : {}),
            ...(typeof frame.frame.step === 'number' ? { step: frame.frame.step } : {}),
          },
        })
        continue
      }
      const event = foldLiveEntry(frame)
      if (event === null) continue
      lastSeq = Math.max(lastSeq, event.seq)
      write(event)
    }
  } catch (error) {
    if (!abort.signal.aborted) {
      write({
        type: 'error',
        time: Date.now(),
        data: classifyStreamFailure(error),
      })
      // End the physical stream after any follow failure. A retryable error
      // lets the client reconnect with jitter; a continuity error stays
      // terminal and the client must not retry automatically.
      abort.abort()
    }
  } finally {
    clearInterval(heartbeat)
    unsubscribe()
    if (typeof deviceId === 'string' && deviceId !== '') {
      const streams = deviceStreams.get(deviceId)
      if (streams) {
        streams.delete(abort)
        if (streams.size === 0) deviceStreams.delete(deviceId)
      }
    }
    res.end()
  }
}

/**
 * Multiplex several sessions over one physical SSE connection.
 *
 * `lastSeq`/`seq` are connection-wide counters; each live frame additionally
 * carries `sessionId` and `sessionSeq` so clients can fold and reconcile each
 * session independently. Baselines list every subscribed session plus the
 * cross-session approval total. Pending approval/question frames keep their
 * stable `rpcId` and are forwarded for the session that owns them.
 * @param {any} controller - Host session controller.
 * @param {import('node:http').IncomingMessage} req - opening request.
 * @param {import('node:http').ServerResponse} res - response to own.
 * @param {{ keys: object, request: { ts: number, nonce: string }, device?: object }} auth - authenticated request.
 * @param {string[]} sessionIds - sessions to multiplex (1..16).
 * @param {string} path - signed request path.
 * @returns {Promise<void>} resolves when the stream closes.
 */
export async function streamMultiplex(controller, req, res, auth, sessionIds, path) {
  if (!Array.isArray(sessionIds) || sessionIds.length === 0 || sessionIds.length > 16) {
    sendError(res, 400, 'invalid-argument', 'sessionIds 需要 1–16 个会话')
    return
  }
  if (new Set(sessionIds).size !== sessionIds.length || sessionIds.some((id) => typeof id !== 'string' || id === '')) {
    sendError(res, 400, 'invalid-argument', 'sessionIds 含无效或重复会话')
    return
  }
  let resumeFrom
  try {
    const streamUrl = new URL(req.url ?? '/', 'http://gateway.invalid')
    resumeFrom = intParam(streamUrl, 'after')
    if (resumeFrom === undefined) {
      const lastEventId = req.headers?.['last-event-id']
      if (typeof lastEventId === 'string' && /^\d+$/.test(lastEventId)) resumeFrom = Number(lastEventId)
    }
  } catch {
    sendError(res, 400, 'invalid-argument', 'invalid after cursor')
    return
  }

  const abort = new AbortController()
  req.on('close', () => abort.abort())
  const deviceId = auth.device?.deviceId
  if (typeof deviceId === 'string' && deviceId !== '') {
    const streams = deviceStreams.get(deviceId) ?? new Set()
    streams.add(abort)
    deviceStreams.set(deviceId, streams)
  }
  const binding = { path, ts: auth.request.ts, nonce: auth.request.nonce }
  const downKey = auth.keys.down
  let frameSeq = 0
  let connectionSeq = 0
  const cursors = new Map()

  const write = (event, advance = false) => {
    frameSeq += 1
    if (advance) connectionSeq += 1
    const payload = { ...event, seq: connectionSeq }
    const { id, data } = sealFrame(downKey, binding, frameSeq, payload)
    res.write(`${id === '' ? '' : `id: ${id}\n`}event: message\ndata: ${data}\n\n`)
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  const sessions = []
  for (const sessionId of sessionIds) {
    let state
    try {
      state = await controller.state({ sessionId }, abort.signal)
    } catch {
      state = undefined
    }
    const cursor = typeof state?.cursor === 'number' && Number.isFinite(state.cursor) ? state.cursor : 0
    cursors.set(sessionId, cursor)
    sessions.push({
      sessionId,
      lastSeq: cursor,
      running: state?.running === true,
      pendingInteractions: pendingInteractions(sessionId),
    })
  }
  const staleCursor = resumeFrom !== undefined && resumeFrom !== connectionSeq
  const pendingApprovals = pendingApprovalCount()
  const queued = []
  let live = false
  const emit = (sessionId, frame, advance = false) => {
    if (live) write({ ...frame, sessionId, sessionSeq: frame.seq ?? cursors.get(sessionId) ?? 0 }, advance)
    else queued.push({ sessionId, frame, advance })
  }

  const unsubscribers = sessionIds.map((sessionId) => subscribe(sessionId, (frame) => emit(sessionId, frame, false)))

  write({
    type: 'baseline',
    seq: connectionSeq,
    time: Date.now(),
    data: {
      lastSeq: connectionSeq,
      sessions,
      pendingInteractions: sessions.flatMap((row) => row.pendingInteractions.map((item) => ({ ...item, sessionId: item.sessionId ?? row.sessionId }))),
      pendingApprovals,
      ...(resumeFrom === undefined ? {} : { resumeFrom }),
      ...(resumeFrom === undefined ? {} : { cursorState: staleCursor ? 'stale' : 'ok' }),
    },
  })
  if (staleCursor) {
    write({
      type: 'stale-cursor',
      seq: connectionSeq,
      time: Date.now(),
      data: { code: 'STALE_CURSOR', resumeFrom, lastSeq: connectionSeq },
    })
  }
  live = true
  for (const item of queued.splice(0)) {
    write({ ...item.frame, sessionId: item.sessionId, sessionSeq: item.frame.seq ?? cursors.get(item.sessionId) ?? 0 }, item.advance)
  }

  const heartbeat = setInterval(() => {
    if (abort.signal.aborted) return
    write({ type: 'session/heartbeat', time: Date.now(), data: {} })
  }, HEARTBEAT_MS)

  const follows = sessionIds.map((sessionId) => (async () => {
    try {
      const frames = controller.follow({
        address: { kind: 'session', sessionId },
        activate: true,
        assistantStream: true,
      }, abort.signal)
      for await (const frame of frames) {
        if (abort.signal.aborted) break
        if (frame.type === 'snapshot') {
          cursors.set(sessionId, Math.max(cursors.get(sessionId) ?? 0, frame.cursor))
          continue
        }
        if (frame.type === 'assistant-stream') {
          const delta = foldChunk(frame.frame)
          if (delta === null) continue
          emit(sessionId, {
            type: 'assistant/chunk',
            seq: cursors.get(sessionId) ?? 0,
            time: frame.frame.type === 'chunk' ? frame.frame.time : Date.now(),
            data: {
              ...delta,
              ...(typeof frame.frame.turn === 'number' ? { turn: frame.frame.turn } : {}),
              ...(typeof frame.frame.step === 'number' ? { step: frame.frame.step } : {}),
            },
          }, false)
          continue
        }
        const event = foldLiveEntry(frame)
        if (event === null) continue
        const nextCursor = Math.max(cursors.get(sessionId) ?? 0, event.seq ?? 0)
        cursors.set(sessionId, nextCursor)
        emit(sessionId, { ...event, seq: nextCursor }, true)
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        write({
          type: 'error',
          sessionId,
          seq: connectionSeq,
          time: Date.now(),
          data: classifyStreamFailure(error),
        })
        // One dead follow ends the shared connection: retryable failures let
        // the client rebaseline every session; continuity failures are final.
        abort.abort()
      }
    }
  })())

  try {
    await Promise.allSettled(follows)
  } finally {
    clearInterval(heartbeat)
    for (const unsubscribe of unsubscribers) unsubscribe()
    if (typeof deviceId === 'string' && deviceId !== '') {
      const streams = deviceStreams.get(deviceId)
      if (streams) {
        streams.delete(abort)
        if (streams.size === 0) deviceStreams.delete(deviceId)
      }
    }
    res.end()
  }
}

/**
 * Parse a positive integer query parameter.
 * @param {URL} url - request URL.
 * @param {string} name - parameter name.
 * @param {number} [max] - upper bound.
 * @returns {number|undefined} parsed value.
 */
function intParam(url, name, max) {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return undefined
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0 || (max !== undefined && value > max)) {
    throw new Error(`invalid ${name}`)
  }
  return value
}

/**
 * Create one ordinary session. Placement is either a workspace id or a cwd;
 * both are optional and fall back to the Host default.
 * @param {any} controller - Host session controller.
 * @param {object} body - decrypted request body.
 * @returns {Promise<object>} contract create response.
 */
async function createSession(controller, body) {
  const request = {}
  if (typeof body?.workspaceId === 'string' && body.workspaceId !== '') request.workspaceId = body.workspaceId
  if (typeof body?.cwd === 'string' && body.cwd !== '') request.cwd = body.cwd
  if (typeof body?.agentPreset === 'string' && body.agentPreset !== '') request.agentPreset = body.agentPreset
  const created = await controller.create(request)
  return {
    ok: true,
    sessionId: created.sessionId,
    ...(created.agentPreset === undefined ? {} : { agentPreset: created.agentPreset }),
  }
}

/**
 * Register the session routes on the Host web server.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ basePath: string }} config - route configuration.
 * @returns {void}
 */
export function registerSessionRoutes(ctx, config, options = {}) {
  const transferService = options.transferService ?? null
  const base = config.basePath
  const activationGate = options.activationGate ?? sharedActivationGate()
  const attachmentBytes = Number.isSafeInteger(config.limits?.attachmentBytes) && config.limits.attachmentBytes > 0
    ? config.limits.attachmentBytes
    : 26_214_400

  const sendWriteFailure = (res, write) => {
    sendError(res, write.status, write.code, write.message ?? '激活窗口写失败', {
      ...(write.retryable === undefined ? {} : { retryable: write.retryable }),
      ...(write.reuseRequestId === true ? { details: { reuseRequestId: true } } : {}),
    })
  }
  const failedWrite = (result) => {
    const error = new Error(result.message)
    error.failure = {
      ok: false,
      status: result.status,
      code: result.code,
      message: result.message,
      ...(result.retryable === undefined ? {} : { retryable: result.retryable }),
    }
    return error
  }

  const route = async (req, res) => {
    const controller = controllerOf(ctx)
    if (controller === null) {
      sendError(res, 503, 'host-error', '宿主没有加载会话服务', { retryable: false })
      return
    }
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const suffix = url.pathname.slice(`${base}/sessions`.length)

    // A sealed body must be verified over its exact wire bytes, so reads and
    // writes take different paths through authentication.
    let raw
    if (req.method === 'POST') {
      const carryingAttachment = /\/(prompt|upload)$/.test(suffix)
      try {
        raw = await readRawBody(req, carryingAttachment ? MAX_ATTACHMENT_BODY : MAX_INPUT_BODY)
      } catch {
        sendError(res, 413, 'invalid-argument', '请求体过大')
        return
      }
    }
    const auth = authenticate(req, raw)
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return
    }

    if (suffix === '' || suffix === '/') {
      if (req.method === 'POST') {
        // Creating a session starts a new agent, so it stays an admin ability.
        if (!scopeAllows(auth.device, 'admin')) {
          sendError(res, 403, 'scope-denied', '需要管理员设备才能新建会话')
          return
        }
        try {
          const write = await replayableWrite(activationGate, {
            kind: 'admin',
            requestId: requestIdFromRequest(req, auth.body),
            run: () => createSession(controller, auth.body),
          })
          if (!write.ok) {
            sendWriteFailure(res, write)
            return
          }
          reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
        } catch (error) {
          const failure = hostFailure(error)
          sendError(res, failure.status, failure.code, failure.message, {
            ...(failure.retryable === undefined ? {} : { retryable: failure.retryable }),
            ...(failure.details === undefined ? {} : { details: failure.details }),
          })
        }
        return
      }
      if (req.method !== 'GET') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET, POST' } })
        return
      }
      const registry = registryOf(ctx)
      const items = await listSessions(controller, undefined, {
        pinned: new Set(registry?.pinnedSessionIds ?? []),
        archived: new Set(registry?.archivedSessionIds ?? []),
        archivedOnly: url.searchParams.get('archived') === 'true',
      })
      reply(req, res, auth, { ok: true, items, hasMore: false }, sendJson)
      return
    }

    if (suffix === '/search') {
      if (req.method !== 'GET') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
        return
      }
      const query = sanitizeSearchQuery(url.searchParams.get('q') ?? url.searchParams.get('query') ?? '')
      if (query === '') {
        sendError(res, 400, 'invalid-argument', '缺少 q')
        return
      }
      try {
        reply(req, res, auth, await searchSessions(controller, query), sendJson)
      } catch (error) {
        const failure = hostFailure(error)
        sendError(res, failure.status, failure.code, failure.message, {
          ...(failure.retryable === undefined ? {} : { retryable: failure.retryable }),
          ...(failure.details === undefined ? {} : { details: failure.details }),
        })
      }
      return
    }

    const pluginContentMatch = /^\/([A-Za-z0-9_-]+)\/plugin-content(?:\/jobs\/([A-Za-z0-9_-]+)\/(output|stop)|\/files)?$/.exec(suffix)
    if (pluginContentMatch) {
      if (!scopeAllows(auth.device, 'operator')) {
        sendError(res, 403, 'scope-denied', '这台设备只能查看，不能读取插件内容')
        return
      }
      const targetSession = pluginContentMatch[1]
      const targetJob = pluginContentMatch[2]
      const pluginAction = pluginContentMatch[3]
      const isFiles = suffix.endsWith('/files')
      if (targetJob !== undefined) {
        if (pluginAction === 'stop') {
          if (req.method !== 'POST') {
            sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
            return
          }
        } else if (req.method !== 'GET') {
          sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
          return
        }
      } else if (isFiles) {
        if (req.method !== 'GET') {
          sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
          return
        }
      } else if (req.method !== 'GET') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
        return
      }
      try {
        if (targetJob !== undefined && pluginAction === 'stop') {
          const write = await replayableWrite(activationGate, {
            kind: 'management',
            requestId: requestIdFromRequest(req, auth.body),
            run: () => stopJob(ctx, targetSession, targetJob),
          })
          if (!write.ok) {
            sendWriteFailure(res, write)
            return
          }
          reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
        } else if (targetJob !== undefined) {
          const rawFrom = url.searchParams.get('from') ?? '0'
          const from = /^\d+$/.test(rawFrom) ? Number(rawFrom) : Number.NaN
          reply(req, res, auth, readJobOutput(ctx, targetSession, targetJob, from), sendJson)
        } else if (isFiles) {
          const path = url.searchParams.get('path') ?? ''
          reply(req, res, auth, await readDeliverable(ctx, targetSession, path), sendJson)
        } else {
          reply(req, res, auth, await readPluginContent(ctx, targetSession, {
            pluginRecords: config.pluginContent?.pluginRecords === true,
          }), sendJson)
        }
      } catch (error) {
        sendError(
          res,
          Number.isInteger(error?.status) ? error.status : 503,
          typeof error?.code === 'string' ? error.code : 'host-error',
          error instanceof Error ? error.message : '读取插件内容失败',
          error?.retryable === true ? { retryable: true } : {},
        )
      }
      return
    }

    const match = /^\/([A-Za-z0-9_-]+)(\/messages|\/stream|\/prompt|\/cancel|\/stop|\/rename|\/pin|\/archive|\/models|\/model|\/upload|\/attach-workspace|\/attachment|\/stats|\/terminals(?:\/([A-Za-z0-9_-]+)(\/input|\/output)?)?)?$/.exec(suffix)
    if (!match) {
      sendError(res, 404, 'not-found', '会话不存在')
      return
    }
    const sessionId = match[1]
    const action = match[2]

    if (action?.startsWith('/terminals') === true) {
      if (!scopeAllows(auth.device, 'admin')) {
        sendError(res, 403, 'scope-denied', '需要管理员设备才能使用终端')
        return
      }
      try {
        await handleTerminalRequest(
          ctx,
          controller,
          auth,
          sessionId,
          match[3] ?? '',
          match[4] === undefined ? null : match[4].slice(1),
          req,
          res,
          reply,
          sendJson,
          url,
          { activationGate },
        )
      } catch (error) {
        sendError(
          res,
          Number.isInteger(error?.status) ? error.status : 503,
          typeof error?.code === 'string' ? error.code : 'terminal-error',
          error instanceof Error ? error.message : '终端请求失败',
          Number.isInteger(error?.status) ? {} : { retryable: true },
        )
      }
      return
    }

    if (action === '/stats') {
      if (req.method !== 'GET') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
        return
      }
      try {
        reply(req, res, auth, await readSessionStats(ctx, sessionId), sendJson)
      } catch (error) {
        const failure = hostFailure(error)
        sendError(res, failure.status, failure.code, failure.message, {
          ...(failure.retryable === undefined ? {} : { retryable: failure.retryable }),
          ...(failure.details === undefined ? {} : { details: failure.details }),
        })
      }
      return
    }

    if (action === '/models') {
      if (req.method !== 'GET') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
        return
      }
      try {
        reply(req, res, auth, { ok: true, ...(await sessionModels(ctx, sessionId)) }, sendJson)
      } catch (error) {
        const failure = hostFailure(error)
        sendError(res, failure.status, failure.code, failure.message, {
          ...(failure.retryable === undefined ? {} : { retryable: failure.retryable }),
          ...(failure.details === undefined ? {} : { details: failure.details }),
        })
      }
      return
    }

    if (action === '/attachment') {
      if (req.method !== 'POST') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
        return
      }
      try {
        const value = await readAttachment(controller, sessionId, auth.body)
        if (!value.ok) {
          sendError(res, 400, 'invalid-argument', value.message)
          return
        }
        reply(req, res, auth, value, sendJson)
      } catch (error) {
        const failure = hostFailure(error)
        sendError(res, failure.status, failure.code, failure.message, {
          ...(failure.retryable === undefined ? {} : { retryable: failure.retryable }),
          ...(failure.details === undefined ? {} : { details: failure.details }),
        })
      }
      return
    }

    if (action === '/pin' || action === '/archive') {
      if (req.method !== 'POST') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
        return
      }
      if (!scopeAllows(auth.device, 'operator')) {
        sendError(res, 403, 'scope-denied', '这台设备只能查看，不能操作会话')
        return
      }
      const registry = registryOf(ctx)
      if (registry === null) {
        sendError(res, 503, 'host-error', '宿主没有加载工作区服务', { retryable: false })
        return
      }
      const wanted = action === '/pin' ? auth.body?.pinned : auth.body?.archived
      if (typeof wanted !== 'boolean') {
        sendError(res, 400, 'invalid-argument', action === '/pin' ? '缺少 pinned' : '缺少 archived')
        return
      }
      try {
        const write = await replayableWrite(activationGate, {
          kind: 'management',
          requestId: requestIdFromRequest(req, auth.body),
          run: async () => {
            if (action === '/pin') {
              if (wanted) await registry.pinSession(sessionId)
              else await registry.unpinSession(sessionId)
            } else if (wanted) {
              await registry.archiveSession(sessionId)
              expireInteractions(sessionId)
            } else {
              await registry.unarchiveSession(sessionId)
            }
            return {
              ok: true,
              sessionId,
              ...(action === '/pin' ? { pinned: wanted } : { archived: wanted }),
            }
          },
        })
        if (!write.ok) {
          sendWriteFailure(res, write)
          return
        }
        reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
      } catch (error) {
        const failure = lifecycleFailure(error)
        sendError(res, failure.status, failure.code, failure.message, {
          ...(failure.retryable === undefined ? {} : { retryable: failure.retryable }),
        })
      }
      return
    }

    if (action === '/prompt' || action === '/cancel' || action === '/stop'
      || action === '/rename' || action === '/model' || action === '/upload'
      || action === '/attach-workspace') {
      if (req.method !== 'POST') {
        sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'POST' } })
        return
      }
      if (!scopeAllows(auth.device, 'operator')) {
        sendError(res, 403, 'scope-denied', '这台设备只能查看，不能操作会话')
        return
      }
      try {
        if (action === '/cancel' || action === '/stop') {
          const write = await replayableWrite(activationGate, {
            kind: 'management',
            requestId: requestIdFromRequest(req, auth.body),
            run: async () => {
              const receipt = await cancelSession(controller, sessionId)
              return action === '/stop' ? { ...receipt, accepted: true } : receipt
            },
          })
          if (!write.ok) {
            sendWriteFailure(res, write)
            return
          }
          reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
          return
        }
        if (action === '/rename') {
          const title = typeof auth.body?.title === 'string' ? auth.body.title.trim() : ''
          if (title === '') {
            sendError(res, 400, 'invalid-argument', '需要非空的 title')
            return
          }
          const write = await replayableWrite(activationGate, {
            kind: 'management',
            requestId: requestIdFromRequest(req, auth.body),
            run: () => renameSession(controller, sessionId, title),
          })
          if (!write.ok) {
            sendWriteFailure(res, write)
            return
          }
          reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
          return
        }
        if (action === '/model') {
          const write = await replayableWrite(activationGate, {
            kind: 'management',
            requestId: requestIdFromRequest(req, auth.body),
            run: async () => {
              const selected = await selectModel(controller, sessionId, auth.body)
              if (!selected.ok) {
                throw failedWrite({ status: 400, code: 'invalid-argument', message: selected.message })
              }
              return selected
            },
          })
          if (!write.ok) {
            sendWriteFailure(res, write)
            return
          }
          reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
          return
        }
        if (action === '/upload' || action === '/attach-workspace') {
          const outcome = await replayableWrite(activationGate, {
            kind: 'chunk',
            requestId: requestIdFromRequest(req, auth.body),
            run: async () => {
              const result = action === '/upload'
                ? await uploadFile(ctx, sessionId, auth.body, attachmentBytes, transferService)
                : await attachWorkspaceFile(ctx, sessionId, auth.body, attachmentBytes)
              if (!result.ok) throw failedWrite(result)
              return result.value
            },
          })
          if (!outcome.ok) {
            sendWriteFailure(res, outcome)
            return
          }
          reply(req, res, auth, { ...outcome.value, ...(outcome.replayed ? { replayed: true } : {}) }, sendJson)
          return
        }
        const parsed = parsePrompt(auth.body, { maxAttachmentBytes: attachmentBytes })
        if (!parsed.ok) {
          sendError(res, 400, 'invalid-argument', parsed.message)
          return
        }
        const requestId = requestIdFromRequest(req, auth.body) ?? parsed.request.clientMessageId
        const singleText = parsed.request.content.length === 1 && parsed.request.content[0].type === 'text'
          ? parsed.request.content[0].text.trim()
          : null
        const write = await replayableWrite(activationGate, {
          kind: 'management',
          requestId,
          run: async () => {
            if (singleText !== null && singleText.startsWith('/')) {
              const command = await executeSlashCommand(ctx, sessionId, singleText)
              if (command.handled) {
                return {
                  ok: true,
                  mode: 'sent',
                  handledAs: 'command',
                  ...(command.value === undefined ? {} : { result: command.value }),
                }
              }
            }
            return promptSession(controller, sessionId, parsed.request)
          },
        })
        if (!write.ok) {
          sendWriteFailure(res, write)
          return
        }
        reply(req, res, auth, { ...write.value, ...(write.replayed ? { replayed: true } : {}) }, sendJson)
      } catch (error) {
        const failure = hostFailure(error)
        sendError(res, failure.status, failure.code, failure.message, {
          ...(failure.retryable === undefined ? {} : { retryable: failure.retryable }),
          ...(failure.details === undefined ? {} : { details: failure.details }),
        })
      }
      return
    }

    if (req.method !== 'GET') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
      return
    }

    if (action === undefined) {
      const items = await listSessions(controller)
      const summary = items.find((item) => item.sessionId === sessionId)
      if (summary === undefined) {
        sendError(res, 404, 'not-found', '会话不存在')
        return
      }
      let lastSeq = 0
      try {
        const state = await controller.state({ sessionId }, readSignal())
        lastSeq = state.cursor
      } catch {
        // A missing live state leaves the summary usable with an unknown cursor.
      }
      reply(req, res, auth, { ok: true, ...summary, lastSeq }, sendJson)
      return
    }

    if (action === '/messages') {
      let limit
      let beforeSeq
      let afterSeq
      try {
        limit = intParam(url, 'limit', 100) ?? 50
        beforeSeq = intParam(url, 'before')
        afterSeq = intParam(url, 'after')
      } catch (error) {
        sendError(res, 400, 'invalid-argument', error instanceof Error ? error.message : 'invalid query')
        return
      }
      const page = await readMessages(controller, sessionId, { beforeSeq, afterSeq, limit })
      reply(req, res, auth, page, sendJson)
      return
    }

    await streamSession(controller, req, res, auth, sessionId, url.pathname)
  }

  const sessions = async (req, res) => {
    try {
      await route(req, res)
    } catch (error) {
      if (res.headersSent !== true) {
        sendError(res, 503, 'host-error', error instanceof Error ? error.message : '会话请求失败', { retryable: true })
      } else {
        res.end()
      }
    }
  }

  const muxRoute = async (req, res) => {
    if (req.method !== 'GET') {
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET' } })
      return
    }
    const controller = controllerOf(ctx)
    if (controller === null) {
      sendError(res, 503, 'host-error', '宿主没有加载会话服务', { retryable: false })
      return
    }
    const auth = authenticate(req)
    if (!auth.ok) {
      sendError(res, auth.status, auth.code, auth.message)
      return
    }
    if (!scopeAllows(auth.device, 'viewer')) {
      sendError(res, 403, 'scope-denied', '这台设备只能查看')
      return
    }
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const raw = url.searchParams.get('sessionIds') ?? ''
    const sessionIds = raw.split(',').map((id) => id.trim()).filter((id) => id !== '')
    if (sessionIds.length === 0) {
      sendError(res, 400, 'invalid-argument', '需要 sessionIds 参数')
      return
    }
    try {
      await streamMultiplex(controller, req, res, auth, sessionIds, url.pathname)
    } catch (error) {
      if (res.headersSent !== true) {
        sendError(res, 503, 'host-error', error instanceof Error ? error.message : '会话流失败', { retryable: true })
      } else {
        res.end()
      }
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${base}/stream`,
    auth: 'anonymous',
    handler: muxRoute,
  }))

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: `${base}/sessions`,
    auth: 'anonymous',
    handler: sessions,
  }))
  installTerminalCleanup(ctx)
}
