#!/usr/bin/env node
// 2026-11-24：可用地址判定改调 pairingHasAddress（服务商线路也算），并把服务商线路打进终端清单。
'use strict';

/**
 * 在终端里把配对二维码打出来（`dsh-mobile-plugin-pair`）。
 *
 * 为什么需要它：二维码那条路由只在本机屏幕或者两小时窗口里给码，而**服务器部署**上
 * 「本机屏幕」这个概念是空的 —— 那台机器的设置页往往开不了，人也够不到它的回环地址。
 * 能在服务器终端里敲命令的人本来就有这台机器的权限，把码打给他，信任量级与「在本机屏幕
 * 上看码」相同，也不新增任何对外的口子。
 *
 * 载荷与面板同一份（`../relay/pairing-payload.cjs`），所以打出来的码一定和面板里那张能
 * 配上同一台机器；这里只负责画图与说人话，不碰配对流程。
 *
 * 用法：
 *   dsh-mobile-plugin-pair              在终端里打出二维码
 *   dsh-mobile-plugin-pair --svg qr.svg 另外存一份 SVG（终端太窄、想发给别人时用）
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const QRCode = require('qrcode');

// WSL 里常要管 Windows 侧那个 DSH（mirrored 网络共享回环）。与 ctl 同一套顺序：
// 显式 DSH_HOME → 本机 ~/.dsh → /mnt/c/Users/<用户>/.dsh 里第一个真有 relay.json 的。
// 必须在 require core 之前定好，core.STATE_FILE 是加载时算出来的。
if (!process.env.DSH_HOME) {
  const local = path.join(os.homedir(), '.dsh');
  if (fs.existsSync(path.join(local, 'relay.json'))) {
    process.env.DSH_HOME = local;
  } else if (fs.existsSync('/mnt/c/Users')) {
    const preferred = [process.env.USERNAME, process.env.USER].filter(value => typeof value === 'string' && value);
    let names = [];
    try { names = fs.readdirSync('/mnt/c/Users'); } catch { names = []; }
    for (const name of [...new Set([...preferred, ...names])]) {
      const dir = path.join('/mnt/c/Users', name, '.dsh');
      if (fs.existsSync(path.join(dir, 'relay.json'))) { process.env.DSH_HOME = dir; break; }
    }
  }
}

const core = require('../relay/core.js');
const { pairingPayload, pairingHasAddress, pairingText } = require('../relay/pairing-payload.cjs');
const { compactPayload } = require('../relay/pairing-compact.cjs');
const tailnetDetect = require('../tailnet/detect.cjs');
const tailnetProvision = require('../tailnet/provision.cjs');

const USAGE = `用法：
  dsh-outer-link-pair                    在终端里打印配对二维码
  dsh-outer-link-pair --svg <路径>       同时把二维码存成 SVG 图片
  dsh-outer-link-pair --tailnet          出码前自动带上 tailnet 地址（不落盘）
  dsh-outer-link-pair --tailnet --save   并把 tailnet 地址写进 relay.json
  dsh-outer-link-pair --compact          瘦身码：只留一条能拨通的地址，更容易扫
  dsh-outer-link-pair --check            不画码，只列出这张码里有哪些线路
  dsh-outer-link-pair --json             机器可读输出（text / payload / textLen）`;

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

function parseArgs(argv) {
  const out = { svg: '', tailnet: false, save: false, compact: false, check: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--svg') {
      const next = argv[index + 1];
      if (!next || next.startsWith('-')) return { error: '--svg 后面要跟一个文件路径' };
      out.svg = next;
      index += 1;
      continue;
    }
    if (arg === '--tailnet') { out.tailnet = true; continue; }
    if (arg === '--save') { out.save = true; continue; }
    if (arg === '--compact') { out.compact = true; continue; }
    if (arg === '--check') { out.check = true; continue; }
    if (arg === '--json') { out.json = true; continue; }
    if (arg === '--help' || arg === '-h') return { help: true };
    return { error: `不认识的参数：${arg}` };
  }
  return out;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  if (args.error) {
    fail(`${args.error}\n\n${USAGE}`);
    return;
  }

  // 状态文件是宿主与这里唯一的交接口：宿主每次换码换票据都会落盘，所以读到的那份就是
  // 跑着的宿主手上那份。文件不存在时**不替它建**（`loadState()` 会建），直接说清楚。
  if (!fs.existsSync(core.STATE_FILE)) {
    fail(`这台机器上还没跑过这个插件（找不到 ${core.STATE_FILE}）。先启动 DSH，并在移动端插件里启用远程控制。`);
    return;
  }
  const state = core.loadState();
  if (!state.enabled) {
    fail('远程控制还没启用：先在 DSH 的移动端设置页（或面板）里打开远程控制并保存配置。');
    return;
  }

  // --tailnet：出码前把 tailnet 地址补进这份内存状态（默认不落盘，--save 才写）。
  // 已经写过就不重复探测；只有确实没有时才去问 Tailscale。
  if (args.tailnet && !state.tailnetUrl) {
    const tailnet = tailnetDetect.readStatus();
    if (!tailnet.available) {
      fail('找不到 tailscale（装好后确认它在 PATH，或设置 TAILSCALE_BIN）。');
      return;
    }
    if (!tailnet.running) {
      fail(`Tailscale 没在运行（BackendState=${tailnet.backendState || 'unknown'}）。`);
      return;
    }
    const direct = tailnetProvision.directUrl(tailnet, tailnetProvision.lanPortOf(state));
    if (!direct) {
      fail('没拿到 tailnet IPv4，出不了这张码。');
      return;
    }
    state.tailnetUrl = direct;
    if (args.save) core.saveState(state);
  }

  let { payload, text } = pairingPayload(state, state.lanPort);
  if (args.compact) {
    payload = compactPayload(payload, { preferTailnet: Boolean(args.tailnet) });
    text = pairingText(payload);
  }
  if (!pairingHasAddress(payload)) {
    fail('没有可用的中转、直连或服务商线路地址：先在面板上配好一条线路，再回来打码。');
    return;
  }

  if (args.check) {
    const summary = {
      ok: true,
      hasAddress: true,
      textLen: text.length,
      relayUrl: payload.relayUrl || '',
      lanUrls: Array.isArray(payload.lanUrls) ? payload.lanUrls : [],
      ipv6Candidates: Array.isArray(payload.ipv6Candidates) ? payload.ipv6Candidates : [],
      tcpUrl: payload.tcpUrl || '',
      directUrl: payload.directUrl || '',
      routes: Array.isArray(payload.routes) ? payload.routes : [],
    };
    if (args.json) {
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      return;
    }
    const view = [];
    view.push(`可用地址：${summary.hasAddress ? '是' : '否'}（${summary.textLen} 字符）`);
    view.push(`中转：${summary.relayUrl || '（无）'}`);
    view.push(`直连：${summary.lanUrls.length ? summary.lanUrls.join('  ') : '（无）'}`);
    if (summary.ipv6Candidates.length) view.push(`IPv6：${summary.ipv6Candidates.join('  ')}`);
    if (summary.tcpUrl) view.push(`TCP：${summary.tcpUrl}`);
    if (summary.directUrl) view.push(`手填直连：${summary.directUrl}`);
    if (summary.routes.length) view.push(`服务商：${summary.routes.map((route) => `${route.name || '线路'} ${route.url}`).join('  ')}`);
    process.stdout.write(`${view.join('\n')}\n`);
    return;
  }

  if (args.json) {
    process.stdout.write(`${JSON.stringify({ ok: true, text, payload, textLen: text.length }, null, 2)}\n`);
    return;
  }

  const lines = [];
  lines.push(`宿主：${payload.name}`);
  lines.push(`配对码：${payload.code}`);
  lines.push(`中转地址：${payload.relayUrl || '（没配）'}`);
  if (payload.lanUrls.length > 0) {
    lines.push(`直连地址：${payload.lanUrls.join('  ')}`);
    lines.push(`局域网端口：${state.lanPort}`);
  }
  if (Array.isArray(payload.routes) && payload.routes.length > 0) {
    lines.push(`服务商线路：${payload.routes.map((route) => `${route.name || '线路'} ${route.url}`).join('  ')}`);
  }
  process.stdout.write(`${lines.join('\n')}\n\n`);

  if (args.svg) {
    const target = path.resolve(args.svg);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // 静区给 4 个模块（规范值）与 512 边长：这份 SVG 多半是存下来再转给手机扫，
    // 白边不够、边长只有 280 的时候，手机从相册里认常常读不出来。
    fs.writeFileSync(target, await QRCode.toString(text, { type: 'svg', errorCorrectionLevel: 'M', margin: 4, width: 1024 }));
    process.stdout.write(`二维码已存成图片：${target}\n如果终端太窄扫不动，把这个文件拿下来用看图软件打开再扫。\n\n`);
  }

  // small: true 让一个字符带两行模块，绝大多数终端一行装得下；扫不动就加 --svg。
  process.stdout.write(`${await QRCode.toString(text, { type: 'terminal', small: true, errorCorrectionLevel: 'M' })}\n`);
  process.stdout.write('用 DSH App 扫这张码即可配对。它等于一次配对权限，别截图发给别人；配完可以在面板上点「重新生成配对码」。\n');
}

main(process.argv.slice(2)).catch((error) => {
  fail(`打码失败：${error && error.message ? error.message : String(error)}`);
});
