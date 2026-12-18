import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import { createHash } from 'node:crypto'

import {
  encodeMultipartBody,
  parseMultipartParts,
  parseMultipartRequest,
  restoreMultipartPayload,
} from '../../lib/mobile-v1/multipart.js'
import { createOfficialHost } from '../../lib/mobile-v1/official-host.js'
import { OFFICIAL_RPC_PATH, okResult } from '../../lib/mobile-v1/official.js'

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}

function closeServer(server) {
  server.closeAllConnections?.()
  return new Promise((resolve) => server.close(resolve))
}

test('multipart metadata null placeholders restore to ArrayBuffer views', () => {
  const bytes = Buffer.from([0, 1, 2, 250, 251, 252])
  const encoded = encodeMultipartBody({
    boundary: 'test-boundary',
    metadata: { text: 'hello', attachments: undefined },
    attachments: [
      { id: 'att-0', filename: 'blob.bin', mediaType: 'application/octet-stream', bytes },
      { part: 'second', filename: 'note.txt', mediaType: 'text/plain', bytes: Buffer.from('note') },
    ],
  })
  // Encoder emits the null placeholder table; parser restores it.
  const rawMetadata = parseMultipartParts(encoded.body, encoded.contentType)
    .find((part) => part.name === 'metadata')
  const parsedRaw = JSON.parse(rawMetadata.bytes.toString('utf8'))
  assert.equal(parsedRaw.attachments.length, 2)
  assert.equal(parsedRaw.attachments[0].metadata, null)
  assert.equal(parsedRaw.attachments[1].metadata, null)

  const restored = parseMultipartRequest(encoded.body, encoded.contentType)
  assert.equal(restored.text, 'hello')
  assert.equal(restored.attachments.length, 2)
  for (const entry of restored.attachments) {
    assert.equal(ArrayBuffer.isView(entry.metadata), true)
    assert.equal(entry.metadata.buffer instanceof ArrayBuffer, true)
  }
  assert.deepEqual([...restored.attachments[0].metadata], [...bytes])
  assert.equal(restored.attachments[0].name, 'blob.bin')
  assert.equal(restored.attachments[1].mediaType, 'text/plain')
  assert.equal(Buffer.from(restored.attachments[1].metadata).toString('utf8'), 'note')
})

test('multipart parser fails closed on missing metadata, bad placeholders and stray parts', () => {
  assert.throws(() => parseMultipartParts(Buffer.from('x'), 'text/plain'), /boundary/)
  assert.throws(() => restoreMultipartPayload({
    metadata: { attachments: [{ id: 'a', metadata: 'not-null' }] },
    parts: [{ name: 'a', contentType: 'application/octet-stream', bytes: Buffer.from('x') }],
  }), /null metadata placeholder/)
  assert.throws(() => restoreMultipartPayload({
    metadata: { attachments: [{ id: 'a', metadata: null }] },
    parts: [],
  }), /attachment part a missing/)
  assert.throws(() => restoreMultipartPayload({
    metadata: { attachments: [] },
    parts: [{ name: 'extra', contentType: 'application/octet-stream', bytes: Buffer.from('x') }],
  }), /unreferenced attachment part extra/)
  const body = Buffer.from(
    '--b\r\nContent-Disposition: form-data; name="metadata"\r\n\r\nnot-json\r\n--b--\r\n',
    'utf8',
  )
  assert.throws(() => parseMultipartRequest(body, 'multipart/form-data; boundary=b'), /metadata part must be JSON/)
})

test('official host accepts multipart byte attachments and restores ArrayBuffer views', async () => {
  let host
  const server = http.createServer(async (req, res) => {
    const handled = await host.handleHttp(req, res)
    if (!handled && !res.headersSent) {
      res.writeHead(404)
      res.end()
    }
  })
  const port = await listen(server)
  host = createOfficialHost({
    methods: {
      'session.attachment': (payload) => {
        const first = payload.attachments[0]
        const digest = createHash('sha256').update(Buffer.from(first.metadata)).digest('hex')
        return okResult({
          text: payload.text,
          isView: ArrayBuffer.isView(first.metadata),
          isArrayBuffer: first.metadata.buffer instanceof ArrayBuffer,
          digest,
          mediaType: first.mediaType,
        })
      },
    },
  })
  try {
    const bytes = Buffer.from('multipart-payload-bytes')
    const form = new FormData()
    form.append('metadata', new Blob([JSON.stringify({
      type: 'client-request',
      rpcId: 'm1',
      method: 'session.attachment',
      payload: {
        text: 'hello-from-multipart',
        attachments: [{ id: 'attachment-0', name: 'sample.txt', mediaType: 'text/plain', metadata: null }],
      },
    })], { type: 'application/json' }), 'metadata.json')
    form.append('attachment-0', new Blob([bytes], { type: 'text/plain' }), 'sample.txt')
    const response = await fetch(`http://127.0.0.1:${port}${OFFICIAL_RPC_PATH}`, {
      method: 'POST',
      body: form,
    })
    assert.equal(response.status, 200)
    const envelope = await response.json()
    assert.equal(envelope.result.ok, true)
    assert.equal(envelope.result.value.text, 'hello-from-multipart')
    assert.equal(envelope.result.value.isView, true)
    assert.equal(envelope.result.value.isArrayBuffer, true)
    assert.equal(envelope.result.value.mediaType, 'text/plain')
    assert.equal(
      envelope.result.value.digest,
      createHash('sha256').update(bytes).digest('hex'),
    )
  } finally {
    await host.close()
    await closeServer(server)
  }
})
