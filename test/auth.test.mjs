import test from 'node:test';
import assert from 'node:assert/strict';

import { createGuard, guardVerdict, matchSensitive, SENSITIVE_PATTERNS } from '../lib/auth.js';

test('`#` 绕过被拦住：敏感片段按原始 URL 判定', () => {
  const g = createGuard({ enabled: false });
  assert.equal(guardVerdict(g, '/#/authAdminUnlock'), 'deny');
  assert.equal(guardVerdict(g, '/x#/authAdminUnlock'), 'deny');
  assert.equal(guardVerdict(g, '/x?y#/authAdminUnlock'), 'deny');
  assert.equal(guardVerdict(g, '/reset-auth'), 'deny');
  assert.equal(guardVerdict(g, '/__dsh_bridge__/loopback-token'), 'deny');
});

test('正常路径放行（P0 门禁关闭）', () => {
  const g = createGuard({ enabled: false });
  assert.equal(guardVerdict(g, '/'), 'allow');
  assert.equal(guardVerdict(g, '/index.html'), 'allow');
  assert.equal(guardVerdict(g, '/api/remote.mux'), 'allow');
  assert.equal(guardVerdict(g, '/assets/app.js?v=1'), 'allow');
});

test('matchSensitive 命中原样返回片段', () => {
  assert.equal(matchSensitive('/x#/authAdminUnlock'), '/authAdminUnlock');
  assert.equal(matchSensitive('/safe/path'), null);
  for (const p of SENSITIVE_PATTERNS) {
    assert.equal(matchSensitive(`/a${p}`), p);
  }
});

test('★ matchSensitive 拦 percent-encoding 变体（含双重编码）', () => {
  assert.equal(matchSensitive('/%61uthAdminUnlock'), '/authAdminUnlock');
  assert.equal(matchSensitive('/x/%2F__dsh_bridge__'), '/__dsh_bridge__');
  assert.equal(matchSensitive('/%2561uthAdminUnlock'), '/authAdminUnlock');
});

test('★ guard 拦畸形请求目标（absolute-form / //host / ..）', () => {
  const g = createGuard({ enabled: false });
  assert.equal(g({ url: 'http://evil/dsh-outer-link/v1/pair', headers: {} }).status, 400);
  assert.equal(g({ url: '//evil/dsh-outer-link/v1/pair', headers: {} }).status, 400);
  assert.equal(g({ url: '/a/../dsh-outer-link/v1/pair', headers: {} }).status, 400);
});

test('WS 升级 Origin: null → 403（opaque origin 永不放行）', () => {
  const g = createGuard({ enabled: false });
  const v = g({ url: '/ws', headers: { upgrade: 'websocket', origin: 'null' } });
  assert.equal(v.allow, false);
  assert.equal(v.status, 403);
  assert.match(v.reason, /opaque origin/);
});

test('WS 升级正常 Origin → 放行（P0 未开门禁）', () => {
  const g = createGuard({ enabled: false });
  const v = g({ url: '/ws', headers: { upgrade: 'websocket', origin: 'http://127.0.0.1:3082' } });
  assert.equal(v.allow, true);
});

test('普通 HTTP 带 Origin: null 不受 WS 规则影响', () => {
  const g = createGuard({ enabled: false });
  const v = g({ url: '/', headers: { origin: 'null' } });
  assert.equal(v.allow, true);
});

test('门禁开启但无校验器 → 401（fail-closed）', () => {
  const g = createGuard({ enabled: true });
  const v = g({ url: '/', headers: {} });
  assert.equal(v.allow, false);
  assert.equal(v.status, 401);
});

test('门禁开启 + 校验通过 → 放行；校验失败 → 401', () => {
  const ok = createGuard({ enabled: true, verify: () => true });
  assert.equal(ok({ url: '/', headers: {} }).allow, true);

  const no = createGuard({ enabled: true, verify: () => false });
  assert.equal(no({ url: '/', headers: {} }).allow, false);
});

test('校验器抛异常 → fail-closed（不许放行）', () => {
  const g = createGuard({
    enabled: true,
    verify: () => {
      throw new Error('boom');
    },
  });
  const v = g({ url: '/', headers: {} });
  assert.equal(v.allow, false);
  assert.equal(v.status, 500);
});
