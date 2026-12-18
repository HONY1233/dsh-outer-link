/**
 * Multipart byte-attachment envelope (supplement §2.1, M3-01).
 *
 * Byte attachments travel as multipart/form-data: one `metadata` JSON part
 * carries the ordinary payload with explicit `null` placeholders in its
 * attachment table, and each attachment table row names one binary part. The
 * parser restores every placeholder to an `ArrayBuffer` view (`Uint8Array`)
 * without inventing a second prompt DTO.
 * @module dsh-mobile-v1/multipart
 */

const DEFAULT_BOUNDARY_PREFIX = 'dsh-mobile-boundary-'
const HEADER_LIMIT = 16 * 1024

function assertBuffer(value) {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  throw new TypeError('dsh-mobile-v1: multipart body must be Buffer or Uint8Array')
}

function boundaryOf(contentType) {
  if (typeof contentType !== 'string' || !/^multipart\/form-data\b/i.test(contentType)) return null
  const match = /(?:^|;)\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType)
  const boundary = match ? (match[1] ?? match[2]) : ''
  return boundary === '' ? null : boundary
}

function headerBlock(text) {
  const headers = {}
  for (const line of text.split('\r\n')) {
    const at = line.indexOf(':')
    if (at <= 0) continue
    headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim()
  }
  return headers
}

function dispositionParam(disposition, key) {
  if (typeof disposition !== 'string') return undefined
  const re = new RegExp(`(?:^|;)\\s*${key}="((?:[^"\\\\]|\\\\.)*)"|(?:^|;)\\s*${key}=([^;\\s]+)`, 'i')
  const match = re.exec(disposition)
  if (!match) return undefined
  return (match[1] ?? match[2] ?? '').replace(/\\(.)/g, '$1')
}

/**
 * Parse multipart/form-data into its named parts.
 * @param {Buffer|Uint8Array} body - raw HTTP body.
 * @param {string} contentType - request Content-Type including boundary.
 * @returns {Array<{ name: string, filename?: string, contentType: string, bytes: Buffer }>} parts.
 */
export function parseMultipartParts(body, contentType) {
  const boundary = boundaryOf(contentType)
  if (boundary === null) throw new Error('dsh-mobile-v1: multipart/form-data boundary required')
  const raw = assertBuffer(body)
  const delimiter = Buffer.from(`--${boundary}`, 'latin1')
  const parts = []
  let cursor = raw.indexOf(delimiter)
  if (cursor === -1) throw new Error('dsh-mobile-v1: multipart boundary not found')
  while (cursor !== -1) {
    let start = cursor + delimiter.length
    if (raw[start] === 0x2d && raw[start + 1] === 0x2d) break // closing delimiter
    if (raw[start] === 0x0d && raw[start + 1] === 0x0a) start += 2
    else if (raw[start] === 0x0a) start += 1
    const next = raw.indexOf(delimiter, start)
    if (next === -1) throw new Error('dsh-mobile-v1: unterminated multipart part')
    let end = next
    if (raw[end - 2] === 0x0d && raw[end - 1] === 0x0a) end -= 2
    else if (raw[end - 1] === 0x0a) end -= 1
    const part = raw.subarray(start, end)
    let split = part.indexOf('\r\n\r\n')
    let sep = 4
    if (split === -1) {
      split = part.indexOf('\n\n')
      sep = 2
    }
    if (split === -1 || split > HEADER_LIMIT) {
      throw new Error('dsh-mobile-v1: multipart part headers invalid')
    }
    const headers = headerBlock(part.subarray(0, split).toString('utf8').replace(/\n/g, '\r\n'))
    const disposition = headers['content-disposition'] ?? ''
    const name = dispositionParam(disposition, 'name')
    if (typeof name !== 'string' || name === '') {
      throw new Error('dsh-mobile-v1: multipart part needs a name')
    }
    const filename = dispositionParam(disposition, 'filename')
    parts.push({
      name,
      ...(filename === undefined ? {} : { filename }),
      contentType: headers['content-type'] ?? 'application/octet-stream',
      bytes: Buffer.from(part.subarray(split + sep)),
    })
    cursor = next
  }
  return parts
}

/**
 * Restore `metadata.attachments[i].metadata === null` placeholders to
 * `Uint8Array` views over the corresponding binary parts.
 * @param {{ metadata: object, parts: Array<{ name: string, filename?: string, contentType: string, bytes: Buffer }> }} input - parsed pieces.
 * @returns {object} metadata with restored attachment views.
 */
export function restoreMultipartPayload(input) {
  const metadata = input?.metadata
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('dsh-mobile-v1: multipart metadata must be an object')
  }
  // The metadata part may be the official client-request envelope itself:
  // its payload carries the attachment table. Also accept a bare payload.
  const tableHost = Array.isArray(metadata.attachments)
    ? metadata
    : metadata.payload !== null && typeof metadata.payload === 'object' && Array.isArray(metadata.payload.attachments)
      ? metadata.payload
      : null
  if (tableHost === null) throw new Error('dsh-mobile-v1: multipart metadata needs attachments table')
  const table = tableHost.attachments
  const parts = Array.isArray(input?.parts) ? input.parts : []
  const byName = new Map()
  for (const part of parts) {
    if (part.name === 'metadata') throw new Error('dsh-mobile-v1: duplicate metadata part')
    if (byName.has(part.name)) throw new Error(`dsh-mobile-v1: duplicate attachment part ${part.name}`)
    byName.set(part.name, part)
  }
  const used = new Set()
  const restored = []
  for (let index = 0; index < table.length; index += 1) {
    const entry = table[index]
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('dsh-mobile-v1: attachment table row must be an object')
    }
    if (entry.metadata !== null) {
      throw new Error('dsh-mobile-v1: attachment table row must carry a null metadata placeholder')
    }
    const partName = typeof entry.part === 'string' && entry.part !== ''
      ? entry.part
      : typeof entry.id === 'string' && entry.id !== ''
        ? entry.id
        : `attachment-${index}`
    if (used.has(partName)) throw new Error(`dsh-mobile-v1: duplicate attachment reference ${partName}`)
    const part = byName.get(partName)
    if (!part) throw new Error(`dsh-mobile-v1: attachment part ${partName} missing`)
    used.add(partName)
    const bytes = new Uint8Array(part.bytes)
    restored.push({
      ...entry,
      metadata: bytes,
      ...(entry.name === undefined && part.filename !== undefined ? { name: part.filename } : {}),
      ...(entry.mediaType === undefined && part.contentType !== 'application/octet-stream'
        ? { mediaType: part.contentType }
        : {}),
    })
  }
  for (const name of byName.keys()) {
    if (!used.has(name)) throw new Error(`dsh-mobile-v1: unreferenced attachment part ${name}`)
  }
  return tableHost === metadata
    ? { ...metadata, attachments: restored }
    : { ...metadata, payload: { ...metadata.payload, attachments: restored } }
}

/**
 * Parse one multipart/form-data request body and restore its prompt payload.
 * @param {Buffer|Uint8Array} body - raw request body.
 * @param {string} contentType - request Content-Type with boundary.
 * @returns {object} restored payload.
 */
export function parseMultipartRequest(body, contentType) {
  const parts = parseMultipartParts(body, contentType)
  const metadataParts = parts.filter((part) => part.name === 'metadata')
  if (metadataParts.length !== 1) throw new Error('dsh-mobile-v1: multipart request needs exactly one metadata part')
  let metadata
  try {
    metadata = JSON.parse(metadataParts[0].bytes.toString('utf8'))
  } catch {
    throw new Error('dsh-mobile-v1: metadata part must be JSON')
  }
  return restoreMultipartPayload({ metadata, parts: parts.filter((part) => part.name !== 'metadata') })
}

/**
 * Encode a metadata object plus binary attachment table as multipart/form-data.
 * Intended for clients and tests; the returned body carries the exact
 * `null` placeholders restored by {@link parseMultipartRequest}.
 * @param {{ metadata: object, attachments: Array<{ part?: string, id?: string, filename?: string, mediaType?: string, bytes: Buffer|Uint8Array }>, boundary?: string }} input - encoder input.
 * @returns {{ contentType: string, body: Buffer }} encoded request body.
 */
export function encodeMultipartBody(input) {
  if (!input || typeof input !== 'object') throw new TypeError('dsh-mobile-v1: multipart input required')
  const boundary = typeof input.boundary === 'string' && input.boundary !== ''
    ? input.boundary
    : `${DEFAULT_BOUNDARY_PREFIX}${Math.random().toString(16).slice(2)}`
  const table = []
  const chunks = []
  const push = (text) => chunks.push(Buffer.from(text, 'utf8'))
  const metadata = { ...(input.metadata ?? {}) }
  const attachments = Array.isArray(input.attachments) ? input.attachments : []
  for (let index = 0; index < attachments.length; index += 1) {
    const item = attachments[index]
    const partName = typeof item.part === 'string' && item.part !== ''
      ? item.part
      : typeof item.id === 'string' && item.id !== ''
        ? item.id
        : `attachment-${index}`
    table.push({
      ...(typeof item.id === 'string' && item.id !== '' ? { id: item.id } : {}),
      ...(typeof item.filename === 'string' && item.filename !== '' ? { name: item.filename } : {}),
      ...(typeof item.mediaType === 'string' && item.mediaType !== '' ? { mediaType: item.mediaType } : {}),
      ...(partName === `attachment-${index}` ? {} : { part: partName }),
      metadata: null,
    })
  }
  metadata.attachments = table
  push(`--${boundary}\r\n`)
  push('Content-Disposition: form-data; name="metadata"\r\n')
  push('Content-Type: application/json; charset=utf-8\r\n\r\n')
  push(JSON.stringify(metadata))
  push('\r\n')
  for (let index = 0; index < attachments.length; index += 1) {
    const item = attachments[index]
    const partName = table[index].part ?? table[index].id ?? `attachment-${index}`
    const filename = typeof item.filename === 'string' && item.filename !== '' ? item.filename : partName
    push(`--${boundary}\r\n`)
    push(`Content-Disposition: form-data; name="${partName}"; filename="${filename.replace(/["\\]/g, '_')}"\r\n`)
    push(`Content-Type: ${item.mediaType || 'application/octet-stream'}\r\n\r\n`)
    chunks.push(assertBuffer(item.bytes))
    push('\r\n')
  }
  push(`--${boundary}--\r\n`)
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  }
}
