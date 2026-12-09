import test from 'node:test';
import assert from 'node:assert/strict';

import { createStatus, DEFAULT_INTERVAL_MS } from '../lib/status.js';

const tick = () => new Promise((r) => setTimeout(r, 5));

test('默认轮询间隔是 10 秒', () => {
  assert.equal(DEFAULT_INTERVAL_MS, 10000);
});

test('★ 初始状态是「未检查」：lines 为 null，不是 []', () => {
  const s = createStatus();
  const snap = s.get();
  assert.equal(snap.checked, false);
  assert.equal(snap.lines, null, '「没检查过」必须是 null');
  assert.equal(snap.offline, false);
  assert.equal(snap.at, null);
});

test('★ 检查过没问题 → lines 为 []（与 null 区分开）', async () => {
  const s = createStatus({ probe: () => [] });
  await s.check();
  const snap = s.get();
  assert.equal(snap.checked, true);
  assert.deepEqual(snap.lines, []);
  assert.equal(snap.offline, false);
  assert.ok(snap.at > 0);
});

test('探针返回问题条目 → 原样保留', async () => {
  const problems = [{ line: 'tcX', reason: 'unreachable' }];
  const s = createStatus({ probe: () => problems });
  await s.check();
  assert.deepEqual(s.get().lines, problems);
});

test('探针返回非数组 → 按空数组处理（不把 undefined 传出去）', async () => {
  const s = createStatus({ probe: () => undefined });
  await s.check();
  assert.deepEqual(s.get().lines, []);
});

test('★ 探针抛异常 → offline + reason，不外抛', async () => {
  const s = createStatus({
    probe: () => {
      throw new Error('dns fail');
    },
  });
  await s.check();
  const snap = s.get();
  assert.equal(snap.offline, true);
  assert.equal(snap.checked, true, '确实检查了，只是失败');
  assert.deepEqual(snap.lines, []);
  assert.match(snap.reason, /dns fail/);
  assert.match(s.lastError, /dns fail/);
});

test('无探针时不假装检查过', async () => {
  const s = createStatus();
  const snap = await s.check();
  assert.equal(snap.checked, false);
  assert.equal(snap.lines, null);
});

test('★ markOff 立刻上报，不等轮询', () => {
  const reports = [];
  const s = createStatus({ probe: () => [], onReport: (x) => reports.push(x) });
  s.markOff('process-exit');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].offline, true);
  assert.deepEqual(reports[0].lines, []);
  assert.equal(reports[0].reason, 'process-exit');
  assert.equal(s.running, false, 'markOff 不应该启动轮询');
});

test('★ markOff 后，在飞探针的旧结果不得把离线翻回在线', async () => {
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const s = createStatus({
    probe: async () => {
      await gate;
      return []; // 旧探针"成功"
    },
  });

  const pending = s.check();
  s.markOff('bind-failed:EADDRINUSE');
  release();
  await pending;

  const snap = s.get();
  assert.equal(snap.offline, true, '旧探针不得覆盖 markOff');
  assert.match(snap.reason, /EADDRINUSE/);
});

test('★ stop 后，在飞探针结果被丢弃（不再 emit）', async () => {
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const reports = [];
  const s = createStatus({
    probe: async () => {
      await gate;
      return [];
    },
    onReport: (x) => reports.push(x),
  });
  s.start();
  s.stop();
  const before = reports.length;
  release();
  await tick();
  await tick();
  assert.equal(reports.length, before, 'stop 后不应再上报');
});

test('探针不重叠：上一次没跑完，本轮跳过', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const s = createStatus({
    probe: async () => {
      calls += 1;
      await gate;
      return [];
    },
  });

  const first = s.check();
  const second = s.check(); // 立刻再调，应被 inFlight 挡掉
  release();
  await Promise.all([first, second]);
  assert.equal(calls, 1, 'inFlight 期间不应重复跑探针');
});

test('start 幂等、会立刻跑一次、stop 后不再跑', async () => {
  let calls = 0;
  const s = createStatus({
    intervalMs: 20,
    probe: () => {
      calls += 1;
      return [];
    },
  });

  assert.equal(s.running, false);
  assert.equal(s.start(), true);
  assert.equal(s.start(), false, '重复 start 返回 false');
  await tick();
  assert.equal(calls, 1, 'start 应立即跑一次');

  await new Promise((r) => setTimeout(r, 60));
  assert.ok(calls >= 2, `轮询应触发，实际 ${calls}`);

  assert.equal(s.stop(), true);
  assert.equal(s.stop(), false);
  const atStop = calls;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls, atStop, 'stop 后不得再触发');
});

test('onReport 抛异常不影响状态机', async () => {
  const s = createStatus({
    probe: () => [],
    onReport: () => {
      throw new Error('bad listener');
    },
  });
  await s.check();
  assert.equal(s.get().checked, true);
});

test('get 返回副本：外部改不坏内部状态', async () => {
  const s = createStatus({ probe: () => [] });
  await s.check();
  const snap = s.get();
  snap.lines.push('tampered');
  snap.checked = false;
  assert.deepEqual(s.get().lines, []);
  assert.equal(s.get().checked, true);
});
