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
