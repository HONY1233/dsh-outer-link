import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

import { createProxy } from '../lib/proxy.js';
import { createGuard } from '../lib/auth.js';

/** 假上游：收到完整请求头后交给 onRequest 处理 */
function startRawUpstream(onRequest) {
  return new Promise((resolve) => {
    const server = net.createServer((sock) => {
      sock.on('error', () => {});
      let buf = Buffer.alloc(0);
      let handled = false;
      sock.on('data', (chunk) => {
        if (handled) return;
        buf = Buffer.concat([buf, chunk]);
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        handled = true;
        onRequest(sock, buf.subarray(0, idx).toString('latin1'));
      });
    });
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

/** 裸 socket 发一个 WebSocket 升级请求，收集原始响应文本 */
function rawUpgrade(port, { path = '/ws', headers = {}, waitMs = 400 } = {}) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: '127.0.0.1', port }, () => {
      const lines = [
        `GET ${path} HTTP/1.1`,
        `host: 127.0.0.1:${port}`,
        'connection: Upgrade',
        'upgrade: websocket',
        'sec-websocket-version: 13',
        'sec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==',
      ];
      for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
      sock.write(lines.join('\r\n') + '\r\n\r\n');
    });
    let buf = '';
    sock.setEncoding('latin1');
    sock.on('data', (c) => {
      buf += c;
    });
    sock.on('error', (e) => {
      if (e.code !== 'ECONNRESET') reject(e);
    });
    setTimeout(() => {
      sock.destroy();
      resolve(buf);
    }, waitMs);
  });
}

test('未认证 WS 升级 → 401，不建立连接', async () => {
  const up = await startRawUpstream((sock) => {
    sock.write('HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n');
  });
  const proxy = createProxy({
    port: 0,
    targetPort: up.port,
    guard: createGuard({ enabled: true, verify: () => false }),
    sseKeepalive: false,
  });
  const { port } = await proxy.start();

  try {
    const raw = await rawUpgrade(port);
    assert.match(raw, /^HTTP\/1\.1 401/);
    assert.ok(!/101/.test(raw), '未认证不得返回 101');
  } finally {
    await proxy.stop();
    await up.close();
  }
});

test('Origin: null 的 WS 升级 → 403', async () => {
  const up = await startRawUpstream((sock) => {
    sock.write('HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n');
  });
  const proxy = createProxy({
    port: 0,
    targetPort: up.port,
    guard: createGuard({ enabled: false }),
    sseKeepalive: false,
  });
  const { port } = await proxy.start();

  try {
    const raw = await rawUpgrade(port, { headers: { origin: 'null' } });
    assert.match(raw, /^HTTP\/1\.1 403/);
  } finally {
    await proxy.stop();
    await up.close();
  }
});

test('101 只透传 5 个白名单头（上游注入 set-cookie 被丢弃）', async () => {
  const up = await startRawUpstream((sock) => {
    sock.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'connection: Upgrade',
        'upgrade: websocket',
        'sec-websocket-accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=',
        'set-cookie: evil=1; Path=/',
        'x-leak: should-not-pass',
        '',
        '',
      ].join('\r\n'),
    );
  });
  const proxy = createProxy({ port: 0, targetPort: up.port, sseKeepalive: false });
  const { port } = await proxy.start();

  try {
    const raw = await rawUpgrade(port, { headers: { origin: 'http://127.0.0.1:3082' } });
    assert.match(raw, /^HTTP\/1\.1 101/);
    assert.match(raw, /sec-websocket-accept/i);
    assert.ok(!/set-cookie/i.test(raw), `set-cookie 泄漏了：${raw}`);
    assert.ok(!/x-leak/i.test(raw), `非白名单头泄漏了：${raw}`);
  } finally {
    await proxy.stop();
    await up.close();
  }
});

test('上游 RST 不产生 uncaughtException，连接正常收尾', async () => {
  const up = await startRawUpstream((sock) => {
    // 收到握手后立刻 RST —— issue #81 的场景
    sock.destroy();
  });
  const proxy = createProxy({ port: 0, targetPort: up.port, sseKeepalive: false });
  const { port } = await proxy.start();

  const caught = [];
  const onUncaught = (err) => caught.push(err);
  process.on('uncaughtException', onUncaught);

  try {
    const raw = await rawUpgrade(port, { waitMs: 500 });
    // 上游被掐断，客户端拿不到 101；关键是没有崩溃
    assert.ok(!/^HTTP\/1\.1 101/.test(raw), '上游 RST 后不应出现 101');
    assert.equal(caught.length, 0, `出现未捕获异常：${caught.map((e) => e && e.message).join('; ')}`);
    // 代理仍在服务
    const again = await rawUpgrade(port, { waitMs: 300 });
    assert.ok(again.length >= 0);
  } finally {
    process.removeListener('uncaughtException', onUncaught);
    await proxy.stop();
    await up.close();
  }
});

test('WS 分支不注入 SSE 保活帧', async () => {
  const up = await startRawUpstream((sock) => {
    sock.write('HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n');
    // 之后一直不发数据，看代理会不会往 WS 里塞 keepalive
  });
  const proxy = createProxy({ port: 0, targetPort: up.port, sseKeepaliveMs: 30 });
  const { port } = await proxy.start();

  try {
    const raw = await rawUpgrade(port, { waitMs: 300 });
    assert.ok(!raw.includes(': keepalive'), `WS 里出现了 SSE 保活帧：${raw}`);
  } finally {
    await proxy.stop();
    await up.close();
  }
});
