// 2026-12-10：局域网零接触配对——手机自己生成票据、登记一次，电脑侧策略放行即配对，不用扫码。
'use strict'

/**
 * 零接触配对的三段：
 *
 *   1. 发现：mDNS TXT 带电脑名与 `zt` 标记（实例号仍不上广播）；
 *   2. 登记：`POST /__lan_pair_claim` 把手机自生成的票据按来源地址挂进内存，放行由 onApprove 决定；
 *   3. 配对：`POST /__lan_pair` 用同一张票据解 `sealed`，成功即消费登记。
 *
 * 票据**不回传**：链路上没有加密，回传等于把配对齐匙发给同一 Wi-Fi 下旁观的人。所以这里
 * 断言登记回包里没有票据，并断言「没登记过的票据配不上」「配过一次的登记配不了第二次」。
 *
 * 登记只认局域网来源：回环（专属入口 / 第三方穿透）没有地址区分度，一律 404。
 */

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { test } = require('node:test')

// 必须在 require lan-proxy（它依赖凭据库）之前指向临时文件，别污染真实凭据库。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lan-claim-'))
process.env.DEVICE_CREDENTIALS_FILE = path.join(tmp, 'relay-device-credentials.json')

const { createLanDiscovery } = require('../lib/relay/lan-discovery.cjs')
const { createPairClaims, DEFAULT_TTL_MS, TICKET_RE } = require('../lib/relay/pair-claims.cjs')
const { createLanProxy } = require('../lib/relay/lan-proxy.js')
const e2ee = require('../lib/shared/e2ee.js')

const INSTANCE = 'lanclaim1'
const SECRET = 'lan-claim-secret-0123456789'
const NEW_TICKET = crypto.randomBytes(32).toString('base64url')
const TICKET2 = crypto.randomBytes(32).toString('base64url')

const freshTicket = () => crypto.randomBytes(32).toString('base64url')

/* ── 1. 发现名片 ─────────────────────────────────────────────── */

function publishWith(displayName) {
  let options
  const service = new EventEmitter(); service.stop = done => done()
  const discovery = createLanDiscovery({
    instanceId: INSTANCE,
    displayName,
    makeBonjour: () => ({ publish: value => { options = value; queueMicrotask(() => service.emit('up')); return service; }, destroy() {} }),
  })
  return discovery.publish(18787).then(ok => ({ ok, options, discovery }))
}

test('发现名片带电脑名与零接触标记，实例号仍不上广播', async () => {
  const { ok, options, discovery } = await publishWith('我的 电脑')
  try {
    assert.equal(ok, true)
    assert.equal(options.txt.n, '我的 电脑')
    assert.equal(options.txt.zt, '1')
    assert.equal(options.txt.v, '1')
    assert.notEqual(options.txt.id, INSTANCE)
    assert.equal(options.txt.n.includes(INSTANCE), false)
  } finally { await discovery.stop() }
});

test('电脑名折空白、按字节截断，空名整段不发', async () => {
  const spaced = await publishWith('  DESKTOP   开发机  ')
  try { assert.equal(spaced.options.txt.n, 'DESKTOP 开发机') } finally { await spaced.discovery.stop() }
  const empty = await publishWith('   ')
  try { assert.equal('n' in empty.options.txt, false, '取不到名字就不发，手机退回默认称呼') } finally { await empty.discovery.stop() }
  const long = await publishWith('x'.repeat(100))
  try { assert.equal(Buffer.byteLength(long.options.txt.n, 'utf8') <= 63, true) } finally { await long.discovery.stop() }
});

/* ── 2. 登记表 ───────────────────────────────────────────────── */

test('登记：票据形状不对不落表，同一来源地址只留最新一条', () => {
  const claims = createPairClaims()
  assert.equal(claims.register({ ticket: 'short', ip: '10.0.0.2' }), null)
  assert.equal(claims.size(), 0)
  const first = claims.register({ ticket: NEW_TICKET, ip: '10.0.0.2', device: { name: '旧手机' } })
  assert.ok(first && first.claimId && first.expiresIn === DEFAULT_TTL_MS / 1000)
  claims.register({ ticket: TICKET2, ip: '10.0.0.2', device: { name: '新手机' } })
  const alive = claims.forIp('10.0.0.2')
  assert.equal(alive.length, 1, '同一个地址重试不该堆一屏')
  assert.equal(alive[0].ticket, TICKET2)
  assert.equal(claims.forIp('10.0.0.3').length, 0, '别的地址看不到这条登记')
});

test('登记：到期即失效，消费后立刻不可用', () => {
  let clock = 1_000;
  const claims = createPairClaims({ now: () => clock, ttlMs: 60_000 })
  claims.register({ ticket: NEW_TICKET, ip: '10.0.0.2' })
  clock += 59_999
  assert.equal(claims.forIp('10.0.0.2').length, 1)
  clock += 1
  assert.equal(claims.forIp('10.0.0.2').length, 0, '过期的登记自己消失')
  claims.register({ ticket: TICKET2, ip: '10.0.0.2' })
  claims.consume(TICKET2)
  assert.equal(claims.size(), 0)
});

test('登记：表满挤掉最早到期的那条，不拒绝新登记', () => {
  const claims = createPairClaims({ max: 2 })
  claims.register({ ticket: freshTicket(), ip: 'a' })
  claims.register({ ticket: freshTicket(), ip: 'b' })
  const newest = freshTicket()
  claims.register({ ticket: newest, ip: 'c' })
  assert.equal(claims.size(), 2)
  assert.equal(claims.forIp('c')[0].ticket, newest)
});

test('票据口径与二维码一致：32 字节 base64url', () => {
  assert.equal(TICKET_RE.test(crypto.randomBytes(32).toString('base64url')), true)
  assert.equal(TICKET_RE.test(crypto.randomBytes(31).toString('base64url')), false)
});

/* ── 3. 真实代理端到端 ───────────────────────────────────────── */

/** 本机的非回环 IPv4：零接触只认局域网来源，测试必须从它进来。没有就跳过（CI 容器里可能没有）。 */
function lanIPv4() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) {
      const family = item.family
      if ((family === 'IPv4' || family === 4) && !item.internal) return item.address
    }
  }
  return ''
}

function request(port, { host = '127.0.0.1', localAddress, method = 'GET', path: p, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const options = { host, port, method, path: p, headers }
    if (localAddress) options.localAddress = localAddress
    const req = http.request(options, (res) => {
      let data = ''
      res.on('data', (chunk) => { data += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }))
    })
    req.setTimeout(5000, () => req.destroy(Object.assign(new Error('request timeout'), { code: 'ETIMEDOUT' })))
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

const pairKeyOf = (ticket) => e2ee.derivePairKey(Buffer.from(ticket, 'base64url'), INSTANCE)

function sealedBody(ticket) {
  const sealed = e2ee.seal(pairKeyOf(ticket), Buffer.from(JSON.stringify({
    deviceKey: crypto.randomBytes(32).toString('base64url'),
    keyId: crypto.randomBytes(8).toString('hex'),
    device: { name: '测试手机', platform: 'android' },
  }), 'utf8'), e2ee.pairAad(INSTANCE))
  return { instanceId: INSTANCE, sealed: sealed.toString('base64') }
}

function startUpstream() {
  const server = http.createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, upstream: true, path: req.url }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

async function startProxy(upstreamPort, extra = {}) {
  const logs = []
  const issued = []
  const proxy = createLanProxy({
    lanPort: 0,
    instanceId: INSTANCE,
    lanSecret: SECRET,
    upstreamPort,
    // 面板二维码那张票据留空：这条用例里唯一能配上的路径就是零接触登记。
    pairingTicket: '',
    hostName: '测试电脑',
    onLog: (...args) => logs.push(args.join(' ')),
    onApprove: async () => ({ approved: true, platform: 'win32' }),
    issueCredential: async (device) => {
      const credential = `cred_${issued.length}_${crypto.randomBytes(8).toString('hex')}`
      issued.push({ device, credential })
      return { credential, deviceId: `dev${issued.length}`, permissions: ['chat'], expiresAt: Date.now() + 86400_000 }
    },
    ...extra,
  })
  await proxy.start()
  return { proxy, logs, issued, port: proxy.port() }
}

const claimBody = (ticket, device = { name: '测试手机', platform: 'android' }) =>
  JSON.stringify({ proto: 2, ticket, device })

test('零接触：登记 → 用同一张票配对 → 登记被消费', async (t) => {
  const source = lanIPv4()
  if (!source) { t.skip('本机没有非回环 IPv4'); return }
  const upstream = await startUpstream()
  const { proxy, issued, port } = await startProxy(upstream.port)
  try {
    const ticket = freshTicket()
    const claim = await request(port, {
      host: source, localAddress: source, method: 'POST', path: '/__lan_pair_claim',
      headers: { 'content-type': 'application/json' }, body: claimBody(ticket),
    })
    assert.equal(claim.status, 200, claim.body)
    const claimed = JSON.parse(claim.body)
    assert.equal(claimed.ok, true)
    assert.equal(claimed.proto, 2)
    assert.equal(claimed.instanceId, INSTANCE)
    assert.equal(claimed.name, '测试电脑')
    assert.equal(claimed.hostPlatform, 'win32')
    assert.equal(JSON.stringify(claimed).includes(ticket), false, '票据不回传：链路上看不到第二份')

    const paired = await request(port, {
      host: source, localAddress: source, method: 'POST', path: '/__lan_pair',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(sealedBody(ticket)),
    })
    assert.equal(paired.status, 200, paired.body)
    const envelope = JSON.parse(paired.body)
    assert.equal(typeof envelope.sealed, 'string', '配对回包必须是密文')
    const opened = JSON.parse(e2ee.open(pairKeyOf(ticket), Buffer.from(envelope.sealed, 'base64'), e2ee.pairAad(INSTANCE)).toString('utf8'))
    assert.equal(opened.ok, true)
    assert.equal(opened.instanceId, INSTANCE)
    assert.equal(opened.token, opened.deviceCredential)
    assert.equal(issued.length, 1, '凭据由注入的签发通道签出')
    assert.equal(issued[0].device.ip, source)

    const replay = await request(port, {
      host: source, localAddress: source, method: 'POST', path: '/__lan_pair',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(sealedBody(ticket)),
    })
    assert.equal(replay.status, 401, '配过一次的登记不能配第二次')
    assert.deepEqual(JSON.parse(replay.body), { ok: false, error: '配对码错误或桌面端已拒绝' })
  } finally {
    await proxy.stop()
    await new Promise((resolve) => upstream.server.close(resolve))
  }
});

test('零接触：没登记过的票据配不上；电脑侧拒绝的登记与配对失败同形', async (t) => {
  const source = lanIPv4()
  if (!source) { t.skip('本机没有非回环 IPv4'); return }
  const upstream = await startUpstream()
  let approve = true
  const { proxy, port } = await startProxy(upstream.port, { onApprove: async () => ({ approved: approve }) })
  try {
    const unclaimed = await request(port, {
      host: source, localAddress: source, method: 'POST', path: '/__lan_pair',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(sealedBody(freshTicket())),
    })
    assert.equal(unclaimed.status, 401, '没登记就是没资格')

    approve = false
    const denied = await request(port, {
      host: source, localAddress: source, method: 'POST', path: '/__lan_pair_claim',
      headers: { 'content-type': 'application/json' }, body: claimBody(freshTicket()),
    })
    assert.equal(denied.status, 401)
    assert.deepEqual(JSON.parse(denied.body), { ok: false, error: '配对码错误或桌面端已拒绝' }, '被拒不能透露策略细节')
  } finally {
    await proxy.stop()
    await new Promise((resolve) => upstream.server.close(resolve))
  }
});

test('零接触：只认局域网来源，回环登记一律 404', async () => {
  const upstream = await startUpstream()
  const { proxy, port } = await startProxy(upstream.port)
  try {
    const out = await request(port, {
      host: '127.0.0.1', method: 'POST', path: '/__lan_pair_claim',
      headers: { 'content-type': 'application/json' }, body: claimBody(freshTicket()),
    })
    assert.equal(out.status, 404)
    assert.deepEqual(JSON.parse(out.body), { ok: false })
  } finally {
    await proxy.stop()
    await new Promise((resolve) => upstream.server.close(resolve))
  }
});

test('零接触：请求体校验（非 v2 / 票据形状 / 非 POST）', async (t) => {
  const source = lanIPv4()
  if (!source) { t.skip('本机没有非回环 IPv4'); return }
  const upstream = await startUpstream()
  const { proxy, port } = await startProxy(upstream.port)
  const post = (body) => request(port, {
    host: source, localAddress: source, method: 'POST', path: '/__lan_pair_claim',
    headers: { 'content-type': 'application/json' }, body,
  })
  try {
    const legacy = await post(JSON.stringify({ ticket: freshTicket(), device: {} }))
    assert.equal(legacy.status, 400)
    assert.equal(JSON.parse(legacy.body).code, 'e2ee-required')

    const bad = await post(claimBody('not-a-ticket'))
    assert.equal(bad.status, 400)
    assert.equal(JSON.parse(bad.body).code, 'claim-ticket-invalid')

    const wrongMethod = await request(port, { host: source, localAddress: source, path: '/__lan_pair_claim' })
    assert.equal(wrongMethod.status, 405)
  } finally {
    await proxy.stop()
    await new Promise((resolve) => upstream.server.close(resolve))
  }
});
