import assert from 'node:assert/strict'
import test from 'node:test'

import { foldChunk, foldHistory, foldLiveEntry, reasoningOf, textOf } from '../../lib/mobile-v1/project.js'

/** One history record around a wire event. */
function record(event) {
  return { type: 'event', event }
}

test('joins text and reasoning blocks separately', () => {
  const content = [
    { type: 'reasoning', text: '想一想' },
    { type: 'text', text: '你好' },
    { type: 'image', ref: 'x' },
    { type: 'text', text: '，世界' },
  ]
  assert.equal(textOf(content), '你好，世界')
  assert.equal(reasoningOf(content), '想一想')
  assert.equal(textOf(undefined), '')
})

test('projects durable image and file references onto a user message', () => {
  const image = { attachmentId: 'a-1', mediaType: 'image/png', bytes: 3, width: 1, height: 1, name: 'x.png' }
  const file = { attachmentId: 'f-1', name: 'notes.txt', bytes: 12 }
  const user = foldLiveEntry(record({
    type: 'user/message',
    seq: 4,
    time: 12,
    data: {
      id: 'm2',
      content: [{ type: 'text', text: '' }, { type: 'image', attachment: image }, { type: 'file', attachment: file }],
      source: { kind: 'user' },
    },
  }))
  assert.equal(user.type, 'user/message')
  assert.deepEqual(user.data.attachments, [
    { type: 'image', ...image },
    { type: 'file', attachmentId: 'f-1', name: 'notes.txt', bytes: 12 },
  ])
})

test('folds user and assistant messages in order', () => {
  const records = [
    record({
      type: 'user/message',
      seq: 1,
      time: 1000,
      data: { id: 'm1', content: [{ type: 'text', text: '帮我看看' }], source: { kind: 'user', rpcId: 'req_1' } },
    }),
    record({ type: 'tool/call', seq: 2, time: 1100, data: { callId: 'c1', name: 'shell', arguments: '{}' } }),
    record({
      type: 'assistant/message',
      seq: 3,
      time: 1200,
      data: {
        turn: 1,
        step: 1,
        message: { id: 'm2', content: [{ type: 'reasoning', text: '先跑测试' }, { type: 'text', text: '好的' }] },
      },
    }),
  ]
  const folded = foldHistory(records, 9)
  assert.equal(folded.lastSeq, 9)
  assert.equal(folded.oldestSeq, 1)
  assert.equal(folded.items.length, 3)
  assert.deepEqual(folded.items[0], {
    kind: 'message',
    id: 'm1', role: 'user', text: '帮我看看', seq: 1, time: 1000, clientMessageId: 'req_1',
  })
  assert.equal(folded.items[1].kind, 'tool')
  assert.equal(folded.items[1].callId, 'c1')
  assert.equal(folded.items[1].status, 'running')
  assert.equal(folded.items[2].role, 'assistant')
  assert.equal(folded.items[2].text, '好的')
  assert.equal(folded.items[2].reasoning, '先跑测试')
  assert.equal(folded.items[2].turn, 1)
})

test('separates injected context from human messages', () => {
  const event = {
    type: 'user/message',
    seq: 7,
    time: 1400,
    data: {
      id: 'ctx1',
      content: [{ type: 'text', text: '<system-reminder>\nCurrent runtime context\n</system-reminder>' }],
      source: { kind: 'runtime-context', form: 'snapshot' },
    },
  }
  assert.deepEqual(foldHistory([record(event)], 7).items[0], {
    kind: 'context',
    id: 'ctx1',
    sourceKind: 'runtime-context',
    form: 'snapshot',
    text: '<system-reminder>\nCurrent runtime context\n</system-reminder>',
    seq: 7,
    time: 1400,
  })

  const live = foldLiveEntry(record(event))
  assert.equal(live.type, 'context')
  assert.equal(live.data.kind, 'context')
  assert.equal(live.data.sourceKind, 'runtime-context')
})

test('titles skill calls by skill name', () => {
  const node = foldLiveEntry(record({
    type: 'tool/call', seq: 8, time: 1500, data: { callId: 'c2', name: 'skill', arguments: '{"name":"dsh-doc"}' },
  }))
  assert.equal(node.data.title, 'dsh-doc')
})

test('titles question calls by the first question', () => {
  const node = foldLiveEntry(record({
    type: 'tool/call',
    seq: 9,
    time: 1600,
    data: { callId: 'c3', name: 'ask_user_question', arguments: '{"questions":[{"question":"Which color?"}]}' },
  }))
  assert.equal(node.data.title, 'Which color?')
})

test('skips assistant messages without visible text', () => {
  const records = [
    record({
      type: 'assistant/message',
      seq: 4,
      time: 1300,
      data: { turn: 1, step: 2, message: { id: 'm3', content: [{ type: 'tool-call' }] } },
    }),
  ]
  assert.deepEqual(foldHistory(records, 4).items, [])
})

test('projects live entries and turn boundaries', () => {
  const start = foldLiveEntry(record({ type: 'turn/start', seq: 2, time: 10, data: { turn: 1 } }))
  assert.deepEqual(start, { type: 'turn/start', seq: 2, time: 10, data: { turn: 1 } })

  const user = foldLiveEntry(record({
    type: 'user/message',
    seq: 3,
    time: 11,
    data: { id: 'm1', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } },
  }))
  assert.equal(user.type, 'user/message')
  assert.equal(user.data.text, 'hi')
  assert.equal(user.data.clientMessageId, undefined)

  const end = foldLiveEntry(record({ type: 'turn/end', seq: 9, time: 12, data: { turn: 1, reason: 'cancelled' } }))
  assert.equal(end.data.reason, 'cancelled')

  const failed = foldLiveEntry(record({
    type: 'turn/end',
    seq: 10,
    time: 12,
    data: { turn: 1, reason: { kind: 'error', error: { message: 'provider unreachable' } } },
  }))
  assert.deepEqual(failed.data, { turn: 1, reason: 'failed', error: 'provider unreachable' })

  const call = foldLiveEntry(record({
    type: 'tool/call', seq: 4, time: 13, data: { callId: 'c1', name: 'bash', arguments: '{"command":"pnpm test"}', turn: 1, step: 1 },
  }))
  assert.deepEqual(call.data, {
    callId: 'c1', name: 'bash', title: 'pnpm test', arguments: { command: 'pnpm test' }, turn: 1, step: 1,
  })

  const result = foldLiveEntry(record({
    type: 'tool/result',
    seq: 5,
    time: 14,
    data: {
      turn: 1,
      step: 1,
      message: { isError: true, toolCallId: 'c1', content: [{ type: 'text', text: 'boom' }] },
      meta: { kind: 'terminal', exitCode: 1 },
    },
  }))
  assert.deepEqual(result.data, {
    callId: 'c1', isError: true, summary: 'boom', output: 'boom', meta: { kind: 'terminal', exitCode: 1 },
  })
})

test('merges tool calls and results into one history node', () => {
  const records = [
    record({
      type: 'tool/call',
      seq: 5,
      time: 100,
      data: { callId: 'c1', name: 'read', arguments: '{"path":"/tmp/a.txt"}', turn: 2, step: 1 },
    }),
    record({
      type: 'tool/result',
      seq: 7,
      time: 140,
      data: {
        turn: 2,
        step: 1,
        message: { toolCallId: 'c1', content: [{ type: 'text', text: 'hello\nworld' }] },
        meta: { kind: 'read', path: '/tmp/a.txt', unknown: 'drop me' },
      },
    }),
  ]
  const folded = foldHistory(records, 9)
  assert.equal(folded.items.length, 1)
  assert.deepEqual(folded.items[0], {
    kind: 'tool',
    callId: 'c1',
    name: 'read',
    title: '/tmp/a.txt',
    status: 'ok',
    arguments: { path: '/tmp/a.txt' },
    summary: 'hello',
    output: 'hello\nworld',
    meta: { kind: 'read', path: '/tmp/a.txt' },
    turn: 2,
    step: 1,
    seq: 5,
    time: 100,
    endedSeq: 7,
    endedTime: 140,
  })
})

test('keeps a result without its call and bounds huge output', () => {
  const records = [
    record({
      type: 'tool/result',
      seq: 3,
      time: 30,
      data: {
        message: { toolCallId: 'orphan', content: [{ type: 'text', text: 'x'.repeat(20_000) }] },
        meta: { kind: 'something-new' },
      },
    }),
  ]
  const node = foldHistory(records, 3).items[0]
  assert.equal(node.kind, 'tool')
  assert.equal(node.name, 'tool')
  assert.equal(node.status, 'ok')
  assert.equal(node.meta.kind, 'other')
  assert.equal(node.meta.truncated, true)
  assert.ok(node.output.length < 20_000)
})

test('projects text and reasoning chunk runs', () => {
  assert.deepEqual(foldChunk({ type: 'chunk', chunk: { type: 'text-chunks', texts: ['你', '好'] } }), { text: '你好' })
  assert.deepEqual(foldChunk({ type: 'chunk', chunk: { type: 'reasoning-chunks', texts: ['想'] } }), { text: '', reasoning: '想' })
  assert.equal(foldChunk({ type: 'chunk', chunk: { type: 'tool-call-chunks', args: [] } }), null)
  assert.equal(foldChunk({ type: 'start' }), null)
})


test('projects read_image image blocks onto tool results and live events', () => {
  const image = { attachmentId: 'a-9', mediaType: 'image/png', bytes: 68, width: 1, height: 1, name: 'shot.png' }
  const result = {
    type: 'tool/result',
    seq: 12,
    time: 2200,
    data: {
      callId: 'c9',
      isError: false,
      message: {
        toolCallId: 'c9',
        content: [
          { type: 'text', text: 'Read image shot.png' },
          { type: 'image', attachment: image },
        ],
      },
      meta: { kind: 'read', path: '/work/shot.png' },
    },
  }
  const live = foldLiveEntry(record(result))
  assert.deepEqual(live.data.attachments, [{ type: 'image', ...image }])
  const folded = foldHistory([
    record({ type: 'tool/call', seq: 11, time: 2100, data: { callId: 'c9', name: 'read_image', arguments: '{"file_path":"shot.png"}' } }),
    record(result),
  ], 12)
  assert.deepEqual(folded.items[0].attachments, [{ type: 'image', ...image }])
})
