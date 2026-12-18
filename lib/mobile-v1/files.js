/**
 * Chunked file transfer routes (supplement §2.2, M3-01/M3-02).
 *
 * All requests authenticate with the unified v1 device credential and E2EE
 * envelope. Upload/chunk/complete require admin scope; chunk downloads and
 * file info require viewer scope. Temporary chunks live in memory and are
 * dropped on cancel; completed files are stored 0600 under the gateway state
 * directory with a JSON metadata sidecar.
 * @module dsh-mobile-v1/files
 */
import { join } from 'node:path'

import request from './vendor/e2ee-request.cjs'
import { authenticate, reply } from './auth.js'
import { dshHome } from './config.js'
import { sendError, sendJson } from './http.js'
import { scopeAllows } from './store.js'
import { createFileTransferService } from './workspace-transfer.js'

const { readRawBody } = request
const MAX_CHUNK_BODY = 4 * 1024 * 1024

/** Decode canonical base64 into a Buffer. */
function decodeBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return null
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null
  return Buffer.from(value, 'base64')
}

/**
 * Create the shared transfer service used by `/files` and session uploads.
 * @returns {ReturnType<typeof createFileTransferService>} transfer service.
 */
export function createTransferService() {
  return createFileTransferService({
    rootDir: join(dshHome(), 'storages', 'dsh-mobile-v1', 'transfers'),
  })
}

/**
 * Register `/files` routes.
 * @param {import('@deepseek-ai/cordis').Context} ctx - guarded context.
 * @param {{ basePath: string }} config - normalized config.
 * @param {{ service?: ReturnType<typeof createFileTransferService> }} [options] - shared service.
 * @returns {void}
 */
export function registerFileRoutes(ctx, config, options = {}) {
  const base = config.basePath
  const service = options.service ?? createTransferService()

  const route = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    const suffix = url.pathname.slice(`${base}/files`.length)
    let raw
    if (req.method === 'POST' || req.method === 'PATCH') {
      try {
        raw = await readRawBody(req, MAX_CHUNK_BODY)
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

    if (suffix === '/chunks' && req.method === 'POST') {
      if (!scopeAllows(auth.device, 'admin')) {
        sendError(res, 403, 'scope-denied', '需要管理员设备才能上传文件')
        return
      }
      const body = auth.body ?? {}
      const data = decodeBase64(body.data)
      if (data === null) {
        sendError(res, 400, 'invalid-argument', 'data 必须是合法 base64')
        return
      }
      const result = service.putChunk({
        uploadId: typeof body.uploadId === 'string' ? body.uploadId : undefined,
        requestId: typeof body.requestId === 'string' ? body.requestId : undefined,
        totalBytes: body.totalBytes,
        sha256: body.sha256,
        chunkSize: body.chunkSize,
        index: body.index,
        name: typeof body.name === 'string' ? body.name : undefined,
        data,
      })
      if (result.ok === false) {
        sendError(res, result.status, result.code, result.message, result.retryable === true ? { retryable: true } : {})
        return
      }
      reply(req, res, auth, result, sendJson)
      return
    }

    if (suffix === '/complete' && req.method === 'POST') {
      if (!scopeAllows(auth.device, 'admin')) {
        sendError(res, 403, 'scope-denied', '需要管理员设备才能完成上传')
        return
      }
      const body = auth.body ?? {}
      const result = service.complete({
        uploadId: typeof body.uploadId === 'string' ? body.uploadId : typeof body.requestId === 'string' ? body.requestId : '',
        ...(typeof body.sha256 === 'string' ? { sha256: body.sha256 } : {}),
      })
      if (result.ok === false) {
        sendError(res, result.status, result.code, result.message)
        return
      }
      reply(req, res, auth, result, sendJson)
      return
    }

    const chunkMatch = /^\/chunks\/([^/]+)$/.exec(suffix)
    if (chunkMatch) {
      const fileId = decodeURIComponent(chunkMatch[1])
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (!scopeAllows(auth.device, 'viewer')) {
          sendError(res, 403, 'scope-denied', '这台设备不能下载文件')
          return
        }
        const rawIndex = url.searchParams.get('index')
        const index = rawIndex === null || rawIndex === '' ? 0 : Number(rawIndex)
        const result = service.getChunk({ fileId, index })
        if (result.ok === false) {
          sendError(res, result.status, result.code, result.message)
          return
        }
        reply(req, res, auth, result, sendJson)
        return
      }
      if (req.method === 'DELETE') {
        if (!scopeAllows(auth.device, 'admin')) {
          sendError(res, 403, 'scope-denied', '需要管理员设备才能取消传输')
          return
        }
        const result = service.cancel({
          ...(url.searchParams.get('uploadId') ? { uploadId: url.searchParams.get('uploadId') } : { fileId }),
        })
        if (result.ok === false) {
          sendError(res, result.status, result.code, result.message)
          return
        }
        reply(req, res, auth, result, sendJson)
        return
      }
      sendError(res, 405, 'invalid-argument', 'method not allowed', { headers: { Allow: 'GET, HEAD, DELETE' } })
      return
    }

    const fileMatch = /^\/(file_[0-9a-f]{24})$/.exec(suffix)
    if (fileMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!scopeAllows(auth.device, 'viewer')) {
        sendError(res, 403, 'scope-denied', '这台设备不能读取文件信息')
        return
      }
      const result = service.getInfo(fileMatch[1])
      if (result.ok === false) {
        sendError(res, result.status, result.code, result.message)
        return
      }
      reply(req, res, auth, result, sendJson)
      return
    }

    sendError(res, 404, 'not-found', '文件端点不存在')
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: `${base}/files`,
    auth: 'anonymous',
    handler: route,
  }))
}
