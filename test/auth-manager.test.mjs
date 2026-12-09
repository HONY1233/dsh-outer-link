import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createAuthManager,
  createGuard,
  extractQueryToken,
  isTokenShaped,
  randomToken,
  stripTokenParam,
} from '../lib/auth.js';

/** 造一个最小 req。 */
function req(url = '/', headers = {}, extra = {}) {
  return { url, headers, ...extra };
}

function bearer(token) {
  return { authorization: `Bearer ${token}` };
}

test('randomToken 是 43 字符 base64url', () => {
  for (let i = 0; i < 5; i += 1) {
    const t = randomToken();
    assert.equal(t.length, 43);
    assert.equal(isTokenShaped(t), true);
  }
  assert.equal(isTokenShaped('short'), false);
  assert.equal(isTokenShaped('!'.repeat(43)), false);
  assert.equal(isTokenShaped(null), false);
});

test('issue → Bearer 校验通过；无 token / 形状错 → 拒绝', () => {
  const auth = createAuthManager();
  assert.equal(auth.size(), 0);

  const { token, expiresAt } = auth.issue({ label: 'phone' });
  assert.equal(isTokenShaped(token), true);
  assert.equal(expiresAt, 0, '默认不过期');

  assert.equal(auth.verify(req('/', bearer(token))), true);
  assert.equal(auth.verify(req('/', {})), false);
  assert.equal(auth.verify(req('/', bearer('bad'))), false);
  assert.equal(auth.verify(req('/', bearer(randomToken()))), false, '未签发的 token 不得通过');
});

test('★ 不看 remoteAddress：回环来源无凭据也拒绝', () => {
  const auth = createAuthManager();
  auth.issue();
  // 伪造「来自本机」的一切特征，仍然必须拒绝
  const r = req('/', {}, { socket: { remoteAddress: '127.0.0.1' } });
  assert.equal(auth.verify(r), false);
  const r6 = req('/', {}, { socket: { remoteAddress: '::1' } });
  assert.equal(auth.verify(r6), false);
});

test('★ 伪造隧道来源头也拒绝（不经凭据一律不放行）', () => {
  const auth = createAuthManager();
  auth.issue();
  const spoof = req('/', {
    'x-dsh-internal-tunnel': 'whatever-secret',
    'cf-ray': 'abc123-HKG',
    'cf-connecting-ip': '1.2.3.4',
    connection: 'Upgrade',
    upgrade: 'websocket',
  });
  assert.equal(auth.verify(spoof), false);
});

test('过期 token 被拒且从表中删除', () => {
  let t = 1_000_000;
  const auth = createAuthManager({ tokenTtlSec: 60, now: () => t });
  const { token } = auth.issue();
  assert.equal(auth.verify(req('/', bearer(token))), true);
  t += 59_000;
  assert.equal(auth.verify(req('/', bearer(token))), true, '未到期仍有效');
  t += 2_000;
  assert.equal(auth.verify(req('/', bearer(token))), false, '过期即拒');
  assert.equal(auth.size(), 0, '过期条目应被清掉');
});

test('revoke 单个与 revokeAll 全部', () => {
  const auth = createAuthManager();
  const a = auth.issue({ label: 'a' }).token;
  const b = auth.issue({ label: 'b' }).token;
  assert.equal(auth.size(), 2);

  assert.equal(auth.revoke(a), true);
  assert.equal(auth.verify(req('/', bearer(a))), false);
  assert.equal(auth.verify(req('/', bearer(b))), true);

  assert.equal(auth.revokeAll('测试'), 1);
  assert.equal(auth.verify(req('/', bearer(b))), false);
  assert.equal(auth.size(), 0);
});

test('★ reset-auth 物理开关：吊销全部 + 删除文件 + 本次请求拒绝', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-owl-reset-'));
  const flag = path.join(dir, 'reset-auth');
  const auth = createAuthManager({ resetAuthPath: flag });
  const { token } = auth.issue();
  assert.equal(auth.verify(req('/', bearer(token))), true);

  fs.writeFileSync(flag, '');
  assert.equal(auth.verify(req('/', bearer(token))), false, '开关期间一律拒绝');
  assert.equal(fs.existsSync(flag), false, '开关文件应被消费删除');
  assert.equal(auth.size(), 0, '全部凭据失效');
  assert.equal(auth.verify(req('/', bearer(token))), false);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('WS upgrade 允许 ?token=；普通 HTTP 不允许', () => {
  const auth = createAuthManager();
  const { token } = auth.issue();

  const ws = req(`/ws?token=${token}&x=1`, { connection: 'Upgrade', upgrade: 'websocket' });
  assert.equal(auth.verify(ws), true);

  // 同样带 token，但这是普通 GET —— query token 不作为 HTTP 凭据
  assert.equal(auth.verify(req(`/?token=${token}`, {})), false);
});

test('stripTokenParam 只剥 token，保留其它参数与 fragment', () => {
  assert.equal(stripTokenParam('/?token=abc'), '/');
  assert.equal(stripTokenParam('/?token=abc&x=1'), '/?x=1');
  assert.equal(stripTokenParam('/?x=1&token=abc&y=2'), '/?x=1&y=2');
  assert.equal(stripTokenParam('/a/b?token=abc#frag'), '/a/b#frag');
  assert.equal(stripTokenParam('/a?x=1'), '/a?x=1', '不带 token 原样返回');
  assert.equal(stripTokenParam('/a#x=token=1'), '/a#x=token=1', 'fragment 里的不算 query');
  assert.equal(stripTokenParam(null), '/');
});

test('extractQueryToken 解码与容错', () => {
  assert.equal(extractQueryToken('/ws?token=abc'), 'abc');
  assert.equal(extractQueryToken('/ws?x=1&token=a%2Fb'), 'a/b');
  assert.equal(extractQueryToken('/ws?notoken=abc'), null);
  assert.equal(extractQueryToken('/ws'), null);
  assert.equal(extractQueryToken(null), null);
});

test('★ guard 通过后 req.url 里的 token 被抹掉（不转发进 dsh 日志）', () => {
  const auth = createAuthManager();
  const { token } = auth.issue();
  const g = createGuard({ enabled: true, verify: auth.verify });

  const r = req(`/ws?token=${token}&x=1`, { connection: 'Upgrade', upgrade: 'websocket' });
  const v = g(r);
  assert.equal(v.allow, true);
  assert.equal(r.url, '/ws?x=1', 'token 必须被剥掉');
});

test('门禁开启但凭据缺失 → 401（不是 500，也不放行）', () => {
  const auth = createAuthManager();
  const g = createGuard({ enabled: true, verify: auth.verify });
  const v = g(req('/', {}));
  assert.equal(v.allow, false);
  assert.equal(v.status, 401);
});

test('凭据持久化：落盘 600、重启后仍可用', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-owl-store-'));
  const store = path.join(dir, 'tokens.json');

  const a1 = createAuthManager({ persistPath: store });
  const { token } = a1.issue({ label: 'phone', fingerprint: 'fp123' });
  assert.equal(fs.existsSync(store), true);

  const mode = fs.statSync(store).mode & 0o777;
  assert.equal(mode, 0o600, `文件权限应为 600，实际 ${mode.toString(8)}`);

  // 模拟重启：新实例从同一文件载入
  const a2 = createAuthManager({ persistPath: store });
  assert.equal(a2.size(), 1);
  assert.equal(a2.verify(req('/', bearer(token))), true);
  assert.equal(a2.list()[0].label, 'phone');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('凭据文件损坏 → 空载入、不抛、不放行', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-owl-bad-'));
  const store = path.join(dir, 'tokens.json');
  fs.writeFileSync(store, '{ not json');

  const auth = createAuthManager({ persistPath: store });
  assert.equal(auth.size(), 0);
  assert.equal(auth.verify(req('/', bearer(randomToken()))), false);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('★ v1 明文凭据自动迁移为 v2 哈希：文件不含明文，旧 token 仍可用', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-owl-migrate-'));
  const store = path.join(dir, 'tokens.json');
  const legacy = randomToken();
  fs.writeFileSync(
    store,
    JSON.stringify({
      v: 1,
      tokens: [{ token: legacy, label: 'old-phone', fingerprint: 'fp', createdAt: 1, expiresAt: 0, lastUsedAt: 0 }],
    }),
  );

  const auth = createAuthManager({ persistPath: store });
  assert.equal(auth.size(), 1, '迁移后凭据数不变');
  assert.equal(auth.verify(req('/', bearer(legacy))), true, '旧 token 不需要重新配对');

  const raw = fs.readFileSync(store, 'utf8');
  assert.equal(raw.includes(legacy), false, '磁盘上不得残留明文 token');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.v, 2);
  assert.equal(typeof parsed.tokens[0].hash, 'string');
  assert.match(parsed.tokens[0].hash, /^sha256:[0-9a-f]{64}$/);

  // 再起一个实例：v2 文件可直接载入
  const again = createAuthManager({ persistPath: store });
  assert.equal(again.size(), 1);
  assert.equal(again.verify(req('/', bearer(legacy))), true);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('吊销后落盘同步（重启不会复活已吊销凭据）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-owl-revoke-'));
  const store = path.join(dir, 'tokens.json');

  const a1 = createAuthManager({ persistPath: store });
  const { token } = a1.issue();
  a1.revokeAll('测试吊销');

  const a2 = createAuthManager({ persistPath: store });
  assert.equal(a2.size(), 0);
  assert.equal(a2.verify(req('/', bearer(token))), false);

  fs.rmSync(dir, { recursive: true, force: true });
});
