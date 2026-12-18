import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import e2ee from '../../lib/mobile-v1/vendor/e2ee.cjs'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-mobile-v1-schedule-'))
const { apply } = await import('../../lib/mobile-v1/index.js')
const { DeviceStore } = await import('../../lib/mobile-v1/store.js')
const {
  normalizeDeliveryRecord,
  normalizeScheduleEntries,
  normalizeScheduleEntry,
  parseLimit,
  scheduleRowSessionIds,
} = await import('../../lib/mobile-v1/schedule.js')

const BASE = '/api/mobile/v1'

function mockResponse() {
  const chunks = []
  return {
    statusCode: 200,
    headers: {},
    writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers) },
    end(chunk) { if (chunk !== undefined) chunks.push(Buffer.from(chunk)) },
    body() { return Buffer.concat(chunks).toString('utf8') },
  }
}

function mockRequest({ method = 'GET', url = '/', headers = {}, body = Buffer.alloc(0) } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3090', ...headers }
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroy = () => {}
  process.nextTick(() => {
    if (body.length > 0) req.emit('data', body)
    req.emit('end')
  })
  return req
}

const devices = new Map()
function pairedDevice(scope = 'viewer') {
  if (devices.has(scope)) return devices.get(scope)
  const device = {
    deviceKey: randomBytes(32).toString('base64url'),
    keyId: randomBytes(8).toString('hex'),
    token: randomBytes(32).toString('base64url'),
  }
  new DeviceStore().create({ name: 'Pixel', keyId: device.keyId, deviceKey: device.deviceKey, credential: device.token, scope })
  devices.set(scope, device)
  return device
}

function signed(device, { method = 'GET', path, query = '', body }) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(device.deviceKey, 'base64url'))
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  const rawBodyText = body === undefined ? '' : JSON.stringify(body)
  const bodyBytes = body === undefined
    ? Buffer.alloc(0)
    : Buffer.from(JSON.stringify({ v: 2, c: e2ee.seal(keys.up, Buffer.from(rawBodyText, 'utf8'), e2ee.upAad(method, path)).toString('base64') }), 'utf8')
  const canonical = e2ee.canonicalString({ method, path, query, ts, nonce, bodyBytes })
  return {
    keys,
    ts,
    nonce,
    method,
    path: path + query,
    pathname: path,
    bodyBytes,
    request: {
      method,
      url: `${path}${query}`,
      headers: {
        'content-length': String(bodyBytes.length),
        'x-dsh-key-id': device.keyId,
        'x-dsh-ts': String(ts),
        'x-dsh-nonce': nonce,
        'x-dsh-sig': e2ee.sign(keys.sig, canonical),
        'x-dsh-device-credential': device.token,
      },
      body: bodyBytes,
    },
  }
}

function openResponse(sig, response) {
  const envelope = JSON.parse(response.body())
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  const aadPath = sig.pathname ?? sig.path
  return JSON.parse(e2ee.open(sig.keys.down, sealed, e2ee.downAad(sig.method, aadPath, sig.ts, sig.nonce)).toString('utf8'))
}

function context(services) {
  const routes = []
  const ctx = {
    get(name) { return services[name] ?? null },
    effect(factory) { return factory() },
    on() { return true },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    webServer: {
      port: 3090,
      host: '127.0.0.1',
      register(route) { routes.push(route); return () => {} },
      registerUpgrade() { return () => {} },
    },
  }
  return { ctx, routes }
}

async function callRoute(routes, path, query = '') {
  return callSigned(routes, path, { scope: 'viewer', method: 'GET', query })
}

async function callSigned(routes, path, { scope = 'admin', method = 'POST', query = '', body } = {}) {
  const route = routes.find((item) => item.path === `${BASE}${path}`)
  assert.ok(route, `missing route ${path}`)
  const sig = signed(pairedDevice(scope), { method, path: `${BASE}${path}`, query, body })
  const res = mockResponse()
  await route.handler(mockRequest({
    method,
    url: sig.request.url,
    headers: sig.request.headers,
    body: sig.bodyBytes,
  }), res)
  if (res.statusCode >= 400) return { status: res.statusCode, error: JSON.parse(res.body()) }
  return { status: res.statusCode, body: openResponse(sig, res) }
}

const SAMPLE = [
  {
    id: 'task-1',
    kind: 'cron',
    title: 'Daily report',
    prompt: 'summarize',
    status: 'active',
    sessionId: 's1',
    expression: '0 9 * * *',
    timeZone: 'Asia/Shanghai',
    scheduledAt: '2026-12-18T01:00:00Z',
    updatedAt: '2026-12-17T00:00:00Z',
  },
  {
    id: 'task-2',
    kind: 'rrule',
    title: 'Weekly review',
    prompt: 'review',
    status: 'paused',
    target: { kind: 'new', create: { cwd: '/work' } },
    rrule: 'DTSTART;TZID=Europe/Berlin:20261218T090000\nRRULE:FREQ=WEEKLY',
    involvedSessionIds: ['s1', 's2'],
  },
  {
    id: 'task-3',
    kind: 'daily',
    title: '',
    prompt: '',
    status: 'active',
    sessionId: 's1',
    target: { kind: 'session' },
  },
]

test('normalizeScheduleEntry keeps kind-specific fields and target metadata', () => {
  const cron = normalizeScheduleEntry(SAMPLE[0], undefined, undefined)
  assert.equal(cron.id, 'task-1')
  assert.equal(cron.state, 'active')
  assert.equal(cron.expression, '0 9 * * *')
  assert.equal(cron.timeZone, 'Asia/Shanghai')
  assert.equal(cron.sessionId, 's1')

  const rrule = normalizeScheduleEntry(SAMPLE[1], undefined, undefined)
  assert.equal(rrule.state, 'inactive')
  assert.equal(rrule.status, 'paused')
  assert.equal(rrule.timeZone, 'Europe/Berlin')
  assert.deepEqual(rrule.target, { kind: 'new', create: { cwd: '/work' } })
  assert.deepEqual(scheduleRowSessionIds(rrule), ['s1', 's2'])
  assert.equal(rrule.expression, undefined)
  assert.equal(rrule.time, undefined)
})

test('normalizeScheduleEntries drops malformed rows and removes duplicate ids', () => {
  const records = normalizeScheduleEntries([
    SAMPLE[0],
    { ...SAMPLE[0], title: 'duplicate' },
    { id: '', kind: 'at', title: 'x', sessionId: 's1' },
    { id: 'bad-kind', kind: 'unknown', title: 'x', sessionId: 's1' },
    null,
  ], undefined, undefined)
  assert.equal(records.length, 1)
  assert.equal(records[0].title, 'Daily report')
  assert.deepEqual(normalizeScheduleEntries({ records: [SAMPLE[0]] }).map((item) => item.id), ['task-1'])
})

test('normalizeDeliveryRecord and parseLimit enforce bounded paging fields', () => {
  assert.deepEqual(normalizeDeliveryRecord({
    messageId: 'm1',
    scheduledAt: ' 2026-12-17T01:00:00Z ',
    deliveredAt: '2026-12-17T01:00:02Z',
    prompt: 'hello',
  }), {
    messageId: 'm1',
    scheduledAt: '2026-12-17T01:00:00Z',
    deliveredAt: '2026-12-17T01:00:02Z',
    prompt: 'hello',
  })
  assert.equal(normalizeDeliveryRecord({ messageId: '' }), null)
  assert.equal(parseLimit(null), 20)
  assert.equal(parseLimit('100'), 100)
  assert.equal(parseLimit('0'), 0)
  assert.equal(parseLimit('101'), 0)
  assert.equal(parseLimit('1.5'), 0)
})

test('schedule catalog/list routes return normalized viewer data', async () => {
  const { ctx, routes } = context({ schedule: { catalog: async () => SAMPLE } })
  apply(ctx, { instanceId: 'sched1', discovery: { enabled: false }, rtc: { enabled: false } })

  const catalog = await callRoute(routes, '/schedule/catalog')
  assert.equal(catalog.status, 200)
  assert.equal(catalog.body.ok, true)
  assert.deepEqual(catalog.body.records.map((item) => item.id), ['task-1', 'task-2'])
  assert.equal(typeof catalog.body.serverNow, 'number')

  const list = await callRoute(routes, '/schedule/list', '?sessionId=s1')
  assert.equal(list.status, 200)
  assert.deepEqual(list.body.records.map((item) => item.id), ['task-1', 'task-2'])

  const brief = await callRoute(routes, '/schedule/list', '?sessionId=s1&brief=1')
  assert.equal(brief.status, 200)
  assert.equal(brief.body.brief, true)
  assert.equal(brief.body.count, 1)
  assert.equal(brief.body.firstTaskId, 'task-1')

  const missing = await callRoute(routes, '/schedule/list')
  assert.equal(missing.status, 400)
  assert.equal(missing.error.error.code, 'invalid-argument')
})

test('schedule view/history routes prefer the pinned Host service methods', async () => {
  const historyCalls = []
  const { ctx, routes } = context({
    schedule: {
      catalog: async () => SAMPLE,
      view: async ({ id }) => id === 'task-1' ? SAMPLE[0] : { id, code: 'schedule_not_found' },
      remoteHistory: async (payload) => {
        historyCalls.push(payload)
        return {
          id: payload.id,
          records: [
            { messageId: 'm1', scheduledAt: '2026-12-17T01:00:00Z', deliveredAt: '2026-12-17T01:00:02Z' },
            { messageId: '' },
          ],
          earlierRecordsUnavailable: true,
          retention: { days: 7, records: 100 },
          nextBefore: 'm1',
        }
      },
    },
  })
  apply(ctx, { instanceId: 'sched2', discovery: { enabled: false }, rtc: { enabled: false } })

  const view = await callRoute(routes, '/schedule/view', '?id=task-1')
  assert.equal(view.status, 200)
  assert.equal(view.body.record.id, 'task-1')

  const missing = await callRoute(routes, '/schedule/view', '?id=nope')
  assert.equal(missing.status, 404)
  assert.equal(missing.error.error.code, 'schedule_not_found')

  const history = await callRoute(routes, '/schedule/history', '?id=task-1&sessionId=s1&limit=5&before=m0')
  assert.equal(history.status, 200)
  assert.deepEqual(historyCalls, [{ id: 'task-1', limit: 5, before: 'm0' }])
  assert.deepEqual(history.body.records.map((item) => item.messageId), ['m1'])
  assert.equal(history.body.earlierRecordsUnavailable, true)
  assert.deepEqual(history.body.retention, { days: 7, records: 100 })
  assert.equal(history.body.nextBefore, 'm1')

  const badLimit = await callRoute(routes, '/schedule/history', '?id=task-1&limit=0')
  assert.equal(badLimit.status, 400)
})

test('schedule routes answer 503 schedule-unavailable without the Host service', async () => {
  const { ctx, routes } = context({})
  apply(ctx, { instanceId: 'sched3', discovery: { enabled: false }, rtc: { enabled: false } })
  const catalog = await callRoute(routes, '/schedule/catalog')
  assert.equal(catalog.status, 503)
  assert.equal(catalog.error.error.code, 'schedule-unavailable')
  const view = await callRoute(routes, '/schedule/view', '?id=x')
  assert.equal(view.status, 503)
  const history = await callRoute(routes, '/schedule/history', '?id=x')
  assert.equal(history.status, 503)
})

test('schedule mutations validate payloads and forward pinned Host write shapes', async () => {
  const calls = []
  const { ctx, routes } = context({
    schedule: {
      catalog: async () => SAMPLE,
      remoteCreate: async (request) => {
        calls.push(['remoteCreate', request])
        return { ...SAMPLE[0], id: 'task-new', title: request.title, prompt: request.prompt }
      },
      remoteEdit: async (request) => {
        calls.push(['remoteEdit', request])
        if (request.action === 'delete') return { id: request.id, deleted: true }
        return { ...SAMPLE[0], ...request.patch }
      },
      run: async (request) => {
        calls.push(['run', request])
        if (request.id === 'pending') return { code: 'schedule_execution_pending' }
        return SAMPLE[0]
      },
    },
  })
  apply(ctx, { instanceId: 'sched4', discovery: { enabled: false }, rtc: { enabled: false } })

  const create = await callSigned(routes, '/schedule/create', {
    body: {
      title: 'New task',
      prompt: 'run later',
      timing: { kind: 'daily', daily: { time: '09:00', time_zone: 'Asia/Shanghai' } },
      sessionId: 's1',
    },
  })
  assert.equal(create.status, 200, JSON.stringify(create))
  assert.equal(create.body.record.id, 'task-new')
  assert.deepEqual(calls[0], ['remoteCreate', {
    title: 'New task',
    prompt: 'run later',
    timing: { kind: 'daily', daily: { time: '09:00', time_zone: 'Asia/Shanghai' } },
    target: { kind: 'session', sessionId: 's1' },
  }])

  const badTiming = await callSigned(routes, '/schedule/create', {
    body: { title: 'bad', prompt: 'x', timing: { kind: 'daily', daily: { time: '', time_zone: 'UTC' } } },
  })
  assert.equal(badTiming.status, 400)

  const viewerCreate = await callSigned(routes, '/schedule/create', {
    scope: 'operator',
    body: { title: 'x', prompt: 'y', timing: { kind: 'after', after_seconds: 5 } },
  })
  assert.equal(viewerCreate.status, 403)
  assert.equal(viewerCreate.error.error.code, 'scope-denied')

  const update = await callSigned(routes, '/schedule/update', {
    body: { id: 'task-1', patch: { active: false }, expectedUpdatedAt: '2026-12-17T00:00:00Z' },
  })
  assert.equal(update.status, 200)
  assert.deepEqual(calls.at(-1), ['remoteEdit', {
    id: 'task-1',
    action: 'update',
    patch: { active: false },
    expectedUpdatedAt: '2026-12-17T00:00:00Z',
  }])

  const pause = await callSigned(routes, '/schedule/pause', { body: { id: 'task-1' } })
  assert.equal(pause.status, 200)
  assert.equal(calls.at(-1)[1].patch.active, false)

  const resume = await callSigned(routes, '/schedule/resume', { body: { id: 'task-1' } })
  assert.equal(resume.status, 200)
  assert.equal(calls.at(-1)[1].patch.active, true)

  const run = await callSigned(routes, '/schedule/run', { body: { id: 'task-1' } })
  assert.equal(run.status, 200)
  assert.equal(run.body.ran, true)
  const pending = await callSigned(routes, '/schedule/run', { body: { id: 'pending' } })
  assert.equal(pending.status, 200)
  assert.equal(pending.body.ran, false)
  assert.equal(pending.body.code, 'schedule_execution_pending')

  const removed = await callSigned(routes, '/schedule/delete', { body: { id: 'task-1' } })
  assert.equal(removed.status, 200)
  assert.equal(removed.body.deleted, true)
  assert.deepEqual(calls.at(-1), ['remoteEdit', { id: 'task-1', action: 'delete' }])

  const badPatch = await callSigned(routes, '/schedule/update', {
    body: { id: 'task-1', patch: { timing: { kind: 'cron' } } },
  })
  assert.equal(badPatch.status, 400)

  const getOnWrite = await callSigned(routes, '/schedule/run', { method: 'GET' })
  assert.equal(getOnWrite.status, 405)
})
