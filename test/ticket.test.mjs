/**
 * ticket.js + pair.js(ticketAuthority) 的测试。
 *
 * 重点验三件在生产里会真出事的事：
 * 1. **跨进程**：CLI 签的票，常驻进程能验 —— 这是「配不上对」的根因；
 * 2. **一次性**：两个进程并发兑换，只能成功一次（靠 `wx` 原子占位）；
 * 3. **不白烧票**：公钥格式错是可纠正错误，不能把票用掉。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createTicketAuthority,
  loadOrCreateSecret,
  parseTicket,
  TICKET_VERSION,
} from '../lib/ticket.js';
import { createPairing } from '../lib/pair.js';

function tmpStateDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ol-ticket-'));
}

test('mint → verify → consume 正常通路', () => {
  const stateDir = tmpStateDir();
  const a = createTicketAuthority({ stateDir });

  const m = a.mint();
  assert.equal(typeof m.ticket, 'string');
  assert.ok(m.ticket.startsWith(`${TICKET_VERSION}.`));
  assert.ok(m.expiresAt > Date.now());

  const v = a.verify(m.ticket);
  assert.equal(v.ok, true);
  assert.equal(v.expiresAt, m.expiresAt);

  assert.deepEqual(a.consume(m.ticket), { ok: true, expiresAt: m.expiresAt });

  // 第二次：已用
  assert.deepEqual(a.consume(m.ticket), { ok: false, reason: 'used-ticket' });
  assert.equal(a.verify(m.ticket).ok, false);
  assert.equal(a.verify(m.ticket).reason, 'used-ticket');
});

test('跨实例 = 跨进程：CLI 签的票，常驻进程能验', () => {
  const stateDir = tmpStateDir();
  const cli = createTicketAuthority({ stateDir }); // 模拟 scripts/pair.mjs
  const server = createTicketAuthority({ stateDir }); // 模拟 dsh 进程内

  const m = cli.mint({ ttlSec: 60 });
  assert.equal(server.verify(m.ticket).ok, true);

  // 服务端消费后，CLI 侧再验也必须已用（占位在文件系统上，不是各自内存）
  assert.equal(server.consume(m.ticket).ok, true);
  assert.equal(cli.verify(m.ticket).reason, 'used-ticket');
});

test('并发兑换只成功一次（wx 原子占位）', () => {
  const stateDir = tmpStateDir();
  const a = createTicketAuthority({ stateDir });
  const b = createTicketAuthority({ stateDir });
  const m = a.mint();

  const ra = a.consume(m.ticket);
  const rb = b.consume(m.ticket);
  const okCount = [ra, rb].filter((r) => r.ok).length;
  assert.equal(okCount, 1, `应当只有一个成功，实际 ${JSON.stringify([ra, rb])}`);
  assert.equal([ra, rb].find((r) => !r.ok).reason, 'used-ticket');
});

test('过期票据被拒，且不做宽限', () => {
  const stateDir = tmpStateDir();
  let clock = 1_000_000;
  const a = createTicketAuthority({ stateDir, ttlSec: 120, now: () => clock });

  const m = a.mint();
  clock = m.expiresAt - 1;
  assert.equal(a.verify(m.ticket).ok, true, '到期前 1ms 仍有效');

  clock = m.expiresAt;
  assert.deepEqual(a.verify(m.ticket), { ok: false, reason: 'expired-ticket' });
  assert.deepEqual(a.consume(m.ticket), { ok: false, reason: 'expired-ticket' });
});

test('篡改签名 / nonce / 版本 一律 bad-signature 或 bad-ticket', () => {
  const stateDir = tmpStateDir();
  const a = createTicketAuthority({ stateDir });
  const m = a.mint();
  const [ver, exp, nonce, sig] = m.ticket.split('.');

  const flippedSig = `${ver}.${exp}.${nonce}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
  assert.equal(a.verify(flippedSig).reason, 'bad-signature');

  // 改 nonce：签名覆盖 nonce，签名即失效
  const flippedNonce = `${ver}.${exp}.${nonce.slice(0, -1)}${nonce.endsWith('A') ? 'B' : 'A'}.${sig}`;
  assert.equal(a.verify(flippedNonce).reason, 'bad-signature');

  // 改有效期：把 exp 往后推，签名同样失效
  const pushedExp = `${ver}.${(m.expiresAt + 600000).toString(36)}.${nonce}.${sig}`;
  assert.equal(a.verify(pushedExp).reason, 'bad-signature');

  assert.equal(a.verify(`${ver}.${exp}.${nonce}`).reason, 'bad-ticket');
  assert.equal(a.verify('not-a-ticket').reason, 'bad-ticket');
  assert.equal(a.verify('').reason, 'bad-ticket');
  assert.equal(a.verify(null).reason, 'bad-ticket');
  assert.equal(a.verify('x'.repeat(500)).reason, 'bad-ticket');
  assert.equal(a.verify(parseTicket(m.ticket) ? `${ver}.zzzz.${nonce}.${sig}` : '').reason !== undefined, true);
});

test('不同状态目录 = 不同密钥，互相不认', () => {
  const a = createTicketAuthority({ stateDir: tmpStateDir() });
  const b = createTicketAuthority({ stateDir: tmpStateDir() });
  const m = a.mint();
  assert.equal(b.verify(m.ticket).reason, 'bad-signature');
});

test('密钥落盘 0600，且二次读取稳定', () => {
  const stateDir = tmpStateDir();
  const s1 = loadOrCreateSecret(stateDir);
  const s2 = loadOrCreateSecret(stateDir);
  assert.equal(s1.length, 32);
  assert.deepEqual(s1, s2);
  const mode = fs.statSync(path.join(stateDir, 'secret')).mode & 0o777;
  assert.equal(mode, 0o600);

  // 同目录下两个权威实例签出的票能互验（同一把密钥）
  const a = createTicketAuthority({ stateDir });
  const b = createTicketAuthority({ stateDir });
  assert.equal(b.verify(a.mint().ticket).ok, true);
});

test('密钥损坏 → 备份后重建，不把插件带崩', () => {
  const stateDir = tmpStateDir();
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'secret'), 'short', { mode: 0o600 });

  const s = loadOrCreateSecret(stateDir);
  assert.equal(s.length, 32);
  const backups = fs.readdirSync(stateDir).filter((f) => f.startsWith('secret.corrupt-'));
  assert.equal(backups.length, 1);
});

test('pair.redeem 走权威：open → redeem 换出 token，且只能换一次', () => {
  const stateDir = tmpStateDir();
  const authority = createTicketAuthority({ stateDir });
  let n = 0;
  const pairing = createPairing({
    issueToken: () => ({ token: 'A'.repeat(43), expiresAt: 0 }),
    ticketAuthority: authority,
    now: () => Date.now(),
  });

  const t = pairing.open({ label: 'phone' });
  assert.equal(authority.verify(t.ticket).ok, true);

  const r1 = pairing.redeem(t.ticket, { pubkey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI-test-key' });
  assert.equal(r1.ok, true);
  assert.equal(r1.token, 'A'.repeat(43));
  n += 1;

  const r2 = pairing.redeem(t.ticket);
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'used-ticket');
  assert.equal(n, 1);
});

test('公钥格式错不烧票：纠正后还能换', () => {
  const stateDir = tmpStateDir();
  const authority = createTicketAuthority({ stateDir });
  const pairing = createPairing({
    issueToken: () => ({ token: 'B'.repeat(43), expiresAt: 0 }),
    ticketAuthority: authority,
  });

  const t = pairing.open();
  const bad = pairing.redeem(t.ticket, { pubkey: 'short' });
  assert.deepEqual(bad, { ok: false, reason: 'bad-pubkey' });

  // 票据仍可用 —— 错误的公钥不该消费一次性票据
  assert.equal(authority.verify(t.ticket).ok, true);
  const good = pairing.redeem(t.ticket, { pubkey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI-ok' });
  assert.equal(good.ok, true);
  assert.equal(good.fingerprint.length, 16);
});

test('无权威时退回内存 Map（兼容旧测试路径）', () => {
  const pairing = createPairing({
    issueToken: () => ({ token: 'C'.repeat(43), expiresAt: 0 }),
  });
  const t = pairing.open();
  assert.equal(pairing.pendingCount(), 1);
  assert.equal(pairing.redeem(t.ticket).ok, true);
  assert.equal(pairing.redeem(t.ticket).reason, 'used-ticket');
  assert.equal(pairing.redeem('Z'.repeat(43)).reason, 'unknown-ticket');
});
