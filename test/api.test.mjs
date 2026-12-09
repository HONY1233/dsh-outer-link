import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createApi, createRateLimiter } from '../lib/api.js';
import { createAuthManager, createGuard } from '../lib/auth.js';
import { createPairing } from '../lib/pair.js';
import { createProxy } from '../lib/proxy.js';
import { createStatus } from '../lib/status.js';

/** 起一套完整环境：假上游 + 门禁 + 本地 API + 代理。 */
async function startEnv(opts = {}) {
  const upstream = http.createServer(
    opts.upstreamHandler ||
      ((req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(`upstream:${req.url}`);
      }),
  );
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = upstream.address().port;

  const auth = createAuthManager();
  const pairing = createPairing({ issueToken: (m) => auth.issue(m) });
  const lines = [{ url: 'http://192.168.1.5:3082', name: '局域网', transport: 'http' }];
  const st = createStatus({ probe: () => [] });
  await st.check();

  const api = createApi({
    auth,
    pairing,
    getLines: () => ({ lines, skipped: [], sources: { manualLanUrl: lines[0].url } }),
    getStatus: () => st.get(),
    getInfo: () => ({ name: 'dsh-outer-link', version: 'test' }),
    rateLimiter: createRateLimiter({ windowMs: 60000, max: opts.pairMax ?? 100 }),
  });

  const proxy = createProxy({
    port: 0,
    targetPort: upPort,
    guard: createGuard({ enabled: true, verify: auth.verify }),
    localHandler: api,
    sseKeepalive: false,
  });
  const { ok, port } = await proxy.start();
  assert.equal(ok, true);

  return {
    proxy,
    upstream,
    port,
    upPort,
    auth,
    pairing,
    st,
    async close() {
      await proxy.stop();
      try {
        upstream.closeAllConnections?.();
      } catch {
        /* ignore */
      }
      await new Promise((r) => upstream.close(() => r()));
    },
  };
}

/** 发一个 HTTP 请求，拿 { status, body(json|text), headers }。 */
function call(port, method, path, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* text */
          }
          resolve({ status: res.statusCode, body: text, json, headers: res.headers });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('/health 无凭据可达，且不泄漏线路/凭据/端口', async () => {
  const env = await startEnv();
  try {
    const r = await call(env.port, 'GET', '/dsh-outer-link/v1/health');
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.name, 'dsh-outer-link');
    assert.equal(r.headers['cache-control'], 'no-store');
    // 不该出现的字段
    assert.equal(r.json.lines, undefined);
    assert.equal(r.json.tokens, undefined);
    assert.equal(r.json.port, undefined);
  } finally {
    await env.close();
  }
});

test('★ 根级探活别名免鉴权 200（监控默认探 /health，不能让它掉到门禁的 401）', async () => {
  const env = await startEnv();
  try {
    for (const p of ['/health', '/healthz', '/livez', '/readyz']) {
      const r = await call(env.port, 'GET', p);
      assert.equal(r.status, 200, `${p} 应免鉴权 200，实际 ${r.status} ${r.body}`);
      assert.equal(r.json.ok, true, `${p} 响应体应含 ok`);
      assert.equal(r.json.name, 'dsh-outer-link');
      // 与 /dsh-outer-link/v1/health 同一套最小信息，不得泄漏
      assert.equal(r.json.port, undefined, `${p} 不该泄漏上游端口`);
      assert.equal(r.json.lines, undefined, `${p} 不该泄漏线路`);
    }
    // 非 GET/HEAD 仍然拒绝，避免被当成通用端点
    const m = await call(env.port, 'POST', '/health');
    assert.equal(m.status, 405, `POST /health 应为 405，实际 ${m.status}`);
  } finally {
    await env.close();
  }
});

test('★ 门禁开启时 /pair 仍然可达（配对端点必须在门禁之外）', async () => {
  const env = await startEnv();
  try {
    const { ticket } = env.pairing.open();
    const r = await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } });
    assert.equal(r.status, 200, `应能配对，实际 ${r.status} ${r.body}`);
    assert.equal(r.json.ok, true);
    assert.equal(typeof r.json.token, 'string');
    assert.equal(r.json.token.length, 43);
  } finally {
    await env.close();
  }
});

test('配对拿到的 token 立刻能访问 /lines', async () => {
  const env = await startEnv();
  try {
    const { ticket } = env.pairing.open();
    const p = await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } });
    const token = p.json.token;

    const noAuth = await call(env.port, 'GET', '/dsh-outer-link/v1/lines');
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.headers['www-authenticate'], 'Bearer');

    const ok = await call(env.port, 'GET', '/dsh-outer-link/v1/lines', {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.count, 1);
    assert.equal(ok.json.lines[0].url, 'http://192.168.1.5:3082');
    assert.deepEqual(ok.json.skipped, []);
    assert.equal(ok.json.sources.manualLanUrl, 'http://192.168.1.5:3082');
    assert.deepEqual(ok.json.legacy, [
      { kind: 'direct', url: 'http://192.168.1.5:3082', name: '局域网' },
    ]);
    assert.deepEqual(ok.json.hostControl, {
      urls: ['http://192.168.1.5:3082'],
      skipped: [],
    });
  } finally {
    await env.close();
  }
});

test('错误票据 → 401；重放 → 401 used-ticket', async () => {
  const env = await startEnv();
  try {
    const bad = await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket: 'A'.repeat(43) } });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.ok, false);

    const { ticket } = env.pairing.open();
    const first = await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } });
    assert.equal(first.status, 200);

    const replay = await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } });
    assert.equal(replay.status, 401);
    assert.equal(replay.json.reason, 'used-ticket');
  } finally {
    await env.close();
  }
});

test('配对端点方法限制与请求体校验', async () => {
  const env = await startEnv();
  try {
    const g = await call(env.port, 'GET', '/dsh-outer-link/v1/pair');
    assert.equal(g.status, 405);
    assert.equal(g.headers.allow, 'POST');

    const badJson = await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: '{ not json' });
    assert.equal(badJson.status, 400);
    assert.equal(badJson.json.reason, 'BAD_JSON');

    const tooBig = await call(env.port, 'POST', '/dsh-outer-link/v1/pair', {
      body: JSON.stringify({ ticket: 'x', pad: 'y'.repeat(5000) }),
    });
    assert.equal(tooBig.status, 413);
  } finally {
    await env.close();
  }
});

test('★ 配对端点限流：超过上限 → 429 + retry-after', async () => {
  const env = await startEnv({ pairMax: 2 });
  try {
    assert.equal((await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket: 'A'.repeat(43) } })).status, 401);
    assert.equal((await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket: 'A'.repeat(43) } })).status, 401);

    const third = await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket: 'A'.repeat(43) } });
    assert.equal(third.status, 429);
    assert.equal(third.json.reason, 'too-many-requests');
    assert.ok(Number(third.headers['retry-after']) >= 1);
  } finally {
    await env.close();
  }
});

test('/status 需凭据；返回 snapshot 语义（checked / lines）', async () => {
  const env = await startEnv();
  try {
    assert.equal((await call(env.port, 'GET', '/dsh-outer-link/v1/status')).status, 401);

    const { ticket } = env.pairing.open();
    const token = (await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } })).json.token;
    const r = await call(env.port, 'GET', '/dsh-outer-link/v1/status', {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.status.checked, true);
    assert.deepEqual(r.json.status.lines, []);
    assert.equal(r.json.status.offline, false);
  } finally {
    await env.close();
  }
});

test('★ /revoke 吊销当前 token 后立即失效', async () => {
  const env = await startEnv();
  try {
    const { ticket } = env.pairing.open();
    const token = (await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } })).json.token;
    const h = { authorization: `Bearer ${token}` };

    assert.equal((await call(env.port, 'GET', '/dsh-outer-link/v1/lines', { headers: h })).status, 200);

    const rev = await call(env.port, 'POST', '/dsh-outer-link/v1/revoke', { headers: h });
    assert.equal(rev.status, 200);
    assert.equal(rev.json.revoked, true);

    assert.equal((await call(env.port, 'GET', '/dsh-outer-link/v1/lines', { headers: h })).status, 401);
  } finally {
    await env.close();
  }
});

test('★ 前缀命中但路由不存在 → 404，且绝不转发到上游', async () => {
  let upstreamHits = 0;
  const env = await startEnv({
    upstreamHandler: (req, res) => {
      upstreamHits += 1;
      res.writeHead(200);
      res.end('should not reach');
    },
  });
  try {
    const r = await call(env.port, 'GET', '/dsh-outer-link/v1/nope');
    assert.equal(r.status, 404);
    assert.equal(r.json.reason, 'unknown-route');
    assert.equal(upstreamHits, 0, '本地前缀不得转发');
  } finally {
    await env.close();
  }
});

test('★ WS 升级打到本地 API 路径 → 400，不转发', async () => {
  let upstreamUpgrades = 0;
  const env = await startEnv();
  env.upstream.on('upgrade', () => {
    upstreamUpgrades += 1;
  });
  try {
    const { ticket } = env.pairing.open();
    const token = (await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } })).json.token;

    const res = await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: env.port,
        path: '/dsh-outer-link/v1/lines',
        headers: {
          connection: 'Upgrade',
          upgrade: 'websocket',
          authorization: `Bearer ${token}`,
        },
      });
      req.on('response', (r) => {
        r.resume();
        resolve(r.statusCode);
      });
      req.on('upgrade', () => resolve('upgraded'));
      req.on('error', reject);
      req.end();
    });
    assert.equal(res, 400);
    assert.equal(upstreamUpgrades, 0);
  } finally {
    await env.close();
  }
});

test('非 API 路径照常转发上游（且门禁生效）', async () => {
  const env = await startEnv();
  try {
    assert.equal((await call(env.port, 'GET', '/')).status, 401, '无 token 先被门禁拦');

    const { ticket } = env.pairing.open();
    const token = (await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } })).json.token;
    const r = await call(env.port, 'GET', '/hello?x=1', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(r.status, 200);
    assert.equal(r.body, 'upstream:/hello?x=1');
  } finally {
    await env.close();
  }
});

test('★ 转发前 token 参数被剥掉（不落上游日志）', async () => {
  const env = await startEnv();
  let seenUrl = null;
  // 上游接受 WS 升级并回 101，让转发路径确定走完，不靠 stop 兜底
  env.upstream.on('upgrade', (req, socket) => {
    seenUrl = req.url;
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: dummy\r\n\r\n',
    );
    socket.destroy();
  });

  try {
    const { ticket } = env.pairing.open();
    const token = (await call(env.port, 'POST', '/dsh-outer-link/v1/pair', { body: { ticket } })).json.token;

    await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: env.port,
        path: `/ws?token=${token}&keep=1`,
        headers: { connection: 'Upgrade', upgrade: 'websocket', origin: 'http://127.0.0.1:3082' },
      });
      req.on('upgrade', (res, sock) => {
        sock.destroy();
        resolve();
      });
      req.on('response', (res) => {
        res.resume();
        resolve();
      });
      req.on('error', reject);
      req.end();
    });

    assert.equal(seenUrl, '/ws?keep=1', '上游必须看不到 token');
  } finally {
    await env.close();
  }
});

test('createRateLimiter 是滑动窗口，不是固定窗口', async () => {
  let t = 1_000_000;
  const rl = createRateLimiter({ windowMs: 1000, max: 2, now: () => t });

  assert.equal(rl.hit('k').allowed, true);
  assert.equal(rl.hit('k').allowed, true);
  const blocked = rl.hit('k');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);

  t += 1001;
  assert.equal(rl.hit('k').allowed, true, '窗口滑过后恢复');

  // 不同 key 互不影响
  assert.equal(rl.hit('other').allowed, true);
});
