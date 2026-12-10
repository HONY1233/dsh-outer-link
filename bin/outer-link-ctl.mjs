#!/usr/bin/env node
'use strict';

/**
 * `dsh-outer-link-ctl`：这台机器的外连管理命令行。
 *
 * 为什么要它：面板里那些「手填一段配置再点保存」的动作，在服务器/WSL 这类没有可点界面的
 * 环境里做不了；而能做这些事的人本来就有这台机器的 shell 权限。所以把同一批动作收成 CLI，
 * 底层仍然走宿主既有的控制面（回环 POST），不新增任何对外口子。
 *
 * 命令：
 *   status                          当前线路与运行状态
 *   config get | set k=v [...]      读写配置（set 需要宿主在跑）
 *   pair [--svg <路径>]             打印配对二维码
 *   tailnet setup [--serve]         写 tailnet 线路（默认直连 IP；--serve 用固定域名）
 *   tailnet status                  探测 Tailscale + 当前生效的 tailnet 线路
 *   tailnet remove                  清掉 tailnet 线路（有固定域名时顺带 serve reset）
 *   cf setup --token T --hostname H 建 Cloudflare 命名隧道（自动解析账号/域名）
 *   cf status                       读本机 Cloudflare 命名隧道标识（不含 token）
 *   cf remove --confirm             删隧道 + DNS 并清本机凭据（不可逆）
 *   doctor                          体检：宿主、LAN 代理、tailnet、cloudflared
 *
 * 全局：`--json` 输出机器可读 JSON；`--host-port <端口>` 指定宿主端口（默认 3080 或 DSH_WEB_PORT）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

/**
 * 找这台机器上 DSH 真正在用的数据目录。
 *
 * WSL 里跑的 CLI 常要管 **Windows 侧**那个 DSH（mirrored 网络下它们共享 127.0.0.1）。
 * 所以顺序是：显式 DSH_HOME → WSL 自己的 ~/.dsh → `/mnt/c/Users/<用户>/.dsh` 里第一个
 * 真正有 relay.json 的。找不到就留空，由 core 退回 ~/.dsh（写的时候才建）。
 */
function resolveDshHome() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME;
  const local = path.join(os.homedir(), '.dsh');
  if (fs.existsSync(path.join(local, 'relay.json'))) return local;
  if (fs.existsSync('/mnt/c/Users')) {
    const preferred = [process.env.USERNAME, process.env.USER].filter(value => typeof value === 'string' && value);
    let names = [];
    try { names = fs.readdirSync('/mnt/c/Users'); } catch { names = []; }
    for (const name of [...new Set([...preferred, ...names])]) {
      const dir = path.join('/mnt/c/Users', name, '.dsh');
      if (fs.existsSync(path.join(dir, 'relay.json'))) return dir;
    }
  }
  return '';
}

if (!process.env.DSH_HOME) {
  const detected = resolveDshHome();
  if (detected) process.env.DSH_HOME = detected;
}

const PKG_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = require('../lib/relay/core.js');
const { providerLinesOf } = require('../lib/relay/provider-lines.cjs');
const { configOf } = require('../lib/relay/config-store.js');
const tailnetDetect = require('../lib/tailnet/detect.cjs');
const tailnetProvision = require('../lib/tailnet/provision.cjs');
const cfProvision = require('../lib/cloudflared-named/provision.cjs');
const cfApi = require('../lib/cloudflared-named/api.cjs');

const USAGE = `用法：
  dsh-outer-link-ctl <命令> [选项]

命令：
  status                              当前线路与运行状态
  config get                          打印生效配置（密钥打码）
  config set <键>=<值> [<键>=<值>...]  改配置（需要宿主在跑）
  pair [--svg <路径>] [--tailnet] [--save] [--compact] [--check] [--json]
                                      打印配对二维码（--tailnet 自动带 tailnet 地址）
  tailnet setup [--serve]             tailnet 线路：默认直连 IP，--serve 走固定域名
  tailnet status                      探测 Tailscale 与当前生效的 tailnet 线路
  tailnet remove                      清掉 tailnet 线路
  cf setup --token <T> --hostname <H> [--port <P>] [--account <A>] [--zone <Z>]
                                      建 Cloudflare 命名隧道（缺省自动解析账号/域名）
  cf status                           Cloudflare 命名隧道标识（不含 token）
  cf remove --confirm                删隧道与 DNS，并清本机凭据（不可逆）
  doctor                              体检

全局选项：
  --json            机器可读输出
  --host-port <P>   宿主端口（默认 3080，或环境变量 DSH_WEB_PORT）
  -h, --help        帮助`;

class CliError extends Error {
  constructor(message, code = 'cli-error', extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}

function parseArgs(argv) {
  const flags = {};
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') { flags.json = true; continue; }
    if (arg === '--serve') { flags.serve = true; continue; }
    if (arg === '--confirm') { flags.confirm = true; continue; }
    if (arg === '--help' || arg === '-h') { flags.help = true; continue; }
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) { flags[key] = true; continue; }
      flags[key] = next;
      index += 1;
      continue;
    }
    positionals.push(arg);
  }
  return { flags, positionals };
}

function hostPortOf(flags) {
  const explicit = Number(flags['host-port']);
  if (Number.isInteger(explicit) && explicit > 0) return explicit;
  const env = Number(process.env.DSH_WEB_PORT);
  if (Number.isInteger(env) && env > 0) return env;
  return 3080;
}

function stateExists() {
  return fs.existsSync(core.STATE_FILE);
}

function loadStateOrFail() {
  if (!stateExists()) {
    throw new CliError(`这台机器上还没跑过这个插件（找不到 ${core.STATE_FILE}）。先启动一次 DSH，让它建好状态文件。`, 'no-state');
  }
  return core.loadState();
}

async function fetchJson(url, { method = 'GET', body, timeout = 3000 } = {}) {
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    let json = null;
    try { json = await response.json(); } catch { /* 非 JSON 按 null 处理 */ }
    return { ok: response.ok, status: response.status, json };
  } catch (error) {
    return { ok: false, status: 0, json: null, error: error?.cause?.code || error?.code || String(error?.message || error) };
  }
}

/** 把 tailnet/其它运行时字段写进宿主；宿主没在跑时退回直接落盘（下次启动生效）。 */
async function applyRuntime(patch, flags) {
  const port = hostPortOf(flags);
  const result = await fetchJson(`http://127.0.0.1:${port}/api/relay/config`, { method: 'POST', body: patch, timeout: 1500 });
  if (result.ok) {
    // 宿主答了 200 不等于认识这些字段：旧版插件会静默丢掉不认识的键。回读落盘确认，
    // 没写进去就退回直接落盘（并标记需要重启），不制造「CLI 说成功、实际没变」。
    const persisted = fs.existsSync(core.STATE_FILE) ? core.loadState() : null;
    const written = persisted && Object.keys(patch).every((key) => JSON.stringify(persisted[key]) === JSON.stringify(patch[key]));
    if (written) return { applied: true, via: 'host', port };
    const state = core.loadState();
    Object.assign(state, patch);
    core.saveState(state);
    return { applied: false, via: 'file', restartRequired: true, reason: 'host-ignored' };
  }
  if (result.status > 0) {
    // 宿主答了但拒绝：把它的错误如实带出来，不要再偷偷落盘绕过校验。
    const message = result.json?.error?.message || `宿主拒绝了这次写入（HTTP ${result.status}）`;
    throw new CliError(message, result.json?.error?.code || 'host-rejected');
  }
  // 连不上宿主：直接写 relay.json，等下次启动由插件读入。
  const state = core.loadState();
  Object.assign(state, patch);
  core.saveState(state);
  return { applied: false, via: 'file', restartRequired: true, reason: result.error };
}

function maskSecret(value) {
  return typeof value === 'string' && value ? '***' : (value || '');
}

function printJson(data) {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

function humanLines(lines) {
  process.stdout.write(`${lines.join('\n')}\n`);
}

// ── status ─────────────────────────────────────────────────────────────────
async function cmdStatus(flags) {
  const state = stateExists() ? core.loadState() : null;
  const tailnet = tailnetDetect.readStatus();
  const lines = state ? providerLinesOf(state) : [];
  const meta = cfProvision.readMeta();
  const lanPort = state ? tailnetProvision.lanPortOf(state) : tailnetProvision.DEFAULT_LAN_PORT;
  const health = await fetchJson(`http://127.0.0.1:${lanPort}/api/mobile/v1/health`, { timeout: 1200 });
  const effective = state ? tailnetProvision.effectiveUrl(state) : { url: '', mode: '' };
  const data = {
    ok: true,
    stateFile: core.STATE_FILE,
    initialized: Boolean(state),
    enabled: Boolean(state?.enabled),
    lanPort,
    lanProxyReachable: health.status === 200 || health.status === 401,
    lines,
    tailnet: {
      available: Boolean(tailnet.available),
      running: Boolean(tailnet.running),
      dnsName: tailnet.dnsName || '',
      ipv4: tailnet.ipv4 || '',
      directUrl: state?.tailnetUrl || '',
      serveUrl: state?.tailnetServeUrl || '',
      effective: effective.url,
      mode: effective.mode,
    },
    cloudflare: meta ? { configured: true, hostname: meta.hostname, url: meta.url, mode: meta.mode, tunnelId: meta.tunnelId } : { configured: false },
  };
  if (flags.json) return printJson(data);
  const out = [];
  out.push(`状态文件：${core.STATE_FILE}${state ? '' : '（还没初始化）'}`);
  out.push(`远程控制：${state?.enabled ? '已启用' : '未启用'}`);
  out.push(`局域网代理：127.0.0.1:${lanPort} ${data.lanProxyReachable ? '可连' : '连不上'}`);
  if (lines.length) {
    out.push('上报线路：');
    for (const line of lines) out.push(`  - ${line.name || '线路'} ${line.url} (${line.transport})`);
  } else {
    out.push('上报线路：（暂无）');
  }
  out.push(`tailnet：${data.tailnet.effective || '未配置'}${data.tailnet.mode ? `（${data.tailnet.mode}）` : ''}`);
  out.push(`Cloudflare：${meta ? `${meta.url}（${meta.mode}）` : '未配置'}`);
  humanLines(out);
  return 0;
}

// ── config ─────────────────────────────────────────────────────────────────
async function cmdConfig(flags, positionals) {
  const action = positionals[1];
  if (action === 'get') {
    const state = loadStateOrFail();
    const cfg = configOf(state);
    cfg.registerSecret = maskSecret(cfg.registerSecret);
    if (flags.json) return printJson({ ok: true, config: cfg });
    humanLines(Object.entries(cfg).map(([key, value]) => `${key} = ${typeof value === 'object' ? JSON.stringify(value) : value}`));
    return 0;
  }
  if (action === 'set') {
    const pairs = positionals.slice(2);
    if (!pairs.length) throw new CliError('config set 需要至少一个 key=value', 'bad-args');
    const patch = {};
    for (const pair of pairs) {
      const at = pair.indexOf('=');
      if (at <= 0) throw new CliError(`看不懂这一项：${pair}（要 key=value）`, 'bad-args');
      const key = pair.slice(0, at).trim();
      const raw = pair.slice(at + 1).trim();
      patch[key] = raw === 'true' ? true : raw === 'false' ? false : (/^-?\d+$/.test(raw) ? Number(raw) : raw);
    }
    const result = await applyRuntime(patch, flags);
    if (flags.json) return printJson({ ok: true, ...result, patch });
    humanLines([result.applied ? '已写入并生效' : '宿主没在跑，已写入 relay.json（重启 DSH 后生效）']);
    return 0;
  }
  throw new CliError('config 只支持 get / set', 'bad-args');
}

// ── pair ───────────────────────────────────────────────────────────────────
function cmdPair(flags) {
  const args = [path.join(PKG_DIR, 'lib', 'cli', 'pair.cjs')];
  if (typeof flags.svg === 'string' && flags.svg) args.push('--svg', flags.svg);
  for (const name of ['tailnet', 'save', 'compact', 'check', 'json']) {
    if (flags[name] === true) args.push(`--${name}`);
  }
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  return result.status === 0 ? 0 : 1;
}

// ── tailnet ────────────────────────────────────────────────────────────────
function tailnetUnavailable(tailnet) {
  if (!tailnet.available) {
    const detail = tailnet.reason === 'not-installed'
      ? '找不到 tailscale（装好后确认 tailscale 在 PATH，或设置 TAILSCALE_BIN）'
      : `读不到 Tailscale 状态（${tailnet.reason}）`;
    throw new CliError(detail, 'tailnet-unavailable');
  }
  if (!tailnet.running) throw new CliError(`Tailscale 没在运行（BackendState=${tailnet.backendState || 'unknown'}）`, 'tailnet-not-running');
}

async function cmdTailnet(flags, positionals) {
  const action = positionals[1] || 'status';
  if (action === 'setup') {
    const state = loadStateOrFail();
    const tailnet = tailnetDetect.readStatus();
    tailnetUnavailable(tailnet);
    const lanPort = tailnetProvision.lanPortOf(state);
    let plan;
    try {
      plan = tailnetProvision.setupPlan(tailnet, { lanPort, serve: Boolean(flags.serve) }, {
        enableServe: (binary, port) => tailnetDetect.serveEnable(binary, port),
      });
    } catch (error) {
      throw new CliError(`开启固定域名失败：${error?.message || error}。到 Tailscale 管理后台确认已启用 HTTPS 证书后再试。`, 'tailnet-serve-failed');
    }
    const applied = await applyRuntime(plan.patch, flags);
    const effective = plan.patch.tailnetServeUrl || plan.patch.tailnetUrl;
    const data = { ok: true, ...plan.patch, effective, mode: plan.patch.tailnetServeUrl ? 'serve' : 'direct', ...applied, warnings: plan.warnings };
    if (flags.json) return printJson(data);
    humanLines([
      `tailnet 线路：${effective}`,
      `模式：${data.mode === 'serve' ? '固定域名（tailscale serve）' : '默认直连 IP'}`,
      applied.applied ? '已写入并生效' : '宿主没在跑，已写入 relay.json（重启 DSH 后生效）',
      ...plan.warnings,
    ]);
    return 0;
  }
  if (action === 'status') {
    const state = stateExists() ? core.loadState() : null;
    const tailnet = tailnetDetect.readStatus();
    const effective = state ? tailnetProvision.effectiveUrl(state) : { url: '', mode: '' };
    const reachable = effective.url
      ? await fetchJson(`${effective.url}/api/mobile/v1/health`, { timeout: 1500 })
      : { status: 0 };
    const serveConfig = tailnet.available && tailnet.binary ? tailnetDetect.readServeStatus(tailnet.binary) : null;
    const data = {
      ok: true,
      available: Boolean(tailnet.available),
      running: Boolean(tailnet.running),
      dnsName: tailnet.dnsName || '',
      ipv4: tailnet.ipv4 || '',
      directUrl: state?.tailnetUrl || '',
      serveUrl: state?.tailnetServeUrl || '',
      effective: effective.url,
      mode: effective.mode,
      reachable: reachable.status === 200 || reachable.status === 401,
      serveConfigured: Boolean(serveConfig),
    };
    if (flags.json) return printJson(data);
    humanLines([
      `Tailscale：${tailnet.available ? (tailnet.running ? '运行中' : '未运行') : '未安装/不可用'}`,
      `节点名：${tailnet.dnsName || '（无）'}`,
      `tailnet IP：${tailnet.ipv4 || '（无）'}`,
      `默认档：${state?.tailnetUrl || '未配置'}`,
      `固定域名档：${state?.tailnetServeUrl || '未配置'}`,
      `生效线路：${effective.url || '未配置'}${effective.mode ? `（${effective.mode}）` : ''}`,
      `健康检查：${data.reachable ? '可连' : '连不上'}`,
      `serve 配置：${data.serveConfigured ? '有' : '无'}`,
    ]);
    return 0;
  }
  if (action === 'remove') {
    loadStateOrFail();
    const tailnet = tailnetDetect.readStatus();
    if (tailnet.available && tailnet.binary && stateExists()) {
      const state = core.loadState();
      if (state.tailnetServeUrl) {
        try { tailnetDetect.serveReset(tailnet.binary); } catch { /* serve 清不掉不挡本地清理 */ }
      }
    }
    const applied = await applyRuntime(tailnetProvision.removePatch(), flags);
    if (flags.json) return printJson({ ok: true, ...applied });
    humanLines([applied.applied ? 'tailnet 线路已清掉' : '宿主没在跑，已写回 relay.json（重启 DSH 后生效）']);
    return 0;
  }
  throw new CliError(`tailnet 只支持 setup / status / remove，收到 ${action}`, 'bad-args');
}

// ── cf ─────────────────────────────────────────────────────────────────────
function pickZone(zones, hostname) {
  const host = String(hostname || '').toLowerCase();
  let best = null;
  for (const zone of Array.isArray(zones) ? zones : []) {
    const name = zone && typeof zone.name === 'string' ? zone.name.toLowerCase() : '';
    if (!name) continue;
    if (host === name || host.endsWith(`.${name}`)) {
      if (!best || name.length > best.name.length) best = { id: zone.id, name };
    }
  }
  return best;
}

async function cmdCf(flags, positionals) {
  const action = positionals[1] || 'status';
  if (action === 'setup') {
    const token = String(flags.token || process.env.CF_API_TOKEN || '').trim();
    const hostname = String(flags.hostname || '').trim().toLowerCase();
    if (!token) throw new CliError('缺 --token（或环境变量 CF_API_TOKEN）', 'bad-args');
    if (!hostname) throw new CliError('缺 --hostname（如 tunnel.example.com）', 'bad-args');
    const state = stateExists() ? core.loadState() : null;
    const localPort = Number(flags.port) || (state ? tailnetProvision.lanPortOf(state) : 51887);

    // 账号 / 域名自动解析：token 有权限时不需要用户去后台抄 ID。
    let accountId = String(flags.account || '').trim();
    let zoneId = String(flags.zone || '').trim();
    if (!accountId) {
      const accounts = await cfApi.listAccounts(token);
      if (!Array.isArray(accounts) || !accounts.length) throw new CliError('这个 token 下没有可用的 Cloudflare 账号', 'CF_ACCOUNT_MISSING');
      accountId = String(accounts[0].id || '');
    }
    if (!zoneId) {
      const zones = await cfApi.listZones(token);
      const picked = pickZone(zones, hostname);
      if (!picked) throw new CliError(`这个 token 下找不到能覆盖 ${hostname} 的域名（zone）`, 'CF_ZONE_MISSING');
      zoneId = String(picked.id || '');
    }

    // 优先让正在跑的宿主建（它会同时起 cloudflared 并回写地址）；宿主没跑就本地建好后等重启。
    const port = hostPortOf(flags);
    const viaHost = await fetchJson(`http://127.0.0.1:${port}/api/cloudflare/named/configure`, {
      method: 'POST',
      body: { mode: 'api', apiToken: token, accountId, zoneId, hostname, localPort },
      timeout: 20000,
    });
    if (viaHost.ok) {
      const data = { ok: true, via: 'host', hostname, localPort, accountId, zoneId, status: viaHost.json };
      if (flags.json) return printJson(data);
      humanLines([`Cloudflare 命名隧道已配置：https://${hostname}`, '宿主已启动 cloudflared，手机可直接使用这条固定域名。']);
      return 0;
    }
    if (viaHost.status > 0) {
      const message = viaHost.json?.error?.message || `宿主拒绝了这次配置（HTTP ${viaHost.status}）`;
      throw new CliError(message, viaHost.json?.error?.code || 'cf-host-rejected');
    }

    const result = await cfProvision.provisionWithApi({ apiToken: token, accountId, zoneId, hostname, localPort });
    cfProvision.writeMeta({
      mode: result.mode, hostname: result.hostname, url: result.url, localPort: result.localPort, tunnelId: result.id,
    });
    cfProvision.writeCredentials({ ...result.credentials, tunnelToken: result.tunnelToken, tunnelId: result.id });
    await applyRuntime({ cloudflareNamedUrl: result.url }, flags);
    const data = { ok: true, via: 'file', hostname: result.hostname, url: result.url, localPort: result.localPort, restartRequired: true };
    if (flags.json) return printJson(data);
    humanLines([`已在 Cloudflare 建好隧道：${result.url}`, '宿主没在跑，配置已落盘；重启 DSH 后 cloudflared 会自动连上。']);
    return 0;
  }
  if (action === 'status') {
    const meta = cfProvision.readMeta();
    const data = meta
      ? { ok: true, configured: true, mode: meta.mode, hostname: meta.hostname, url: meta.url, localPort: meta.localPort, tunnelId: meta.tunnelId }
      : { ok: true, configured: false };
    if (flags.json) return printJson(data);
    humanLines(meta
      ? [`Cloudflare 命名隧道：${meta.url}`, `模式：${meta.mode}`, `hostname：${meta.hostname}`, `本机端口：${meta.localPort}`]
      : ['Cloudflare 命名隧道：未配置']);
    return 0;
  }
  if (action === 'remove') {
    if (!flags.confirm) throw new CliError('删除会同时移除云端隧道与 DNS 记录，请加 --confirm', 'confirm-required');
    const port = hostPortOf(flags);
    const viaHost = await fetchJson(`http://127.0.0.1:${port}/api/cloudflare/named/remove`, { method: 'POST', body: { confirm: true }, timeout: 20000 });
    if (viaHost.ok) {
      if (flags.json) return printJson({ ok: true, via: 'host' });
      humanLines(['Cloudflare 命名隧道已删除']);
      return 0;
    }
    if (viaHost.status > 0) {
      throw new CliError(viaHost.json?.error?.message || `宿主拒绝了删除（HTTP ${viaHost.status}）`, viaHost.json?.error?.code || 'cf-host-rejected');
    }
    const meta = cfProvision.readMeta();
    const creds = cfProvision.readCredentials();
    if (meta && meta.mode === 'api' && creds && creds.apiToken && creds.accountId && meta.tunnelId) {
      await cfApi.deleteTunnel(creds.apiToken, creds.accountId, meta.tunnelId);
    }
    cfProvision.clearAll();
    await applyRuntime({ cloudflareNamedUrl: '' }, flags);
    if (flags.json) return printJson({ ok: true, via: 'file' });
    humanLines(['Cloudflare 命名隧道与本机凭据已删除']);
    return 0;
  }
  throw new CliError(`cf 只支持 setup / status / remove，收到 ${action}`, 'bad-args');
}

// ── doctor ─────────────────────────────────────────────────────────────────
async function cmdDoctor(flags) {
  const checks = [];
  const major = Number(String(process.versions.node).split('.')[0]);
  checks.push({ name: 'node', ok: major >= 18, detail: process.versions.node });
  checks.push({ name: 'relay.json', ok: stateExists(), detail: core.STATE_FILE });
  const state = stateExists() ? core.loadState() : null;
  const lanPort = state ? tailnetProvision.lanPortOf(state) : tailnetProvision.DEFAULT_LAN_PORT;
  const hostPort = hostPortOf(flags);
  const health = await fetchJson(`http://127.0.0.1:${hostPort}/api/mobile/v1/health`, { timeout: 1500 });
  checks.push({ name: '宿主', ok: health.status === 200 || health.status === 401 || health.status === 404, detail: `127.0.0.1:${hostPort}` });
  const lan = await fetchJson(`http://127.0.0.1:${lanPort}/api/mobile/v1/health`, { timeout: 1500 });
  checks.push({ name: 'LAN 代理', ok: lan.status === 200 || lan.status === 401, detail: `127.0.0.1:${lanPort}` });
  const tailnet = tailnetDetect.readStatus();
  checks.push({ name: 'Tailscale', ok: Boolean(tailnet.available && tailnet.running), detail: tailnet.dnsName || tailnet.ipv4 || tailnet.reason || '' });
  const meta = cfProvision.readMeta();
  checks.push({ name: 'Cloudflare 命名隧道', ok: true, detail: meta ? meta.url : '未配置（可选）' });
  const data = { ok: checks.every(check => check.ok), checks };
  if (flags.json) return printJson(data);
  humanLines(checks.map(check => `${check.ok ? '✔' : '✖'} ${check.name}  ${check.detail}`));
  return data.ok ? 0 : 1;
}

async function main(argv) {
  const { flags, positionals } = parseArgs(argv);
  if (flags.help || positionals.length === 0) {
    humanLines(USAGE.split('\n'));
    return flags.help ? 0 : 1;
  }
  const command = positionals[0];
  switch (command) {
    case 'status': return cmdStatus(flags);
    case 'config': return cmdConfig(flags, positionals);
    case 'pair': return cmdPair(flags);
    case 'tailnet': return cmdTailnet(flags, positionals);
    case 'cf': return cmdCf(flags, positionals);
    case 'doctor': return cmdDoctor(flags);
    default:
      throw new CliError(`不认识的命令：${command}\n\n${USAGE}`, 'bad-command');
  }
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = Number.isInteger(code) ? code : 0;
}).catch((error) => {
  const payload = { ok: false, code: error?.code || 'cli-error', message: error?.message || String(error), ...(error?.extra || {}) };
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
  } else {
    process.stderr.write(`${payload.message}\n`);
  }
  process.exitCode = 1;
});
