/**
 * 生命周期回归：资源清理必须走 cordis 的 `ctx.effect`。
 *
 * 背景：曾经用 `ctx.on('dispose', ...)`，但当前 Cordis 只 emit `internal/*` 事件，
 * 根本没有 'dispose' —— 清理从不执行，HMR 之后新旧实例抢 3082。
 * 这条测试用 mock ctx 直接断言：apply 必须把清理交给 effect，且调用后单例真的释放。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { apply, _current, _resetForTest } from '../lib/index.js';

test('apply 用 ctx.effect 注册清理，dispose 释放单例且不再用 ctx.on', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-lifecycle-'));
  const prevHome = process.env.HOME;
  process.env.HOME = tmp; // os.homedir() 在 apply 内才读，隔离掉真 ~/.dsh

  try {
    _resetForTest();

    let disposer = null;
    let onCalled = false;
    const ctx = {
      logger: { info() {}, warn() {} },
      effect: (fn) => {
        disposer = fn(); // execute 立即跑，返回值就是 disposer
        return () => {};
      },
      on: () => {
        onCalled = true;
      },
    };

    apply(ctx, {
      proxyPort: 0, // 让 OS 选空闲端口，不碰 3082
      tailcatEnabled: false,
      sseKeepalive: false,
      stateDirName: 'dsh-outer-link-lifecycle-test',
    });

    assert.equal(typeof disposer, 'function', '★ apply 必须通过 ctx.effect 交出清理函数');
    assert.equal(onCalled, false, '不该再用 ctx.on 注册清理（Cordis 没有 dispose 事件）');
    assert.ok(_current(), 'apply 后单例应存在');

    // 让异步的 proxy.start() 落地，再模拟框架卸载
    await new Promise((r) => setTimeout(r, 200));

    const p = disposer();
    assert.ok(p && typeof p.then === 'function', 'dispose 应返回 Promise，让框架等到端口真正关掉');
    await p;

    assert.equal(_current(), null, '★ dispose 后单例必须释放（否则 HMR 会抢端口）');

    // 再 apply 一次：释放干净的话应当能重新建立
    let disposer2 = null;
    apply(
      {
        ...ctx,
        effect: (fn) => {
          disposer2 = fn();
          return () => {};
        },
      },
      {
        proxyPort: 0,
        tailcatEnabled: false,
        sseKeepalive: false,
        stateDirName: 'dsh-outer-link-lifecycle-test',
      },
    );
    assert.ok(_current(), 'dispose 之后应能重新 apply');
    await new Promise((r) => setTimeout(r, 150));
    await disposer2();
    _resetForTest();
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    _resetForTest();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('上游默认跟随 ctx.webServer：宿主换端口，代理跟着换（不再写死 3080）', async () => {
  const http = await import('node:http');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-upstream-'));
  const prevHome = process.env.HOME;
  process.env.HOME = tmp;

  const listen = (body) =>
    new Promise((resolve) => {
      const s = http.createServer((_req, res) => res.end(body));
      s.listen(0, '127.0.0.1', () => resolve(s));
    });
  const get = (port, p) =>
    new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: p }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          body += c;
        });
        res.on('end', () => resolve(body));
      });
      req.on('error', reject);
    });

  const upA = await listen('A');
  const upB = await listen('B');

  try {
    _resetForTest();
    let disposer = null;
    let ctx = null;
    ctx = {
      logger: { info() {}, warn() {} },
      webServer: { host: '127.0.0.1', port: upA.address().port },
      effect: (fn) => {
        disposer = fn();
        return () => {};
      },
    };

    apply(ctx, {
      proxyPort: 0,
      targetPort: 0,
      targetHost: '',
      authEnabled: false,
      tailcatEnabled: false,
      sseKeepalive: false,
      stateDirName: 'dsh-outer-link-upstream-test',
    });
    assert.ok(_current(), 'apply 后单例应存在');
    const r = await _current().proxy.start();
    assert.equal(r.ok, true);
    assert.equal(_current().proxy.resolveTargetPort(), upA.address().port, '默认应跟随 webServer.port');
    assert.equal(await get(r.port, '/'), 'A');

    // 宿主换端口：每次请求现读，不需要重启插件
    ctx.webServer.port = upB.address().port;
    assert.equal(_current().proxy.resolveTargetPort(), upB.address().port);
    assert.equal(await get(r.port, '/'), 'B');

    await disposer();
    assert.equal(_current(), null);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    _resetForTest();
    http.globalAgent.destroy();
    await new Promise((r) => upA.close(r));
    await new Promise((r) => upB.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
