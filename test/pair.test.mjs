import test from 'node:test';
import assert from 'node:assert/strict';

import { createAuthManager, isTokenShaped } from '../lib/auth.js';
import { createPairing, fingerprintOf, PAIR_TTL_SEC, MAX_OPEN_TICKETS } from '../lib/pair.js';

/** 造一个端到端环境：pairing 复用 authManager 的 issue。 */
function setup(opts = {}) {
  const auth = createAuthManager(opts.auth || {});
  const pairing = createPairing({
    issueToken: (meta) => auth.issue(meta),
    ...(opts.pair || {}),
  });
  return { auth, pairing };
}

test('默认配对窗口是 120 秒', () => {
  assert.equal(PAIR_TTL_SEC, 120);
  const { pairing } = setup();
  const before = Date.now();
  const { ticket, expiresAt, ttlSec } = pairing.open();
  assert.equal(ttlSec, 120);
  assert.equal(isTokenShaped(ticket), true);
  const delta = expiresAt - before;
  assert.ok(delta > 119_000 && delta < 121_000, `窗口应约 120s，实际 ${delta}ms`);
});

test('open → redeem 成功，token 可直接用于鉴权', () => {
  const { auth, pairing } = setup();
  const { ticket } = pairing.open({ label: 'pixel' });

  const r = pairing.redeem(ticket, { label: 'pixel' });
  assert.equal(r.ok, true);
  assert.equal(isTokenShaped(r.token), true);
  assert.equal(r.label, 'pixel');
  assert.equal(r.fingerprint, '');

  assert.equal(auth.verify({ url: '/', headers: { authorization: `Bearer ${r.token}` } }), true);
});

test('★ 票据一次性：二次兑换返回 used-ticket', () => {
  const { pairing } = setup();
  const { ticket } = pairing.open();
  assert.equal(pairing.redeem(ticket).ok, true);

  const again = pairing.redeem(ticket);
  assert.equal(again.ok, false);
  assert.equal(again.reason, 'used-ticket');
});

test('过期票据被拒且被清理', () => {
  let t = 1_000_000;
  const { pairing } = setup({ pair: { now: () => t } });
  const { ticket } = pairing.open();
  t += 119_000;
  assert.equal(pairing.inspect(ticket) !== null, true, '未到期仍在表里');
  t += 2_000;
  const r = pairing.redeem(ticket);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'expired-ticket');
  assert.equal(pairing.inspect(ticket), null, '过期后应从表里删除');
});

test('票据形状不对 / 未知票据 → 明确拒绝', () => {
  const { pairing } = setup();
  assert.equal(pairing.redeem('short').reason, 'bad-ticket');
  assert.equal(pairing.redeem(undefined).reason, 'bad-ticket');
  assert.equal(pairing.redeem('A'.repeat(43)).reason, 'unknown-ticket');
});

test('★ 公钥非法时票据不被消费（可以重试）', () => {
  const { pairing } = setup();
  const { ticket } = pairing.open();
  const r = pairing.redeem(ticket, { pubkey: 'too-short' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'bad-pubkey');
  assert.notEqual(pairing.inspect(ticket), null, '票据应还在');
  assert.equal(pairing.inspect(ticket).used, false);

  // 用合法公钥重试可以成功
  const ok = pairing.redeem(ticket, { pubkey: 'x'.repeat(64) });
  assert.equal(ok.ok, true);
});

test('★ 无签发器时票据不被消费（不会被无谓烧掉）', () => {
  const pairing = createPairing({ issueToken: null });
  const { ticket } = pairing.open();
  const r = pairing.redeem(ticket);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-issuer');
  assert.equal(pairing.inspect(ticket).used, false);
});

test('公钥指纹登记与查询（只存指纹）', () => {
  const { pairing } = setup();
  const pubkey = 'p'.repeat(64);
  const fp = fingerprintOf(pubkey);
  assert.equal(fp.length, 16);

  const { ticket } = pairing.open();
  const r = pairing.redeem(ticket, { pubkey, label: 'pad' });
  assert.equal(r.fingerprint, fp);
  assert.equal(pairing.isAllowed(fp), true);
  assert.equal(pairing.isAllowed('feedfacefeedface'), false);

  const list = pairing.listAllowed();
  assert.equal(list.length, 1);
  assert.equal(list[0].fingerprint, fp);
  assert.equal(list[0].label, 'pad');

  assert.equal(pairing.unallow(fp), true);
  assert.equal(pairing.isAllowed(fp), false);
});

test('未用票据上限：超过淘汰最早的，不会无限堆积', () => {
  const { pairing } = setup({ pair: { maxTickets: 3 } });
  assert.equal(MAX_OPEN_TICKETS, 8);

  const a = pairing.open().ticket;
  pairing.open();
  pairing.open();
  assert.equal(pairing.pendingCount(), 3);

  pairing.open(); // 第 4 张，淘汰 a
  assert.equal(pairing.pendingCount(), 3);
  assert.equal(pairing.redeem(a).reason, 'unknown-ticket', '最早的票据应被淘汰');
});

test('已用票据不计入 pendingCount', () => {
  const { pairing } = setup();
  const { ticket } = pairing.open();
  assert.equal(pairing.pendingCount(), 1);
  pairing.redeem(ticket);
  assert.equal(pairing.pendingCount(), 0);
});

test('端到端：配对 → 持 token 访问 → reset-auth 全部失效', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-owl-e2e-'));
  const flag = path.join(dir, 'reset-auth');
  const auth = createAuthManager({ resetAuthPath: flag, persistPath: path.join(dir, 'tokens.json') });
  const pairing = createPairing({ issueToken: (m) => auth.issue(m) });

  const { ticket } = pairing.open();
  const { token } = pairing.redeem(ticket, { pubkey: 'k'.repeat(32) });
  const asPhone = () => ({ url: '/', headers: { authorization: `Bearer ${token}` } });

  assert.equal(auth.verify(asPhone()), true);
  fs.writeFileSync(flag, '');
  assert.equal(auth.verify(asPhone()), false, 'reset-auth 后旧 token 立即失效');

  // 重新配对恢复
  const t2 = pairing.open();
  const r2 = pairing.redeem(t2.ticket);
  assert.equal(r2.ok, true);
  assert.equal(auth.verify({ url: '/', headers: { authorization: `Bearer ${r2.token}` } }), true);

  fs.rmSync(dir, { recursive: true, force: true });
});
