// 2026-12-10：新增。线路健康度：连续失败沉底、恢复回正、顺序本身不动。
'use strict';

/**
 * 线路健康度与排序的守卫。
 *
 * 关键不是「能不能探测」，而是**顺序语义**：手机侧依赖的厂商优先级不许被健康度打乱，
 * 只有确认死掉的那几条整体挪到最后。这里钉住这一点，也钉住「未知不算坏」——
 * 没探过的线路必须保持原位，否则刚启动就会把还没探的线路全排到后面。
 */

const assert = require('node:assert/strict');
const test = require('node:test');

const { createLineHealth, probeTargetOf, defaultProbe } = require('../lib/relay/line-health.cjs');
const { providerLinesOf, setLineHealthProvider } = require('../lib/relay/provider-lines.cjs');

/** 假时钟 + 假探测：`ok` 表决定每条地址这一轮通不通。 */
function makeHarness(options = {}) {
  let time = 1_700_000_000_000;
  let seq = 0;
  const tasks = [];
  const calls = [];
  const verdicts = new Map(Object.entries(options.verdicts || {}));
  const health = createLineHealth({
    now: () => time,
    probe: async (url, transport) => {
      calls.push({ url, transport, at: time });
      const ok = verdicts.get(url) !== false;
      return { ok, latencyMs: ok ? 30 : 0, detail: ok ? 'HTTP 200' : 'ECONNREFUSED' };
    },
    log: () => {},
    intervalMs: options.intervalMs || 60_000,
    setTimer: (fn, ms) => { const handle = { id: ++seq, at: time + ms, fn }; tasks.push(handle); return handle; },
    clearTimer: (handle) => { const index = tasks.indexOf(handle); if (index >= 0) tasks.splice(index, 1); },
  });
  return {
    health,
    calls,
    verdicts,
    now: () => time,
    async advance(ms) {
      const target = time + ms;
      for (;;) {
        const due = tasks.filter((task) => task.at <= target).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        tasks.splice(tasks.indexOf(due), 1);
        time = Math.max(time, due.at);
        await due.fn();
      }
      time = target;
    },
    pending: () => tasks.length,
  };
}

const A = { url: 'https://a.example.com', name: 'A', transport: 'http' };
const B = { url: 'https://b.example.com', name: 'B', transport: 'http' };
const C = { url: '1.2.3.4:6000', name: 'C', transport: 'tcp' };

test('探测目标：http(s) / 裸 TCP / 带 scheme 的 TCP 都能认出来', () => {
  assert.deepEqual(probeTargetOf('https://x.example.com/a/b'), { kind: 'https', host: 'x.example.com', port: 443 });
  assert.deepEqual(probeTargetOf('http://x.example.com:8080'), { kind: 'http', host: 'x.example.com', port: 8080 });
  assert.deepEqual(probeTargetOf('1.2.3.4:6000', 'tcp'), { kind: 'tcp', host: '1.2.3.4', port: 6000, transport: 'tcp' });
  assert.deepEqual(probeTargetOf('[::1]:443'), { kind: 'tcp', host: '::1', port: 443, transport: 'tcp' });
  assert.equal(probeTargetOf(''), null);
  assert.equal(probeTargetOf('没有端口'), null);
});

test('未知不算坏：没探过的线路保持原位，顺序一个字不动', () => {
  const { health } = makeHarness();
  assert.deepEqual(health.order([A, B, C]).map((line) => line.name), ['A', 'B', 'C']);
});

test('连续失败到阈值才沉底：一到两次抖动不许把线路挪走', async () => {
  const { health, verdicts } = makeHarness();
  verdicts.set(A.url, false);
  await health.check(A);
  await health.check(A);
  assert.equal(health.isDown(A.url), false, '两次失败还不算坏');
  await health.check(A);
  assert.equal(health.isDown(A.url), true, '三次连续失败才沉底');
  assert.deepEqual(health.order([A, B, C]).map((line) => line.name), ['B', 'C', 'A']);
});

test('恢复后自动回正，且失败计数清零', async () => {
  const { health, verdicts } = makeHarness();
  verdicts.set(A.url, false);
  for (let i = 0; i < 3; i += 1) await health.check(A);
  assert.equal(health.isDown(A.url), true);
  verdicts.set(A.url, true);
  await health.check(A);
  assert.equal(health.isDown(A.url), false);
  assert.equal(health.recordOf(A.url).fails, 0);
  assert.deepEqual(health.order([A, B, C]).map((line) => line.name), ['A', 'B', 'C']);
});

test('沉底的线路内部也保持原顺序（不是按延迟乱排）', async () => {
  const { health, verdicts } = makeHarness();
  verdicts.set(A.url, false);
  verdicts.set(C.url, false);
  for (let i = 0; i < 3; i += 1) {
    await health.check(A);
    await health.check(C);
  }
  assert.deepEqual(health.order([A, B, C]).map((line) => line.name), ['B', 'A', 'C']);
});

test('巡检：到期才探，没到期的线路不重复拨号', async () => {
  const { health, calls, advance } = makeHarness();
  await health.start(() => [A, B]);
  assert.equal(calls.length, 2, '挂载即探一轮');
  await advance(30_000);
  assert.equal(calls.length, 2, '没到期不该再探');
  await advance(30_000);
  assert.equal(calls.length, 4, '满 60 秒再探一轮');
  health.stop();
  assert.equal(health.snapshot()[A.url].ok, true);
});

test('线路消失后账目被清掉，不给下次复活留幽灵', async () => {
  const { health } = makeHarness();
  let lines = [A, B];
  await health.start(() => lines);
  assert.ok(health.snapshot()[B.url]);
  lines = [A];
  await health.sweep();
  assert.equal(health.snapshot()[B.url], undefined);
});

test('provider-lines 出口接上健康度：沉底的线路挪到最后，没注册钩子时顺序原样', async () => {
  const state = {
    zeroNewsUrl: 'https://zero.example.com',
    frpUrl: 'frp.example.com:7000',
    tailnetUrl: 'http://100.66.8.3:51887',
  };
  const base = providerLinesOf(state).map((line) => line.name);
  assert.deepEqual(base, ['ZeroNews', 'FRP', 'Tailscale'], '没注册钩子时是配置顺序');

  const { health, verdicts } = makeHarness();
  verdicts.set('https://zero.example.com', false);
  for (let i = 0; i < 3; i += 1) await health.check({ url: 'https://zero.example.com', transport: 'http' });
  setLineHealthProvider((lines) => health.order(lines));
  try {
    const ordered = providerLinesOf(state).map((line) => line.name);
    assert.deepEqual(ordered, ['FRP', 'Tailscale', 'ZeroNews'], '死掉的那条沉底，其余顺序不动');
  } finally {
    setLineHealthProvider(null);
  }
  assert.deepEqual(providerLinesOf(state).map((line) => line.name), base, '摘掉钩子后回到原顺序');
});

test('默认探测器对不可解析地址给「不通」，不抛异常', async () => {
  const result = await defaultProbe('不是地址', 'http', 200);
  assert.equal(result.ok, false);
});
