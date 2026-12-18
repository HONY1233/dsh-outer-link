/**
 * Workspace targetKey coordinates and chunked transfer service (supplement §2,
 * M3-01/M3-02).
 *
 * `targetKey` is an opaque, HMAC-signed coordinate minted by the Host; clients
 * never parse it. The provider keeps containment checks server-side and maps
 * tokens back to a workspace-relative path. The transfer service wires the
 * pure chunk state machine to bounded temporary uploads and completed files.
 * @module dsh-mobile-v1/workspace-transfer
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { chmodSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { createChunkedUpload, createTransferBudget, CHUNK_SIZE, MIN_CHUNK_SIZE } from './file-transfer.js'

const TARGET_KEY_PREFIX = 'tk1'

/** Maximum preview payload bytes (images/PDF included). */
export const MAX_PREVIEW_BYTES = 16 * 1024 * 1024
/** Largest single-file upload accepted by the chunked transfer service. */
export const MAX_TRANSFER_BYTES = 128 * 1024 * 1024
/** Idle in-memory upload sessions expire without a background timer. */
export const UPLOAD_SESSION_TTL_MS = 15 * 60 * 1000

function sign(secret, payload) {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

/**
 * Create an opaque targetKey provider.
 * @param {{ secret?: Buffer|string, workspaceOf?: (id: string) => Promise<{ id: string, path: string }|null> }} [options] - provider options.
 * @returns {{
 *   encode: (input: { workspaceId: string, path: string }) => string,
 *   decode: (token: string, workspaceId?: string) => { workspaceId: string, path: string },
 *   resolve: (token: string, workspaceId: string, root: string) => Promise<{ realPath: string, relativePath: string, displayPath: string }>,
 *   processPath: (token: string, workspaceId: string, root: string) => Promise<string>,
 *   fileUrl: (token: string, workspaceId: string, root: string) => Promise<string>,
 *   contains: (root: string, target: string) => Promise<boolean>,
 * }} provider.
 */
export function createTargetKeyProvider(options = {}) {
  const secret = options.secret ?? randomBytes(32)
  if (typeof secret !== 'string' && !Buffer.isBuffer(secret)) {
    throw new TypeError('dsh-mobile-v1: targetKey secret must be a string or Buffer')
  }
  function encode(input) {
    if (!input || typeof input.workspaceId !== 'string' || input.workspaceId === '' || typeof input.path !== 'string') {
      throw new Error('dsh-mobile-v1: targetKey requires workspaceId and path')
    }
    const normalized = input.path.split(sep).join('/').replace(/^\/+/, '')
    const payload = Buffer.from(JSON.stringify({ w: input.workspaceId, p: normalized }), 'utf8').toString('base64url')
    return `${TARGET_KEY_PREFIX}.${payload}.${sign(secret, payload)}`
  }
  function decode(token, workspaceId) {
    if (typeof token !== 'string') throw targetKeyError('targetKey 无效')
    const parts = token.split('.')
    if (parts.length !== 3 || parts[0] !== TARGET_KEY_PREFIX) throw targetKeyError('targetKey 无效')
    const [, payload, provided] = parts
    const expected = sign(secret, payload)
    const left = Buffer.from(provided)
    const right = Buffer.from(expected)
    if (left.length !== right.length || !timingSafeEqual(left, right)) throw targetKeyError('targetKey 无效')
    let parsed
    try {
      parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    } catch {
      throw targetKeyError('targetKey 无效')
    }
    if (!parsed || typeof parsed.w !== 'string' || typeof parsed.p !== 'string') throw targetKeyError('targetKey 无效')
    if (workspaceId !== undefined && parsed.w !== workspaceId) throw targetKeyError('targetKey 不属于这个工作区')
    return { workspaceId: parsed.w, path: parsed.p }
  }
  async function contains(root, target) {
    const realRoot = await realpath(root)
    const realTarget = await realpath(target)
    const rel = relative(realRoot, realTarget)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  }
  async function resolveToken(token, workspaceId, root) {
    const { path: relativePath } = decode(token, workspaceId)
    const realRoot = await realpath(root)
    const requested = relativePath === '' ? realRoot : resolve(realRoot, relativePath)
    const realTarget = await realpath(requested)
    const rel = relative(realRoot, realTarget)
    if (rel !== '' && (rel.startsWith('..') || isAbsolute(rel))) {
      throw targetKeyError('targetKey 指向工作区外')
    }
    return {
      realPath: realTarget,
      relativePath: rel.split(sep).join('/'),
      displayPath: rel.split(sep).join('/') || '/',
    }
  }
  return {
    encode,
    decode,
    resolve: resolveToken,
    processPath: async (token, workspaceId, root) => (await resolveToken(token, workspaceId, root)).realPath,
    fileUrl: async (token, workspaceId, root) => pathToFileURL((await resolveToken(token, workspaceId, root)).realPath).href,
    contains,
  }
}

function targetKeyError(message) {
  const error = new Error(message)
  error.code = 'invalid-target-key'
  return error
}

const TEXT_EXTENSIONS = Object.freeze(new Map([
  ['.md', 'markdown'], ['.markdown', 'markdown'],
  ['.txt', 'text'], ['.log', 'text'], ['.csv', 'text'], ['.tsv', 'text'],
  ['.json', 'code'], ['.jsonc', 'code'], ['.yaml', 'code'], ['.yml', 'code'],
  ['.js', 'code'], ['.cjs', 'code'], ['.mjs', 'code'], ['.jsx', 'code'],
  ['.ts', 'code'], ['.tsx', 'code'], ['.py', 'code'], ['.go', 'code'],
  ['.rs', 'code'], ['.java', 'code'], ['.kt', 'code'], ['.kts', 'code'],
  ['.c', 'code'], ['.h', 'code'], ['.cc', 'code'], ['.cpp', 'code'], ['.hpp', 'code'],
  ['.cs', 'code'], ['.rb', 'code'], ['.php', 'code'], ['.swift', 'code'],
  ['.sh', 'code'], ['.bash', 'code'], ['.zsh', 'code'], ['.fish', 'code'],
  ['.sql', 'code'], ['.xml', 'code'], ['.html', 'code'], ['.htm', 'code'],
  ['.css', 'code'], ['.scss', 'code'], ['.less', 'code'], ['.vue', 'code'], ['.svelte', 'code'],
  ['.toml', 'code'], ['.ini', 'code'], ['.cfg', 'code'], ['.conf', 'code'], ['.env', 'code'],
]))

const IMAGE_TYPES = Object.freeze(new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.gif', 'image/gif'],
]))

function mediaTypeBySignature(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 6 && (bytes.subarray(0, 6).toString('ascii') === 'GIF87a' || bytes.subarray(0, 6).toString('ascii') === 'GIF89a')) return 'image/gif'
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf'
  return null
}

/**
 * Classify one file preview from its name and leading bytes.
 * @param {{ name: string, bytes: Uint8Array }} input - file facts.
 * @returns {{ kind: 'text'|'markdown'|'code'|'image'|'pdf', mediaType: string } | null} preview classification, or null when unsupported.
 */
export function classifyPreview({ name, bytes }) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? [])
  const ext = basename(String(name ?? '')).toLowerCase().match(/\.[^.]+$/)?.[0] ?? ''
  const bySignature = mediaTypeBySignature(buffer)
  if (bySignature === 'application/pdf') return { kind: 'pdf', mediaType: bySignature }
  if (bySignature !== null) return { kind: 'image', mediaType: bySignature }
  const imageType = IMAGE_TYPES.get(ext)
  if (imageType) return { kind: 'image', mediaType: imageType }
  if (ext === '.pdf') return { kind: 'pdf', mediaType: 'application/pdf' }
  const textKind = TEXT_EXTENSIONS.get(ext)
  if (textKind) return { kind: textKind, mediaType: textKind === 'markdown' ? 'text/markdown' : textKind === 'text' ? 'text/plain' : 'text/plain' }
  if (buffer.length > 0 && !buffer.includes(0)) {
    // Extensionless text is accepted only when no binary signature/NUL matched.
    return { kind: 'text', mediaType: 'text/plain' }
  }
  return null
}

/**
 * Read and classify one preview payload bounded to MAX_PREVIEW_BYTES.
 * @param {{ path: string, displayPath?: string, name?: string }} input - file facts.
 * @returns {Promise<{ ok: true, preview: object } | { ok: false, status: number, code: string, message: string }>} preview result.
 */
export async function readPreview(input) {
  let info
  try {
    info = await stat(input.path)
  } catch (error) {
    if (error?.code === 'ENOENT') return { ok: false, status: 404, code: 'not-found', message: '文件不存在' }
    return { ok: false, status: 400, code: 'invalid-argument', message: '路径无效' }
  }
  if (!info.isFile()) return { ok: false, status: 400, code: 'invalid-argument', message: '只能预览普通文件' }
  if (info.size > MAX_PREVIEW_BYTES) {
    return { ok: false, status: 413, code: 'invalid-argument', message: `文件超过 ${MAX_PREVIEW_BYTES} 字节预览上限` }
  }
  const bytes = await readFile(input.path)
  const name = input.name ?? basename(input.path)
  const classification = classifyPreview({ name, bytes })
  if (classification === null) return { ok: false, status: 415, code: 'invalid-argument', message: '不支持预览这种文件类型' }
  const displayPath = input.displayPath ?? name
  if (classification.kind === 'image' || classification.kind === 'pdf') {
    return {
      ok: true,
      preview: {
        kind: classification.kind,
        mediaType: classification.mediaType,
        displayPath,
        size: info.size,
        encoding: 'base64',
        data: bytes.toString('base64'),
      },
    }
  }
  const text = bytes.toString('utf8')
  return {
    ok: true,
    preview: {
      kind: classification.kind,
      mediaType: classification.mediaType,
      displayPath,
      size: info.size,
      encoding: 'utf8',
      text,
    },
  }
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try { chmodSync(dir, 0o700) } catch { /* best effort */ }
}

function writeFileAtomic(path, bytes) {
  ensureDir(dirname(path))
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, bytes, { mode: 0o600 })
  try {
    chmodSync(tmp, 0o600)
    renameSync(tmp, path)
    chmodSync(path, 0o600)
  } catch (error) {
    try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
    throw error
  }
}

/**
 * Create the bounded chunked transfer service used by the `/files` routes.
 * @param {{ rootDir: string, maxFileBytes?: number, budget?: ReturnType<typeof createTransferBudget>, now?: () => number }} options - service options.
 * @returns {{
 *   putChunk: (input: object) => object,
 *   complete: (input: { uploadId: string, sha256?: string }) => object,
 *   cancel: (input: { uploadId?: string, fileId?: string }) => object,
 *   getChunk: (input: { fileId: string, index: number }) => object,
 *   getInfo: (fileId: string) => object,
 *   readCompleted: (fileId: string) => { ok: true, record: object, bytes: Buffer } | { ok: false, status: number, code: string, message: string },
 * }} service.
 */
export function createFileTransferService(options = {}) {
  if (typeof options.rootDir !== 'string' || options.rootDir === '') throw new Error('dsh-mobile-v1: transfer rootDir required')
  const maxFileBytes = options.maxFileBytes ?? MAX_TRANSFER_BYTES
  const budget = options.budget ?? createTransferBudget()
  const now = typeof options.now === 'function' ? options.now : Date.now
  const filesDir = join(options.rootDir, 'files')
  ensureDir(options.rootDir)
  ensureDir(filesDir)
  /** @type {Map<string, { upload: ReturnType<typeof createChunkedUpload>, name: string, createdAt: number }>} */
  const uploads = new Map()
  /** @type {Map<string, object>} */
  const completedByUpload = new Map()
  const uploadTtlMs = options.uploadTtlMs ?? UPLOAD_SESSION_TTL_MS

  function failure(status, code, message) {
    return { ok: false, status, code, message }
  }

  /** Drop abandoned in-memory upload sessions; no interval/timer is created. */
  function pruneUploads() {
    if (!Number.isFinite(uploadTtlMs) || uploadTtlMs <= 0) return 0
    const cutoff = now() - uploadTtlMs
    let removed = 0
    for (const [uploadId, entry] of uploads) {
      if (entry.createdAt <= cutoff) {
        entry.upload.cancel()
        uploads.delete(uploadId)
        removed += 1
      }
    }
    return removed
  }

  /** Recover a completed record by uploadId after a host restart. */
  function findCompletedByUpload(uploadId) {
    try {
      for (const name of readdirSync(filesDir)) {
        if (!name.endsWith('.json')) continue
        try {
          const record = JSON.parse(readFileSync(join(filesDir, name), 'utf8'))
          if (record && record.uploadId === uploadId && typeof record.fileId === 'string') {
            completedByUpload.set(uploadId, record)
            return record
          }
        } catch { /* skip corrupt sidecar */ }
      }
    } catch { /* directory unavailable */ }
    return null
  }

  function putChunk(input) {
    pruneUploads()
    if (!input || typeof input !== 'object') return failure(400, 'invalid-argument', '分块请求体必须是 JSON 对象')
    const uploadId = typeof input.uploadId === 'string' && input.uploadId !== ''
      ? input.uploadId
      : typeof input.requestId === 'string' && input.requestId !== '' ? input.requestId : ''
    if (uploadId === '' || uploadId.length > 128) return failure(400, 'invalid-argument', '需要 1–128 字符的 requestId/uploadId')
    if (!Buffer.isBuffer(input.data)) return failure(400, 'invalid-argument', '需要 base64 编码的分块 data')
    const existing = uploads.get(uploadId)
    let entry = existing
    if (!entry) {
      if (!Number.isSafeInteger(input.totalBytes) || input.totalBytes < 0 || input.totalBytes > maxFileBytes) {
        return failure(413, 'invalid-argument', `文件大小必须在 0–${maxFileBytes} 字节之间`)
      }
      if (typeof input.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(input.sha256)) {
        return failure(400, 'invalid-argument', '需要 64 位十六进制整文件 sha256')
      }
      const chunkSize = input.chunkSize ?? CHUNK_SIZE
      if (!Number.isSafeInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > CHUNK_SIZE) {
        return failure(400, 'invalid-argument', `chunkSize 必须在 ${MIN_CHUNK_SIZE}–${CHUNK_SIZE} 之间`)
      }
      let upload
      try {
        upload = createChunkedUpload({
          totalBytes: input.totalBytes,
          sha256: input.sha256,
          chunkSize,
          requestId: uploadId,
        })
      } catch (error) {
        return failure(400, 'invalid-argument', error instanceof Error ? error.message : '上传参数无效')
      }
      entry = {
        upload,
        sha256: input.sha256.toLowerCase(),
        chunkSize,
        totalBytes: input.totalBytes,
        name: typeof input.name === 'string' && input.name !== '' ? input.name.slice(0, 255) : '',
        createdAt: now(),
      }
      uploads.set(uploadId, entry)
    }
    if (entry.upload.state().state === 'cancelled') {
      uploads.delete(uploadId)
      return failure(409, 'invalid-argument', '上传已取消，请重新开始')
    }
    const before = entry.upload.state()
    const already = entry.upload.receivedIndexes().includes(input.index)
    if (!already && input.data.length > budget.remaining()) {
      return {
        ...failure(429, 'rate-limited', '已超过每小时传输预算'),
        retryable: true,
        uploadId,
        state: before,
      }
    }
    const result = entry.upload.putChunk({ index: input.index, bytes: input.data })
    if (!result.ok) {
      if (result.code === 'chunk-conflict') return failure(409, 'invalid-argument', '同一分块已存在不同内容')
      return failure(400, 'invalid-argument', `分块无效：${result.code}`)
    }
    if (result.duplicate !== true) budget.tryConsume(input.data.length)
    return {
      ok: true,
      uploadId,
      duplicate: result.duplicate === true,
      received: entry.upload.state().receivedChunks,
      totalChunks: entry.upload.totalChunks,
      receivedBytes: entry.upload.state().receivedBytes,
      totalBytes: before.totalBytes,
      missing: entry.upload.missingIndexes(),
      state: entry.upload.state(),
    }
  }

  function complete(input) {
    pruneUploads()
    if (!input || typeof input !== 'object') return failure(400, 'invalid-argument', '完成请求体必须是 JSON 对象')
    const uploadId = typeof input.uploadId === 'string' ? input.uploadId : typeof input.requestId === 'string' ? input.requestId : ''
    if (uploadId === '') return failure(400, 'invalid-argument', '需要 uploadId')
    if (completedByUpload.has(uploadId)) {
      return { ok: true, replayed: true, ...completedByUpload.get(uploadId) }
    }
    const persisted = findCompletedByUpload(uploadId)
    if (persisted !== null) {
      return { ok: true, replayed: true, ...persisted }
    }
    const entry = uploads.get(uploadId)
    if (!entry) return failure(404, 'not-found', '上传会话不存在或已过期')
    if (typeof input.sha256 === 'string' && input.sha256.toLowerCase() !== entry.sha256) {
      return failure(400, 'invalid-argument', '整文件 SHA-256 与上传声明不一致')
    }
    const result = entry.upload.complete()
    if (!result.ok) {
      if (result.code === 'missing-chunks') return failure(409, 'invalid-argument', '还有分块未上传')
      if (result.code === 'CHECKSUM_MISMATCH') return failure(400, 'invalid-argument', '整文件 SHA-256 校验失败')
      return failure(409, 'invalid-argument', `无法完成上传：${result.code}`)
    }
    const fileId = `file_${randomBytes(12).toString('hex')}`
    const path = join(filesDir, fileId)
    writeFileAtomic(path, result.bytes)
    const record = {
      fileId,
      uploadId,
      name: entry.name,
      size: result.bytes.length,
      sha256: result.sha256,
      chunkSize: entry.upload.chunkSize,
      totalChunks: entry.upload.totalChunks,
      createdAt: now(),
    }
    const metaPath = join(filesDir, `${fileId}.json`)
    writeFileAtomic(metaPath, Buffer.from(JSON.stringify(record), 'utf8'))
    completedByUpload.set(uploadId, record)
    uploads.delete(uploadId)
    return { ok: true, replayed: false, ...record }
  }

  function cancel(input) {
    pruneUploads()
    if (!input || typeof input !== 'object') return failure(400, 'invalid-argument', '取消请求体必须是 JSON 对象')
    const uploadId = typeof input.uploadId === 'string' ? input.uploadId : typeof input.requestId === 'string' ? input.requestId : ''
    const fileId = typeof input.fileId === 'string' ? input.fileId : ''
    if (uploadId !== '' && uploads.has(uploadId)) {
      uploads.get(uploadId).upload.cancel()
      uploads.delete(uploadId)
      return { ok: true, cancelled: 'upload' }
    }
    if (fileId !== '') {
      if (!/^file_[0-9a-f]{24}$/.test(fileId)) return failure(400, 'invalid-argument', 'fileId 无效')
      const path = join(filesDir, fileId)
      const metaPath = join(filesDir, `${fileId}.json`)
      const existed = existsSync(path) || existsSync(metaPath)
      try { rmSync(path, { force: true }); rmSync(metaPath, { force: true }) } catch { /* ignore */ }
      return existed ? { ok: true, cancelled: 'file' } : failure(404, 'not-found', '文件不存在')
    }
    return failure(404, 'not-found', '上传会话或文件不存在')
  }

  function getChunk(input) {
    if (!input || typeof input.fileId !== 'string' || !/^file_[0-9a-f]{24}$/.test(input.fileId)) {
      return failure(400, 'invalid-argument', 'fileId 无效')
    }
    const index = input.index
    const metaPath = join(filesDir, `${input.fileId}.json`)
    let meta
    try { meta = JSON.parse(readFileSync(metaPath, 'utf8')) } catch {
      return failure(404, 'not-found', '文件不存在')
    }
    if (!Number.isSafeInteger(index) || index < 0 || index >= meta.totalChunks) {
      return failure(400, 'invalid-argument', '分块 index 超出范围')
    }
    const bytes = readFileSync(join(filesDir, input.fileId))
    const start = index * meta.chunkSize
    const end = index === meta.totalChunks - 1 ? meta.size : Math.min(meta.size, start + meta.chunkSize)
    const chunk = bytes.subarray(start, end)
    return {
      ok: true,
      fileId: input.fileId,
      index,
      totalChunks: meta.totalChunks,
      chunkSize: meta.chunkSize,
      size: meta.size,
      bytes: chunk.length,
      sha256: createHash('sha256').update(chunk).digest('hex'),
      encoding: 'base64',
      data: chunk.toString('base64'),
    }
  }

  function getInfo(fileId) {
    if (typeof fileId !== 'string' || !/^file_[0-9a-f]{24}$/.test(fileId)) return failure(400, 'invalid-argument', 'fileId 无效')
    const metaPath = join(filesDir, `${fileId}.json`)
    try {
      return { ok: true, ...JSON.parse(readFileSync(metaPath, 'utf8')) }
    } catch {
      return failure(404, 'not-found', '文件不存在')
    }
  }

  function readCompleted(fileId) {
    if (typeof fileId !== 'string' || !/^file_[0-9a-f]{24}$/.test(fileId)) return failure(400, 'invalid-argument', 'fileId 无效')
    try {
      const metaPath = join(filesDir, `${fileId}.json`)
      const record = JSON.parse(readFileSync(metaPath, 'utf8'))
      const bytes = readFileSync(join(filesDir, fileId))
      if (!Number.isSafeInteger(record.size) || bytes.length !== record.size) {
        return failure(409, 'invalid-argument', '传输文件校验失败')
      }
      return { ok: true, record, bytes }
    } catch {
      return failure(404, 'not-found', '文件不存在')
    }
  }

  return { putChunk, complete, cancel, getChunk, getInfo, readCompleted, pruneUploads, rootDir: options.rootDir, budget }
}
