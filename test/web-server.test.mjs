/**
 * 现网回归：宿主 `ctx.webServer` 在非插件 fiber 的请求回调里会抛。
 *
 * 现场症状（2026-12-09 桌面端）：3082 能连、/health 200、门禁 401 正常，
 * 但 `/v1/status` 一律 500、所有代理请求 502 —— 因为 readWebServer 在
 * 请求期访问 ctx.webServer 抛异常，getStatus 与 targetPort 现读全被打断。
 *
 * 本测试把 ctx.webServer 做成"apply 后一读就抛"，断言状态与代理照常工作。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { apply, _current, _resetForTest } from '../lib/index.js';

function get(port, p, headers = {}) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, headers }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    req.on('error', (e) => resolve({ status: 0, body: String(e) }));
    req.end();
  });
}

test('★ ctx.webServer 读取抛异常时，/status 与代理仍可用', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-ws-'));
  const prevHome = process.env.HOME;
  process.env.HOME = tmp;

  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`upstream:${req.url}`);
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = upstream.address().port;

  let disposer = null;
  const ctx = {
    logger: { info() {}, warn() {} },
    effect: (fn) => {
      disposer = fn();
      return () => {};
    },
    on: () => {},
    webServer: { host: '127.0.0.1', port: upPort },
  };

  try {
    _resetForTest();
    apply(ctx, {
      proxyPort: 0,
      tailcatEnabled: false,
      sseKeepalive: false,
      stateDirName: 'dsh-ol-ws-test',
    });
    await new Promise((r) => setTimeout(r, 400));

    const s = _current();
    assert.ok(s, 'apply 后单例应存在');
    const { token } = s.auth.issue({ label: 'ws-test' });
    const port = s.proxy.port;
    assert.ok(port > 0);

    // 模拟现网：apply 之后（请求期）访问服务抛错
    Object.defineProperty(ctx, 'webServer', {
      configurable: true,
      get() {
        throw new Error('service is not available in this scope');
      },
    });

    const st = await get(port, '/dsh-outer-link/v1/status', { authorization: `Bearer ${token}` });
    assert.equal(st.status, 200, `status 不该 500：${st.body}`);
    const snap = JSON.parse(st.body).status;
    assert.equal(snap.layers.upstream.port, upPort, '上游端口应取自 apply 时缓存');

    const viaProxy = await get(port, '/abc', { authorization: `Bearer ${token}` });
    assert.equal(viaProxy.status, 200, `代理不该 502：${viaProxy.body}`);
    assert.equal(viaProxy.body, 'upstream:/abc');
  } finally {
    if (disposer) await disposer();
    _resetForTest();
    await new Promise((r) => upstream.close(() => r()));
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
  }
});

test('★ 挂载时 webServer 未就绪：靠 inject 回调捕获，之后请求期抛错也不影响', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-ws2-'));
  const prevHome = process.env.HOME;
  process.env.HOME = tmp;

  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`upstream:${req.url}`);
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = upstream.address().port;

  let disposer = null;
  let injectCb = null;
  let ready = false;
  const ctx = {
    logger: { info() {}, warn() {} },
    effect: (fn) => {
      disposer = fn();
      return () => {};
    },
    on: () => {},
    inject: (_deps, cb) => {
      injectCb = cb;
    },
    get webServer() {
      if (!ready) throw new Error('service not ready');
      throw new Error('service is not available in this scope');
    },
  };

  try {
    _resetForTest();
    apply(ctx, {
      proxyPort: 0,
      tailcatEnabled: false,
      sseKeepalive: false,
      stateDirName: 'dsh-ol-ws2-test',
    });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(typeof injectCb, 'function', '应注册 webServer inject');

    // 服务就绪：cordis 在插件 fiber 里回调，此时读 ctx.webServer 合法
    ready = true;
    injectCb({ webServer: { host: '127.0.0.1', port: upPort } });

    const s = _current();
    const { token } = s.auth.issue({ label: 'ws2' });
    const port = s.proxy.port;

    const st = await get(port, '/dsh-outer-link/v1/status', { authorization: `Bearer ${token}` });
    assert.equal(st.status, 200, `status 不该 500：${st.body}`);
    assert.equal(JSON.parse(st.body).status.layers.upstream.port, upPort);

    const viaProxy = await get(port, '/xyz', { authorization: `Bearer ${token}` });
    assert.equal(viaProxy.status, 200, `代理不该 502：${viaProxy.body}`);
    assert.equal(viaProxy.body, 'upstream:/xyz');
  } finally {
    if (disposer) await disposer();
    _resetForTest();
    await new Promise((r) => upstream.close(() => r()));
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
  }
});
