// 2026-12-10：新增。自动编排的运行时闭环：周期复查、去重写盘、失败退避、用户断开不被拉回。
'use strict';

/**
 * 运行时自动编排的守卫。
 *
 * 这一层以前只有一次性的决策函数（`auto-lines.test.cjs` 钉着），这里钉的是「之后怎么办」：
 *   · 复查时该写的写、不该写的（值没变 / 用户手填 / 开关关了）一个字都不落盘；
 *   · 我们自己写下的 tailnet 地址在 IP 或端口变化后要跟着改，用户手填的永远不碰；
 *   · 命名隧道只在该拉起的时候拉起，崩了重试用退避，用户按过「断开」就不再拉；
 *   · stop() 之后表停、trigger() 能立刻补一轮。
 *
 * 时钟与定时器全部注入，测试里不碰真实时间、也不起真进程。
 */

const assert = require('node:assert/strict');
const test = require('node:test');

const { createAutoOrchestrator } = require('../lib/relay/auto-orchestrator.cjs');

/** 假时钟：手动推进，到期任务按时间顺序逐个 await。 */
function makeClock(startAt = 1_700_000_000_000) {
  let time = startAt;
  let seq = 0;
  const tasks = [];
  return {
    now: () => time,
    setTimer: (fn, ms) => {
      const handle = { id: ++seq, at: time + Math.max(0, Number(ms) || 0), fn };
      tasks.push(handle);
      return handle;
    },
    clearTimer: (handle) => {
      const index = tasks.indexOf(handle);
      if (index >= 0) tasks.splice(index, 1);
    },
    /** 推进到 `ms` 之后；途中到期的任务依次执行（含它们自己排的新任务）。 */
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

/** 造一份「状态 + 写盘」的假体：写盘照真的改 state，并记录每一发的内容。 */
function makeStore(initial) {
  const state = { lanPort: 51887, autoTailnet: true, autoCloudflare: true, ...initial };
  const writes = [];
  const settings = {
    async update(patch, options) {
      writes.push({ patch: { ...patch }, options: options || {} });
      for (const [key, value] of Object.entries(patch)) state[key] = value;
      return state;
    },
  };
  return { state, writes, settings };
}

const runningTailnet = (ipv4 = '100.66.8.3') => ({ available: true, running: true, ipv4, dnsName: 'n.ts.net' });

function build(options) {
  const clock = makeClock();
  const store = makeStore(options.state || {});
  const cf = {
    startCalls: 0,
    failTimes: options.cfFailTimes || 0,
    statusValue: options.cfStatus || { configured: false, running: false, enabled: false },
    stopped: options.cfUserStopped === true,
    async start() {
      this.startCalls += 1;
      if (this.failTimes > 0) {
        this.failTimes -= 1;
        throw new Error('spawn 失败');
      }
      this.statusValue = { ...this.statusValue, enabled: true, running: true };
      return this.statusValue;
    },
    status() { return this.statusValue },
    userStopped() { return this.stopped === true },
  };
  let tailnet = options.tailnet === undefined ? runningTailnet() : options.tailnet;
  const orchestrator = createAutoOrchestrator({
    state: store.state,
    settings: store.settings,
    readTailnet: () => tailnet,
    cloudflareNamed: cf,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    intervalMs: 30_000,
    idleIntervalMs: 120_000,
    log: () => {},
  });
  return {
    clock,
    store,
    cf,
    orchestrator,
    setTailnet: (next) => { tailnet = next },
  };
}

test('首轮：Tailscale 在跑且地址为空，写直连地址并记住「这是我们写的」', async () => {
  const { store, orchestrator } = build({ state: {} });
  const snapshot = await orchestrator.start();
  assert.equal(store.state.tailnetUrl, 'http://100.66.8.3:51887');
  assert.equal(store.state.tailnetAutoUrl, 'http://100.66.8.3:51887');
  assert.equal(store.writes.length, 1);
  assert.deepEqual(store.writes[0].patch, {
    tailnetUrl: 'http://100.66.8.3:51887',
    tailnetAutoUrl: 'http://100.66.8.3:51887',
  });
  assert.deepEqual(store.writes[0].options, { notify: false }, '这两格不该惊动 sidecar 重配');
  assert.equal(snapshot.decisions.find((row) => row.line === 'tailnet').action, 'write');
  await orchestrator.stop();
});

test('第二轮同样的状态：值没变就一次盘都不落', async () => {
  const { store, clock, orchestrator } = build({ state: {} });
  await orchestrator.start();
  const before = store.writes.length;
  await clock.advance(30_000);
  assert.equal(store.writes.length, before, '没变化不该重复写盘');
  await orchestrator.stop();
});

test('IP 变了（并且是我们写的）：跟着改写', async () => {
  const { store, clock, orchestrator, setTailnet } = build({ state: {} });
  await orchestrator.start();
  setTailnet(runningTailnet('100.66.9.9'));
  await clock.advance(30_000);
  assert.equal(store.state.tailnetUrl, 'http://100.66.9.9:51887');
  assert.equal(store.state.tailnetAutoUrl, 'http://100.66.9.9:51887');
  await orchestrator.stop();
});

test('局域网端口换号：tailnet 地址立即跟上（trigger 不必等周期）', async () => {
  const { store, orchestrator } = build({ state: {} });
  await orchestrator.start();
  store.state.lanPort = 52999;
  await orchestrator.trigger();
  assert.equal(store.state.tailnetUrl, 'http://100.66.8.3:52999');
  await orchestrator.stop();
});

test('用户手填的地址（不是我们写的）：IP 变了也不碰', async () => {
  const manual = 'http://100.1.1.1:51887';
  const { store, clock, orchestrator, setTailnet } = build({ state: { tailnetUrl: manual } });
  await orchestrator.start();
  setTailnet(runningTailnet('100.66.9.9'));
  await clock.advance(30_000);
  assert.equal(store.state.tailnetUrl, manual, '用户手填的地址必须原样保留');
  assert.equal(store.writes.length, 0);
  await orchestrator.stop();
});

test('固定域名档已配：直连档一律不写', async () => {
  const { store, orchestrator } = build({ state: { tailnetServeUrl: 'https://n.ts.net' } });
  const snapshot = await orchestrator.start();
  assert.equal(store.state.tailnetUrl, undefined);
  assert.equal(snapshot.decisions.find((row) => row.line === 'tailnet').action, 'keep');
  await orchestrator.stop();
});

test('Tailscale 没在跑：不写，并如实报原因', async () => {
  const { store, orchestrator } = build({ tailnet: { available: true, running: false } });
  const snapshot = await orchestrator.start();
  assert.equal(store.writes.length, 0);
  assert.equal(snapshot.decisions.find((row) => row.line === 'tailnet').reason, 'tailscale-not-running');
  await orchestrator.stop();
});

test('命名隧道：配了没跑就拉起，跑起来之后不再重复拉', async () => {
  const { cf, store, clock, orchestrator } = build({
    state: {},
    cfStatus: { configured: true, running: false, enabled: false },
  });
  await orchestrator.start();
  assert.equal(cf.startCalls, 1, '第一轮应该拉起一次');
  assert.equal(cf.statusValue.running, true);
  await clock.advance(30_000);
  assert.equal(cf.startCalls, 1, '已经跑起来了就不许再拉');
  assert.equal(store.writes.length, 1, '只有 tailnet 那一发写盘');
  await orchestrator.stop();
});

test('用户按过「断开」：自动编排不许把它拉回来', async () => {
  const { cf, orchestrator } = build({
    state: {},
    cfStatus: { configured: true, running: false, enabled: false },
    cfUserStopped: true,
  });
  const snapshot = await orchestrator.start();
  assert.equal(cf.startCalls, 0);
  assert.equal(snapshot.decisions.find((row) => row.line === 'cloudflare-named').reason, 'user-stopped');
  await orchestrator.stop();
});

test('拉起失败要退避：退避窗口内报 backoff，过了窗口才允许再试', async () => {
  const { cf, clock, orchestrator } = build({
    state: {},
    cfStatus: { configured: true, running: false, enabled: false },
    cfFailTimes: 1,
  });
  const first = await orchestrator.start();
  assert.equal(cf.startCalls, 1);
  assert.deepEqual(first.actions, [], '失败的那一轮不算执行过动作');

  const second = await orchestrator.trigger();
  assert.equal(second.decisions.find((row) => row.line === 'cloudflare-named').reason, 'backoff');
  assert.equal(cf.startCalls, 1, '退避窗口内不许再打');

  await clock.advance(5_000);
  await orchestrator.trigger();
  assert.equal(cf.startCalls, 2, '过了 5 秒可以再试一次');
  await orchestrator.stop();
});

test('stop() 之后表停：推进时钟不再产生写盘', async () => {
  const { store, clock, orchestrator } = build({ state: {} });
  await orchestrator.start();
  const before = store.writes.length;
  await orchestrator.stop();
  await clock.advance(300_000);
  assert.equal(store.writes.length, before);
  assert.equal(clock.pending(), 0, 'stop 之后不该留下定时器');
});

test('探不到 Tailscale 时按「空闲间隔」复查，不按 30 秒', async () => {
  // 探针自己就是「这一拍跑没跑」的证据：探不到 Tailscale 时进程一个都不会起，
  // 用 startCalls 当探针会永远读到同一个数。
  let probes = 0;
  const clock = makeClock();
  const store = makeStore({});
  const cf = {
    status: () => ({ configured: true, running: true, enabled: true }),
    userStopped: () => false,
    start: async () => { throw new Error('不该被调用'); },
  };
  const orchestrator = createAutoOrchestrator({
    state: store.state,
    settings: store.settings,
    readTailnet: () => { probes += 1; return { available: false, reason: 'not-installed' }; },
    cloudflareNamed: cf,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    intervalMs: 30_000,
    idleIntervalMs: 120_000,
    log: () => {},
  });
  await orchestrator.start();
  assert.equal(probes, 1);
  await clock.advance(30_000);
  assert.equal(probes, 1, '空闲态 30 秒这一拍不该跑');
  await clock.advance(90_000);
  assert.equal(probes, 2, '满 120 秒才复查一次');
  await orchestrator.stop();
});

test('开关全关：一个地址都不写、一次进程都不起', async () => {
  const { cf, store, orchestrator } = build({
    state: { autoTailnet: false, autoCloudflare: false },
    cfStatus: { configured: true, running: false, enabled: false },
  });
  const snapshot = await orchestrator.start();
  assert.equal(store.writes.length, 0);
  assert.equal(cf.startCalls, 0);
  assert.equal(snapshot.decisions.every((row) => row.reason === 'disabled'), true);
  await orchestrator.stop();
});
