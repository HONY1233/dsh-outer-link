// 自动线路编排的决策：能自动就自动，但绝不覆盖用户已配的地址。
'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { decideAutoLines } = require('../lib/relay/auto-lines.cjs');

const running = { available: true, running: true, ipv4: '100.66.8.3', dnsName: 'n.ts.net' };

test('没有 Tailscale：跳过，不写任何东西', () => {
  const out = decideAutoLines({ state: { lanPort: 51887 }, tailnet: { available: false }, autoTailnet: true, autoCloudflare: false });
  assert.deepEqual(out.patch, {});
  assert.equal(out.decisions.find(row => row.line === 'tailnet').reason, 'tailscale-unavailable');
});

test('Tailscale 没在跑：跳过', () => {
  const out = decideAutoLines({ state: {}, tailnet: { available: true, running: false }, autoTailnet: true, autoCloudflare: false });
  assert.deepEqual(out.patch, {});
  assert.equal(out.decisions.find(row => row.line === 'tailnet').reason, 'tailscale-not-running');
});

test('在跑且没配过：按局域网端口写直连地址', () => {
  const out = decideAutoLines({ state: { lanPort: 51999 }, tailnet: running, autoTailnet: true, autoCloudflare: false });
  assert.equal(out.patch.tailnetUrl, 'http://100.66.8.3:51999');
  assert.equal(out.decisions.find(row => row.line === 'tailnet').action, 'write');
});

test('已经配过直连或固定域名：尊重现值，不覆盖', () => {
  const direct = decideAutoLines({ state: { lanPort: 51887, tailnetUrl: 'http://100.1.1.1:51887' }, tailnet: running, autoTailnet: true, autoCloudflare: false });
  assert.deepEqual(direct.patch, {});
  assert.equal(direct.decisions.find(row => row.line === 'tailnet').action, 'keep');

  const serve = decideAutoLines({ state: { tailnetServeUrl: 'https://n.ts.net' }, tailnet: running, autoTailnet: true, autoCloudflare: false });
  assert.deepEqual(serve.patch, {});
  assert.equal(serve.decisions.find(row => row.line === 'tailnet').action, 'keep');
});

test('开关关掉：即使能探测也不用', () => {
  const out = decideAutoLines({ state: {}, tailnet: running, autoTailnet: false, autoCloudflare: false });
  assert.deepEqual(out.patch, {});
  assert.equal(out.decisions.find(row => row.line === 'tailnet').reason, 'disabled');
});

test('命名隧道：有凭据且开关开才自动拉起', () => {
  const off = decideAutoLines({ state: {}, tailnet: { available: false }, autoTailnet: false, autoCloudflare: true, cloudflareConfigured: true });
  assert.deepEqual(off.actions, ['start-cloudflare-named']);

  const none = decideAutoLines({ state: {}, tailnet: { available: false }, autoTailnet: false, autoCloudflare: true, cloudflareConfigured: false });
  assert.deepEqual(none.actions, []);
  assert.equal(none.decisions.find(row => row.line === 'cloudflare-named').reason, 'not-configured');

  const disabled = decideAutoLines({ state: {}, tailnet: { available: false }, autoTailnet: false, autoCloudflare: false, cloudflareConfigured: true });
  assert.deepEqual(disabled.actions, []);
});

// ── 2026-12-10：运行时闭环之后的两处新语义 ──────────────────────────────────
// 一、自己写的地址要跟着 IP / 端口走，用户手填的不许碰；
// 二、命名隧道的决策要看得见运行态，不再盲发 start。

test('自己写下的地址：IP 变了就跟着改写，并记新的「我们写的」值', () => {
  const out = decideAutoLines({
    state: { lanPort: 51887, tailnetUrl: 'http://100.1.1.1:51887', tailnetAutoUrl: 'http://100.1.1.1:51887' },
    tailnet: running,
    autoTailnet: true,
    autoCloudflare: false,
  });
  assert.equal(out.patch.tailnetUrl, 'http://100.66.8.3:51887');
  assert.equal(out.patch.tailnetAutoUrl, 'http://100.66.8.3:51887');
  assert.equal(out.decisions.find(row => row.line === 'tailnet').reason, 'address-changed');
});

test('自己写下的地址没变：什么都不写（不重复落盘）', () => {
  const out = decideAutoLines({
    state: { lanPort: 51887, tailnetUrl: 'http://100.66.8.3:51887', tailnetAutoUrl: 'http://100.66.8.3:51887' },
    tailnet: running,
    autoTailnet: true,
    autoCloudflare: false,
  });
  assert.deepEqual(out.patch, {});
  assert.equal(out.decisions.find(row => row.line === 'tailnet').reason, 'up-to-date');
});

test('用户手填的地址（没有 auto 记录）：即使 IP 变了也保留', () => {
  const out = decideAutoLines({
    state: { lanPort: 51887, tailnetUrl: 'http://100.1.1.1:51887' },
    tailnet: running,
    autoTailnet: true,
    autoCloudflare: false,
  });
  assert.deepEqual(out.patch, {});
  assert.equal(out.decisions.find(row => row.line === 'tailnet').action, 'keep');
});

test('命名隧道：跑着 / 启动中 / 用户断开 都不发 start', () => {
  const base = { state: {}, tailnet: { available: false }, autoTailnet: false, autoCloudflare: true };
  const runningCf = decideAutoLines({ ...base, cloudflare: { configured: true, running: true, enabled: true } });
  assert.deepEqual(runningCf.actions, []);
  assert.equal(runningCf.decisions.find(row => row.line === 'cloudflare-named').reason, 'already-running');

  const starting = decideAutoLines({ ...base, cloudflare: { configured: true, starting: true, enabled: true } });
  assert.deepEqual(starting.actions, []);
  assert.equal(starting.decisions.find(row => row.line === 'cloudflare-named').reason, 'in-progress');

  const stopped = decideAutoLines({ ...base, cloudflare: { configured: true, running: false, enabled: false, userStopped: true } });
  assert.deepEqual(stopped.actions, []);
  assert.equal(stopped.decisions.find(row => row.line === 'cloudflare-named').reason, 'user-stopped');
});

test('命名隧道：enabled 但没在跑，按「恢复」算', () => {
  const out = decideAutoLines({
    state: {}, tailnet: { available: false }, autoTailnet: false, autoCloudflare: true,
    cloudflare: { configured: true, running: false, enabled: true },
  });
  assert.deepEqual(out.actions, ['start-cloudflare-named']);
  assert.equal(out.decisions.find(row => row.line === 'cloudflare-named').reason, 'recover');
});
