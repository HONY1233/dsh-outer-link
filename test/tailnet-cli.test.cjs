// tailnet 线路与 CLI 的守卫：探测解析、两档地址、上报优先级，以及命令行的基本骨架。
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const detect = require('../lib/tailnet/detect.cjs');
const provision = require('../lib/tailnet/provision.cjs');

const PKG_DIR = path.join(__dirname, '..');
const CLI = path.join(PKG_DIR, 'bin', 'outer-link-ctl.mjs');

test('detect：解析 status --json，去掉 MagicDNS 末尾的点，优先 100.x IPv4', () => {
  const status = detect.normalizeStatus('/x/tailscale.exe', {
    BackendState: 'Running',
    Self: {
      DNSName: 'desktop-gr3ed71.taileb539c.ts.net.',
      TailscaleIPs: ['fd7a:115c:a1e0::1', '100.66.8.3'],
      Online: true,
    },
  });
  assert.equal(status.available, true);
  assert.equal(status.running, true);
  assert.equal(status.dnsName, 'desktop-gr3ed71.taileb539c.ts.net');
  assert.equal(status.ipv4, '100.66.8.3');
  assert.equal(status.ipv6, 'fd7a:115c:a1e0::1');
});

test('detect：readStatus 用注入的 exec，不碰真实 tailscaled', () => {
  const calls = [];
  const status = detect.readStatus({
    exists: () => true,
    exec: (bin, args) => {
      calls.push([bin, args]);
      return JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'n.ts.net.', TailscaleIPs: ['100.1.2.3'], Online: true } });
    },
  });
  assert.equal(status.running, true);
  assert.equal(status.ipv4, '100.1.2.3');
  assert.deepEqual(calls[0][1], ['status', '--json']);
});

test('detect：都跑不通时返回 not-installed，并带上试过的路径', () => {
  const status = detect.readStatus({ exists: () => false, exec: () => { throw new Error('nope'); } });
  assert.equal(status.available, false);
  assert.equal(status.reason, 'not-installed');
  assert.ok(Array.isArray(status.tried) && status.tried.length > 0);
});

test('detect：serveEnable 用 --bg 挂端口并回读 serve 配置', () => {
  const calls = [];
  const exec = (bin, args) => {
    calls.push(args);
    if (args[0] === 'serve' && args[1] === 'status') return JSON.stringify({ Web: { 'n.ts.net:443': {} } });
    return '';
  };
  const config = detect.serveEnable('/x/tailscale.exe', 51887, { exec });
  assert.deepEqual(calls[0], ['serve', '--bg', '51887']);
  assert.ok(config && config.Web);
});

test('detect：serve 空配置 {} 视为未配置', () => {
  assert.equal(detect.readServeStatus('/x/tailscale.exe', { exec: () => '{}' }), null);
});

test('provision：端口兜底与两档地址', () => {
  assert.equal(provision.lanPortOf({ lanPort: 0 }), 51887);
  assert.equal(provision.lanPortOf({ lanPort: 6000 }), 6000);
  const status = { ipv4: '100.66.8.3', dnsName: 'desktop-gr3ed71.taileb539c.ts.net' };
  assert.equal(provision.directUrl(status, 51887), 'http://100.66.8.3:51887');
  assert.equal(provision.serveUrl(status), 'https://desktop-gr3ed71.taileb539c.ts.net');
});

test('provision：生效线路固定域名优先，其次直连，最后空', () => {
  assert.deepEqual(provision.effectiveUrl({ tailnetServeUrl: 'https://n.ts.net', tailnetUrl: 'http://100.1.2.3:51887' }), { url: 'https://n.ts.net', mode: 'serve' });
  assert.deepEqual(provision.effectiveUrl({ tailnetUrl: 'http://100.1.2.3:51887' }), { url: 'http://100.1.2.3:51887', mode: 'direct' });
  assert.deepEqual(provision.effectiveUrl({}), { url: '', mode: '' });
});

test('provision：默认档只写直连，serve 档会开 serve 并写固定域名', () => {
  const status = { binary: '/x/tailscale.exe', ipv4: '100.66.8.3', dnsName: 'n.ts.net' };
  const direct = provision.setupPlan(status, { lanPort: 51887, serve: false });
  assert.deepEqual(direct.patch, { tailnetUrl: 'http://100.66.8.3:51887', tailnetServeUrl: '' });

  const calls = [];
  const fixed = provision.setupPlan(status, { lanPort: 51887, serve: true }, { enableServe: (bin, port) => calls.push([bin, port]) });
  assert.deepEqual(calls, [['/x/tailscale.exe', 51887]]);
  assert.deepEqual(fixed.patch, { tailnetUrl: 'http://100.66.8.3:51887', tailnetServeUrl: 'https://n.ts.net' });
});

test('provider-lines：Tailscale 线路进清单，且固定域名压过直连 IP', () => {
  const { providerLinesOf } = require('../lib/relay/provider-lines.cjs');
  const direct = providerLinesOf({ tailnetUrl: 'http://100.66.8.3:51887' });
  assert.deepEqual(direct.find(line => line.name === 'Tailscale'), { url: 'http://100.66.8.3:51887', name: 'Tailscale', transport: 'http' });
  const serve = providerLinesOf({ tailnetUrl: 'http://100.66.8.3:51887', tailnetServeUrl: 'https://n.ts.net' });
  const rows = serve.filter(line => line.name === 'Tailscale');
  assert.equal(rows.length, 1, '两档只报一条');
  assert.equal(rows[0].url, 'https://n.ts.net');
});

test('core：默认状态带 tailnet 两格且为空', () => {
  const core = require('../lib/relay/core.js');
  const state = core.defaultState();
  assert.equal(state.tailnetUrl, '');
  assert.equal(state.tailnetServeUrl, '');
});

test('cf api：listAccounts / listZones 只打固定子路径', async () => {
  const api = require('../lib/cloudflared-named/api.cjs');
  const seen = [];
  const fetchImpl = async (url, options) => {
    seen.push([options.method, url]);
    return { ok: true, status: 200, json: async () => ({ success: true, result: [] }) };
  };
  await api.listAccounts('tok', { fetchImpl });
  await api.listZones('tok', '', { fetchImpl });
  assert.deepEqual(seen[0], ['GET', 'https://api.cloudflare.com/client/v4/accounts']);
  assert.equal(seen[1][0], 'GET');
  assert.match(seen[1][1], /^https:\/\/api\.cloudflare\.com\/client\/v4\/zones\?per_page=50$/);
});

test('pairing-compact：瘦身码只留一条，优先 tailnet，否则退回中转', () => {
  const { compactPayload } = require('../lib/relay/pairing-compact.cjs');
  const { pairingHasAddress, pairingText } = require('../lib/relay/pairing-payload.cjs');
  const payload = {
    type: 'dsh-pair', version: 1, name: 'host', instanceId: 'inst', code: '123456', proto: 2, ticket: 't',
    relayUrl: 'https://relay.example',
    lanUrls: ['http://192.168.0.101:51887', 'http://100.66.8.3:51887'],
    ipv6Candidates: ['http://[240e::1]:51887'],
    tcpUrl: 'host.example:51887',
    directUrl: 'http://direct.example',
    routes: [
      { url: 'http://100.66.8.3:51887', name: 'Tailscale', transport: 'http' },
      { url: 'wss://broker.example:8084/mqtt', name: 'MQTT', transport: 'mqtt' },
    ],
  };

  const tailnet = compactPayload(payload, { preferTailnet: true });
  assert.deepEqual(tailnet.lanUrls, ['http://100.66.8.3:51887']);
  assert.equal(tailnet.relayUrl, undefined);
  assert.equal(tailnet.routes, undefined);
  assert.equal(tailnet.ipv6Candidates, undefined);
  assert.equal(tailnet.tcpUrl, undefined);
  assert.equal(tailnet.directUrl, undefined);
  assert.equal(pairingHasAddress(tailnet), true, '瘦身后仍要有可用地址');
  assert.ok(pairingText(tailnet).length < pairingText(payload).length, '瘦身码必须更短');

  const relay = compactPayload(payload);
  assert.equal(relay.relayUrl, 'https://relay.example');
  assert.equal(relay.lanUrls, undefined);
});

test('CLI：--help 出用法，未知命令非零退出', () => {
  const help = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /tailnet setup/);

  const unknown = spawnSync(process.execPath, [CLI, 'nope'], { encoding: 'utf8' });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /不认识的命令/);
});

test('CLI：config get --json 读得到 tailnet 字段', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ctl-'));
  try {
    const prev = process.env.DSH_HOME;
    process.env.DSH_HOME = home;
    delete require.cache[require.resolve('../lib/shared/paths.js')];
    delete require.cache[require.resolve('../lib/relay/core.js')];
    const core = require('../lib/relay/core.js');
    const state = core.defaultState();
    state.tailnetUrl = 'http://100.66.8.3:51887';
    core.saveState(state);

    const run = spawnSync(process.execPath, [CLI, 'config', 'get', '--json'], {
      encoding: 'utf8',
      env: { ...process.env, DSH_HOME: home },
    });
    assert.equal(run.status, 0, run.stderr);
    const payload = JSON.parse(run.stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.config.tailnetUrl, 'http://100.66.8.3:51887');

    if (prev === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prev;
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
