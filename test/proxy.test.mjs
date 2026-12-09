import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  createProxy,
  stripHopByHop,
  isSseResponse,
  SSE_KEEPALIVE_FRAME,
  WS_101_ALLOW,
} from '../lib/proxy.js';
import { createGuard } from '../lib/auth.js';

/** 起一个临时上游，返回 { server, port, close } */
function startUpstream(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        port: server.address().port,
        close: () => {
          try {
            server.closeAllConnections?.();
          } catch {
            /* ignore */
          }
          return new Promise((r) => server.close(() => r()));
        },
      });
    });
  });
}

/** 发一个 GET，收集状态码/头/体 */
function get(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        body += c;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
  });
}

test('stripHopByHop：剥掉 8 个 hop-by-hop 头', () => {
  const out = stripHopByHop({
    connection: 'keep-alive',
    'keep-alive': 'timeout=5',
    'transfer-encoding': 'chunked',
    'proxy-authenticate': 'x',
    'proxy-authorization': 'y',
    te: 'trailers',
    trailer: 'x',
    upgrade: 'h2c',
    'content-type': 'text/html',
    'content-length': '3',
  });
  assert.deepEqual(Object.keys(out).sort(), ['content-length', 'content-type']);
});

test('isSseResponse：只认 text/event-stream', () => {
  assert.equal(isSseResponse({ 'content-type': 'text/event-stream; charset=utf-8' }), true);
  assert.equal(isSseResponse({ 'content-type': 'application/json' }), false);
  assert.equal(isSseResponse({}), false);
});

test('WS_101_ALLOW 恰好 5 个头', () => {
  assert.equal(WS_101_ALLOW.length, 5);
  assert.ok(WS_101_ALLOW.includes('sec-websocket-accept'));
  assert.ok(!WS_101_ALLOW.includes('set-cookie'));
});

test('普通请求转发 + Host 栅栏 + 删 accept-encoding', async () => {
  let seen = null;
  const up = await startUpstream((req, res) => {
    seen = { host: req.headers.host, ae: req.headers['accept-encoding'], url: req.url };
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok-from-upstream');
  });
  const proxy = createProxy({ port: 0, targetPort: up.port, sseKeepalive: false });
  const { ok, port } = await proxy.start();
  assert.equal(ok, true);

  try {
    const r = await get(port, '/hello?x=1', { 'accept-encoding': 'gzip, br', host: 'evil.example.com' });
    assert.equal(r.status, 200);
    assert.equal(r.body, 'ok-from-upstream');
    // Host 栅栏：上游看到的必须是回环 authority，不是外部域名
    assert.equal(seen.host, `127.0.0.1:${up.port}`);
    // 不压缩：accept-encoding 必须被删
    assert.equal(seen.ae, undefined);
    assert.equal(seen.url, '/hello?x=1');
    // 注：响应里出现 transfer-encoding: chunked 是 Node 自己在无 content-length 时的
    // 合法传输编码，不是从上游透传的 hop-by-hop。hop-by-hop 剥离由 stripHopByHop 单测覆盖。
    assert.ok(!r.headers['proxy-authenticate']);
  } finally {
    await proxy.stop();
    await up.close();
  }
});

test('落点端口非法（0）→ 502，不发起连接', async () => {
  const proxy = createProxy({ port: 0, targetPort: 0, sseKeepalive: false });
  const { ok, port } = await proxy.start();
  assert.equal(ok, true);
  try {
    const r = await get(port, '/');
    assert.equal(r.status, 502);
    assert.match(r.body, /bad gateway|unavailable/i);
  } finally {
    await proxy.stop();
  }
});

test('上游静默不响应（DROP）→ 超时后 502，不永久挂住', async () => {
  // WSL 实测：连 127.0.0.1:1 是 DROP 不是 RST，裸 TCP 也会一直等。
  // 没有上游超时，客户端就会永久挂着 —— 这条测试锁死这个行为。
  const proxy = createProxy({ port: 0, targetPort: 1, upstreamTimeoutMs: 150, sseKeepalive: false });
  const { port } = await proxy.start();
  try {
    const t0 = Date.now();
    const r = await get(port, '/');
    const elapsed = Date.now() - t0;
    assert.equal(r.status, 502);
    assert.ok(elapsed < 2000, `超时未生效，耗时 ${elapsed}ms`);
  } finally {
    await proxy.stop();
  }
});

test('targetPort 传函数时每次现读（模拟 dsh 换端口）', async () => {
  const upA = await startUpstream((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('A');
  });
  const upB = await startUpstream((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('B');
  });
  let current = upA.port;
  const proxy = createProxy({ port: 0, targetPort: () => current, sseKeepalive: false });
  const { port } = await proxy.start();
  try {
    assert.equal((await get(port, '/')).body, 'A');
    current = upB.port;
    assert.equal((await get(port, '/')).body, 'B');
  } finally {
    await proxy.stop();
    await upA.close();
    await upB.close();
  }
});

test('敏感路径在代理层直接 403（含 # 绕过）', async () => {
  const up = await startUpstream((req, res) => {
    res.writeHead(200);
    res.end('should-not-reach');
  });
  const proxy = createProxy({
    port: 0,
    targetPort: up.port,
    guard: createGuard({ enabled: false }),
    sseKeepalive: false,
  });
  const { port } = await proxy.start();
  try {
    const r = await get(port, '/x#/authAdminUnlock');
    assert.equal(r.status, 403);
    assert.match(r.body, /sensitive/i);
  } finally {
    await proxy.stop();
    await up.close();
  }
});

test('SSE：注入 keepalive 帧且不设 content-length', async () => {
  let closedByUpstream = null;
  const up = await startUpstream((req, res) => {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
    });
    res.write('data: hello\n\n');
    closedByUpstream = () => res.end();
  });
  const proxy = createProxy({ port: 0, targetPort: up.port, sseKeepaliveMs: 40 });
  const { port } = await proxy.start();

  try {
    const collected = await new Promise((resolve, reject) => {
      let buf = '';
      const req = http.get({ host: '127.0.0.1', port, path: '/stream' }, (res) => {
        assert.equal(res.statusCode, 200);
        assert.equal(res.headers['content-length'], undefined, 'SSE 不得带 content-length');
        assert.match(String(res.headers['content-type']), /text\/event-stream/);
        res.setEncoding('utf8');
        res.on('data', (c) => {
          buf += c;
          if (buf.includes(': keepalive')) {
            req.destroy();
            resolve(buf);
          }
        });
      });
      req.on('error', (e) => {
        if (e.code !== 'ECONNRESET') reject(e);
      });
      setTimeout(() => {
        req.destroy();
        resolve(buf);
      }, 1200);
    });

    assert.match(collected, /data: hello/);
    assert.ok(collected.includes(SSE_KEEPALIVE_FRAME.trim()), `未收到保活帧，实际：${JSON.stringify(collected.slice(0, 200))}`);
  } finally {
    closedByUpstream?.();
    await proxy.stop();
    await up.close();
  }
});

test('EADDRINUSE 不抛异常，start 返回 ok:false', async () => {
  const blocker = http.createServer(() => {});
  const bport = await new Promise((r) => {
    blocker.listen(0, '127.0.0.1', () => r(blocker.address().port));
  });
  const proxy = createProxy({ port: bport, targetPort: 1, sseKeepalive: false, bindRetryMax: 1 });
  const r = await proxy.start();
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'EADDRINUSE');
  await proxy.stop();
  await new Promise((res) => blocker.close(res));
});

test('端口在重试窗口内释放 → 最终绑定成功（HMR 重复 apply 的典型场景）', async () => {
  // 模拟旧实例：先占住端口，稍后释放（热重载时 dispose 是异步的）
  const blocker = http.createServer(() => {});
  const bport = await new Promise((r) => {
    blocker.listen(0, '127.0.0.1', () => r(blocker.address().port));
  });
  setTimeout(() => blocker.close(), 60);

  const proxy = createProxy({ port: bport, targetPort: 1, sseKeepalive: false });
  const r = await proxy.start();
  assert.equal(r.ok, true, '重试应当接住这个短暂的占用窗口');
  assert.equal(r.port, bport);
  await proxy.stop();
});

test('绑定失败后可再次 start()：失败的 Promise 不缓存（定时重试依赖这点）', async () => {
  const blocker = http.createServer(() => {});
  const bport = await new Promise((r) => {
    blocker.listen(0, '127.0.0.1', () => r(blocker.address().port));
  });
  const proxy = createProxy({
    port: bport,
    targetPort: 1,
    sseKeepalive: false,
    bindRetryMax: 1,
    bindRetryBaseMs: 10,
  });
  const first = await proxy.start();
  assert.equal(first.ok, false);
  assert.equal(first.error.code, 'EADDRINUSE');

  await new Promise((res) => blocker.close(res));
  const second = await proxy.start();
  assert.equal(second.ok, true, '端口释放后再次 start() 必须成功，不能返回缓存的失败结果');
  await proxy.stop();
});
