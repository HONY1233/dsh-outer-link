/**
 * Projection of Harness session events into the mobile contract vocabulary.
 *
 * The message page interleaves chat messages and tool nodes; the same tool
 * facts are also projected onto the live stream. Prompt, plan, approval, and
 * question cards keep their own event types.
 * @module dsh-mobile-gateway/project
 */

/** Bound one tool result; the contract marks a truncated body in `meta`. */
const TOOL_OUTPUT_MAX = 16_000
/** Bound one injected context message; the node marks truncation. */
const CONTEXT_TEXT_MAX = 16_000
/** Tool meta keys the contract understands. */
const TOOL_META_KINDS = Object.freeze(['terminal', 'diff', 'read', 'search', 'web', 'subagent', 'image', 'plan', 'other'])

/** Turn outcomes the mobile contract exposes. */
const TURN_REASONS = new Set(['completed', 'cancelled', 'failed', 'interrupted'])

/** @returns {string} contract turn reason, normalized from the Host's object or string form. */
function turnReasonOf(reason) {
  if (typeof reason === 'string') return TURN_REASONS.has(reason) ? reason : 'completed'
  const kind = reason?.kind
  if (kind === 'error' || kind === 'failed') return 'failed'
  if (kind === 'cancelled' || kind === 'interrupted' || kind === 'completed') return kind
  return 'completed'
}

/** @returns {string|undefined} bounded failure text carried by an error turn. */
function turnErrorOf(reason) {
  if (reason === null || typeof reason !== 'object') return undefined
  const message = reason.error?.message ?? reason.message
  return typeof message === 'string' && message !== '' ? message.slice(0, 2_000) : undefined
}

/**
 * Join the text blocks of one model message.
 * @param {readonly { type: string, text?: string }[]|undefined} content - model content blocks.
 * @returns {string} concatenated text.
 */
export function textOf(content) {
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block?.type === 'text' && typeof block.text === 'string') out += block.text
  }
  return out
}

/**
 * Join the reasoning blocks of one model message.
 * @param {readonly { type: string, text?: string }[]|undefined} content - model content blocks.
 * @returns {string} concatenated reasoning.
 */
export function reasoningOf(content) {
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block?.type === 'reasoning' && typeof block.text === 'string') out += block.text
  }
  return out
}

/**
 * Read the durable image and file references of one message.
 * @param {readonly { type: string, attachment?: any }[]|undefined} content - model content blocks.
 * @returns {object[]} contract attachment rows.
 */
export function attachmentsOf(content) {
  if (!Array.isArray(content)) return []
  const out = []
  for (const block of content) {
    const ref = block?.attachment
    if (ref === null || typeof ref !== 'object') continue
    if (block.type === 'image') {
      if (typeof ref.attachmentId !== 'string' || ref.attachmentId === '') continue
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(ref.mediaType)) continue
      if (!Number.isSafeInteger(ref.bytes) || !Number.isSafeInteger(ref.width) || !Number.isSafeInteger(ref.height)) continue
      out.push({
        type: 'image',
        attachmentId: ref.attachmentId,
        mediaType: ref.mediaType,
        bytes: ref.bytes,
        width: ref.width,
        height: ref.height,
        ...(typeof ref.name === 'string' && ref.name !== '' ? { name: ref.name.slice(0, 255) } : {}),
        ...(ref.originalDimensions !== null && typeof ref.originalDimensions === 'object'
          ? { originalDimensions: { width: ref.originalDimensions.width, height: ref.originalDimensions.height } }
          : {}),
      })
    } else if (block.type === 'file') {
      if (typeof ref.attachmentId !== 'string' || ref.attachmentId === '') continue
      out.push({
        type: 'file',
        attachmentId: ref.attachmentId,
        name: typeof ref.name === 'string' ? ref.name.slice(0, 255) : '',
        bytes: Number.isSafeInteger(ref.bytes) ? ref.bytes : 0,
      })
    } else {
      continue
    }
    if (out.length >= 8) break
  }
  return out
}

/**
 * Read the client-minted prompt identity a durable user message carries.
 * @param {{ source?: { rpcId?: string } }} message - user message.
 * @returns {string|undefined} request id, when the message came from a client prompt.
 */
function requestIdOf(message) {
  const rpcId = message?.source?.rpcId
  return typeof rpcId === 'string' && rpcId !== '' ? rpcId : undefined
}

/**
 * Parse the model's raw tool arguments.
 * @param {unknown} raw - raw JSON string as produced by the model.
 * @returns {object|undefined} parsed object, or undefined when it is not one.
 */
function parseArguments(raw) {
  if (typeof raw !== 'string') return undefined
  try {
    const value = JSON.parse(raw)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * Take the first non-empty line of a string, bounded.
 * @param {unknown} value - candidate text.
 * @param {number} max - maximum characters.
 * @returns {string|undefined} bounded line.
 */
function firstLine(value, max) {
  if (typeof value !== 'string') return undefined
  const line = value.trim().split('\n')[0].trim()
  return line === '' ? undefined : line.slice(0, max)
}

/**
 * Compute the one-line business summary shown on a tool card.
 * @param {object|undefined} args - parsed arguments.
 * @returns {string|undefined} summary, or undefined when the tool has no recognizable field.
 */
function toolTitle(args) {
  if (args === null || typeof args !== 'object') return undefined
  return firstLine(args.command, 80)
    ?? firstLine(args.pattern, 80)
    ?? firstLine(args.query, 80)
    ?? firstLine(args.description, 80)
    ?? firstLine(args.path ?? args.file_path, 80)
    ?? firstLine(args.url, 80)
    ?? firstLine(args.question, 80)
    ?? firstLine(Array.isArray(args.questions) ? args.questions[0]?.question : undefined, 80)
    ?? firstLine(args.skill, 80)
    ?? firstLine(args.name, 80)
    ?? firstLine(args.prompt, 80)
}

/**
 * Bound tool arguments so a large file body cannot bloat one card.
 * @param {object} args - parsed arguments.
 * @returns {object} bounded arguments.
 */
function boundArguments(args) {
  const out = {}
  let total = 0
  for (const [key, value] of Object.entries(args)) {
    const bounded = typeof value === 'string' && value.length > 2_000 ? `${value.slice(0, 2_000)}…` : value
    const size = JSON.stringify(bounded)?.length ?? 0
    if (total + size > TOOL_OUTPUT_MAX) break
    total += size
    out[key] = bounded
  }
  return out
}

/**
 * Bound one tool result body.
 * @param {string} text - full result text.
 * @returns {{ output?: string, truncated?: true }} contract fields.
 */
function boundOutput(text) {
  if (typeof text !== 'string' || text === '') return {}
  if (text.length <= TOOL_OUTPUT_MAX) return { output: text }
  return { output: `${text.slice(0, TOOL_OUTPUT_MAX)}\n…`, truncated: true }
}

/**
 * Keep only the tool meta fields the contract declares.
 * @param {unknown} meta - opaque Host tool meta.
 * @returns {object|undefined} sanitized meta.
 */
function sanitizeMeta(meta) {
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return undefined
  const out = {}
  if (typeof meta.kind === 'string') out.kind = TOOL_META_KINDS.includes(meta.kind) ? meta.kind : 'other'
  if (typeof meta.truncated === 'boolean') out.truncated = meta.truncated
  if (Number.isInteger(meta.exitCode)) out.exitCode = meta.exitCode
  if (typeof meta.path === 'string') out.path = meta.path
  if (Number.isInteger(meta.additions)) out.additions = meta.additions
  if (Number.isInteger(meta.deletions)) out.deletions = meta.deletions
  return Object.keys(out).length === 0 ? undefined : out
}

/**
 * Project one durable `tool/call` event into a tool node.
 * @param {{ seq: number, time: number, data: any }} event - wire event.
 * @returns {object} contract tool node.
 */
function toolCallNode(event) {
  const data = event.data
  const args = parseArguments(data?.arguments)
  const title = toolTitle(args)
  return {
    kind: 'tool',
    callId: String(data?.callId ?? ''),
    name: typeof data?.name === 'string' ? data.name : 'tool',
    ...(title === undefined ? {} : { title }),
    status: 'running',
    ...(args === undefined ? {} : { arguments: boundArguments(args) }),
    ...(typeof data?.turn === 'number' ? { turn: data.turn } : {}),
    ...(typeof data?.step === 'number' ? { step: data.step } : {}),
    seq: event.seq,
    time: event.time,
  }
}

/**
 * Merge one durable `tool/result` event into its tool node.
 * @param {{ seq: number, time: number, data: any }} event - wire event.
 * @param {object|undefined} node - matching call node, when this page has it.
 * @returns {object} contract tool node.
 */
function toolResultNode(event, node) {
  const data = event.data
  const message = data?.message
  const callId = String(data?.callId ?? message?.toolCallId ?? message?.source?.callId ?? '')
  const text = textOf(message?.content)
  const bounded = boundOutput(text)
  const summary = firstLine(text, 120)
  const attachments = attachmentsOf(message?.content)
  const meta = sanitizeMeta(data?.meta)
  const mergedMeta = { ...(meta ?? {}), ...(bounded.truncated === true ? { truncated: true } : {}) }
  return {
    ...(node ?? {
      kind: 'tool',
      callId,
      name: 'tool',
      seq: event.seq,
      time: event.time,
    }),
    status: message?.isError === true || data?.error !== undefined ? 'error' : 'ok',
    ...(summary === undefined ? {} : { summary }),
    ...(bounded.output === undefined ? {} : { output: bounded.output }),
    ...(attachments.length === 0 ? {} : { attachments }),
    ...(Object.keys(mergedMeta).length === 0 ? {} : { meta: mergedMeta }),
    endedSeq: event.seq,
    endedTime: event.time,
  }
}

/**
 * Fold one wire event into a chat message.
 * @param {{ type: string, seq: number, time: number, data: any }} event - wire event.
 * @returns {object|null} mobile message, or null when the event carries no chat text.
 */
export function foldMessageEvent(event) {
  if (event.type === 'user/message') {
    const message = event.data
    const text = textOf(message?.content)
    if (message?.id === undefined) return null
    // Injected context (runtime snapshot, skills, clock) is stored as a user
    // message with a producer source; it is not something the human said.
    const source = message.source
    const sourceKind = typeof source?.kind === 'string' ? source.kind : undefined
    if (sourceKind !== undefined && sourceKind !== 'user') {
      return {
        kind: 'context',
        id: message.id,
        sourceKind: sourceKind.slice(0, 64),
        ...(typeof source.form === 'string' ? { form: source.form.slice(0, 32) } : {}),
        text: text.slice(0, CONTEXT_TEXT_MAX),
        ...(text.length > CONTEXT_TEXT_MAX ? { truncated: true } : {}),
        seq: event.seq,
        time: event.time,
      }
    }
    const clientMessageId = requestIdOf(message)
    const attachments = attachmentsOf(message.content)
    return {
      kind: 'message',
      id: message.id,
      role: 'user',
      text,
      seq: event.seq,
      time: event.time,
      ...(attachments.length === 0 ? {} : { attachments }),
      ...(clientMessageId === undefined ? {} : { clientMessageId }),
    }
  }
  if (event.type === 'assistant/message') {
    const data = event.data
    const message = data?.message
    if (message?.id === undefined) return null
    const text = textOf(message.content)
    const reasoning = reasoningOf(message.content)
    if (text === '' && reasoning === '') return null
    return {
      kind: 'message',
      id: message.id,
      role: 'assistant',
      text,
      seq: event.seq,
      time: event.time,
      ...(reasoning === '' ? {} : { reasoning }),
      ...(typeof data.turn === 'number' ? { turn: data.turn } : {}),
      ...(typeof data.step === 'number' ? { step: data.step } : {}),
    }
  }
  return null
}

/**
 * Fold a history page into chat messages, tool nodes, and its seq bounds.
 * @param {readonly { event: { type: string, seq: number, time: number, data: any } }[]} records - history records.
 * @param {number} cursor - the page's inclusive cut.
 * @returns {{ items: object[], oldestSeq: number|undefined, lastSeq: number }} folded page.
 */
export function foldHistory(records, cursor) {
  const items = []
  const toolIndex = new Map()
  for (const record of records) {
    const event = record.event
    if (event?.type === 'tool/call') {
      const node = toolCallNode(event)
      toolIndex.set(node.callId, items.length)
      items.push(node)
      continue
    }
    if (event?.type === 'tool/result') {
      const node = toolResultNode(event, undefined)
      const at = toolIndex.get(node.callId)
      if (at === undefined) {
        toolIndex.set(node.callId, items.length)
        items.push(node)
      } else {
        items[at] = toolResultNode(event, items[at])
      }
      continue
    }
    const message = foldMessageEvent(event)
    if (message !== null) items.push(message)
  }
  const oldest = items.length === 0 ? undefined : Math.min(...items.map((item) => item.seq))
  return { items, oldestSeq: oldest, lastSeq: cursor }
}

/**
 * Project one durable follow entry into a mobile stream event.
 * @param {{ event: { type: string, seq: number, time: number, data: any } }} entry - follow entry.
 * @returns {object|null} mobile event, or null when this slice does not project it.
 */
export function foldLiveEntry(entry) {
  const event = entry.event
  if (event.type === 'turn/start') {
    return { type: 'turn/start', seq: event.seq, time: event.time, data: { turn: event.data?.turn } }
  }
  if (event.type === 'turn/end') {
    const reason = turnReasonOf(event.data?.reason)
    const error = turnErrorOf(event.data?.reason)
    return {
      type: 'turn/end',
      seq: event.seq,
      time: event.time,
      data: {
        turn: event.data?.turn,
        reason,
        ...(error === undefined ? {} : { error }),
      },
    }
  }
  if (event.type === 'tool/call') {
    const node = toolCallNode(event)
    return {
      type: 'tool/call',
      seq: event.seq,
      time: event.time,
      data: {
        callId: node.callId,
        name: node.name,
        ...(node.title === undefined ? {} : { title: node.title }),
        ...(node.arguments === undefined ? {} : { arguments: node.arguments }),
        ...(node.turn === undefined ? {} : { turn: node.turn }),
        ...(node.step === undefined ? {} : { step: node.step }),
      },
    }
  }
  if (event.type === 'tool/result') {
    const node = toolResultNode(event, undefined)
    return {
      type: 'tool/result',
      seq: event.seq,
      time: event.time,
      data: {
        callId: node.callId,
        isError: node.status === 'error',
        ...(node.summary === undefined ? {} : { summary: node.summary }),
        ...(node.output === undefined ? {} : { output: node.output }),
        ...(node.attachments === undefined ? {} : { attachments: node.attachments }),
        ...(node.meta === undefined ? {} : { meta: node.meta }),
      },
    }
  }
  const message = foldMessageEvent(event)
  if (message === null) return null
  if (message.kind === 'context') {
    return { type: 'context', seq: event.seq, time: event.time, data: message }
  }
  return {
    type: message.role === 'user' ? 'user/message' : 'assistant/message',
    seq: event.seq,
    time: event.time,
    data: message,
  }
}

/**
 * Project one assistant stream frame chunk into a mobile delta.
 * @param {{ type: string, chunk?: any }} frame - assistant stream frame.
 * @returns {{ text: string, reasoning?: string }|null} delta, or null for non-text chunks.
 */
export function foldChunk(frame) {
  const chunk = frame?.chunk
  if (!chunk || typeof chunk !== 'object') return null
  if (chunk.type === 'text-chunks' && Array.isArray(chunk.texts)) {
    return { text: chunk.texts.join('') }
  }
  if (chunk.type === 'reasoning-chunks' && Array.isArray(chunk.texts)) {
    return { text: '', reasoning: chunk.texts.join('') }
  }
  return null
}
