#!/usr/bin/env node
/**
 * `dsh-outer-link-pair` —— PC 侧开一张配对票据。
 *
 * 这是「配不上对」的补口：**票据必须能在 dsh 进程之外签出来**，
 * 否则扫码配对根本无从开始。做法见 lib/ticket.js（无状态 HMAC + 文件化密钥）。
 *
 * 用法：
 *   node scripts/pair.mjs                 # 默认 120 s
 *   node scripts/pair.mjs --ttl 300       # 5 分钟
 *   node scripts/pair.mjs --json          # 给脚本/二维码用的机器可读输出
 *   node scripts/pair.mjs --redeem        # 开票并当场兑换成 token（手机就用这个）
 *   node scripts/pair.mjs --bundle        # 连接串 + token 合成一条，并出二维码给手机扫
 *   node scripts/pair.mjs --state-dir /x  # 自定义状态目录（默认 ~/.dsh/dsh-outer-link）
 *
 * `--bundle` 输出 `dshflab1.<base64url(JSON)>`，字段：
 *   { v:1, a: P2P 连接串, t: token, p: 代理入口 }
 * 为什么要合成一条：手机端本该填两项（154 字符的连接串 + 43 字符的 token），
 * 而手输 197 个字符这件事本身就会让一半人放弃，还很难判断是哪一项抄错了。
 *
 * 退出码：0 成功；2 参数错误；3 状态目录不可用；4 兑换请求失败；5 兑换被拒。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import QRCode from 'qrcode';

import { createTicketAuthority, defaultStateDir } from '../lib/ticket.js';

/** `--bundle` 串的版本前缀，改格式时换这里，旧串自然失效。 */
const BUNDLE_PREFIX = 'dshflab1';

function usage() {
  console.log(`用法: dsh-outer-link-pair [选项]

  --ttl <秒>         票据有效期，默认 120
  --label <名称>     给这张票据起个名字（写进 token 记录，便于审计）
  --state-dir <路径> 状态目录，默认 ~/.dsh/dsh-outer-link
  --proxy <url>      代理入口，默认 http://127.0.0.1:3082（只用于打印后续命令）
  --redeem           开票后直接 POST 兑换成 token，打印出来给手机用
  --bundle           连接串 + token 合成一条并生成二维码 PNG（隐含 --redeem）
  --json             输出 JSON
  -h, --help         显示本帮助`);
}

function fail(msg, code = 2) {
  console.error(`错误: ${msg}`);
  process.exit(code);
}

const argv = process.argv.slice(2);
const opts = {
  ttlSec: 0,
  label: '',
  stateDir: '',
  proxy: 'http://127.0.0.1:3082',
  json: false,
  redeem: false,
  bundle: false,
};

for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  const next = () => {
    const v = argv[i + 1];
    if (v == null || v.startsWith('-')) fail(`${a} 需要一个值`);
    i += 1;
    return v;
  };
  if (a === '-h' || a === '--help') {
    usage();
    process.exit(0);
  } else if (a === '--json') {
    opts.json = true;
  } else if (a === '--ttl') {
    opts.ttlSec = Number(next());
    if (!Number.isFinite(opts.ttlSec) || opts.ttlSec <= 0) fail('--ttl 必须是正数');
  } else if (a === '--label') {
    opts.label = next();
  } else if (a === '--state-dir') {
    opts.stateDir = next();
  } else if (a === '--proxy') {
    opts.proxy = next();
  } else if (a === '--redeem') {
    // 一步到手机可用：开票 + 当场兑换成 token（手机只认 token）
    opts.redeem = true;
  } else if (a === '--bundle') {
    // 合成串里必须带 token，所以 bundle 隐含 redeem
    opts.bundle = true;
    opts.redeem = true;
  } else {
    fail(`未知参数 ${a}`);
  }
}

const stateDir = opts.stateDir
  ? path.resolve(opts.stateDir)
  : process.env.DSH_OUTER_LINK_STATE_DIR
    ? path.resolve(process.env.DSH_OUTER_LINK_STATE_DIR)
    : defaultStateDir(os.homedir());

let authority;
try {
  authority = createTicketAuthority({ stateDir, ttlSec: opts.ttlSec || 120 });
} catch (err) {
  fail(`状态目录不可用（${stateDir}）：${err && err.message ? err.message : err}`, 3);
}

const minted = authority.mint({ ttlSec: opts.ttlSec || undefined, label: opts.label });

/**
 * 取 P2P 连接串。
 *
 * 取不到不是错误：P2P 只是快路，公网入口（Cloudflare）还在。
 * 所以这里一律返回空串而不是抛异常——配对串照样能出，只是少了 `a` 字段。
 *
 * @param {string} base  代理入口
 * @param {string} token 刚兑换到的 token
 * @returns {Promise<string>}
 */
async function fetchP2pLine(base, token) {
  try {
    const res = await fetch(`${base}/dsh-outer-link/v1/lines`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return '';
    const body = await res.json();
    const hit = (body && Array.isArray(body.lines) ? body.lines : []).find(
      (l) => l && typeof l.url === 'string' && l.url.startsWith('tc'),
    );
    return hit ? hit.url : '';
  } catch {
    return '';
  }
}

/**
 * 合成一条可粘贴的配对串。
 * @param {{address:string, token:string, proxy:string}} data
 * @returns {string} `dshflab1.<base64url(JSON)>`
 */
function makeBundle(data) {
  const payload = { v: 1, a: data.address, t: data.token, p: data.proxy };
  return `${BUNDLE_PREFIX}.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`;
}

/**
 * 把配对串渲染成二维码 PNG。
 *
 * 为什么落图片而不是终端字符块：完整串 336 字符（P2P 154 + token 43 + 入口 + JSON 开销），
 * 经 base64 后是 177×177 模块 —— 终端按一行 179 字符渲染，绝大多数终端放不下，
 * 挤出来也扫不动。落成 PNG，手机直接对着屏幕扫即可。
 *
 * 为什么用 qrcode 这个纯 JS 库而不是系统 qrencode：后者在多数机器上根本没装，
 * 而「扫码」是配对体验的关键一步，不能因为缺一个系统包就退化成复制 336 个字符。
 *
 * @param {string} text
 * @param {string} file
 * @returns {Promise<boolean>} 是否写出成功
 */
async function writeQr(text, file) {
  try {
    await QRCode.toFile(file, text, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 720,
      color: { dark: '#000000ff', light: '#ffffffff' },
    });
    // 图片里就是完整凭据（含 token），权限必须与 secret / tokens.json 对齐。
    // 目录本身是 0700，这只是纵深防御：万一目录权限被改宽，图也不至于裸奔。
    fs.chmodSync(file, 0o600);
    return true;
  } catch {
    return false;
  }
}

/**
 * 把 WSL 内路径转成 Windows 侧可打开的 UNC 路径（不在 WSL 里就返回空串）。
 * @param {string} p
 * @returns {string}
 */
function winPath(p) {
  const distro = process.env.WSL_DISTRO_NAME;
  if (!distro) return '';
  return `\\\\wsl.localhost\\${distro}\\${p.replace(/^\//, '').split('/').join('\\')}`;
}

/**
 * `--redeem`：开票后立刻通过 HTTP 兑换成 token。
 *
 * 为什么要有这一步：票据是一次性的、120 秒的**中间态**，手机真正需要的是 token。
 * 少了这条，用户得自己拼 curl —— 而这个项目里「拼错一条 curl」的代价是开始怀疑门禁坏了。
 */
if (opts.redeem) {
  const base = opts.proxy.replace(/\/+$/, '');
  const url = `${base}/dsh-outer-link/v1/pair`;
  let res;
  let body;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket: minted.ticket, label: minted.label || 'cli-redeem' }),
      signal: AbortSignal.timeout(10000),
    });
    body = await res.json().catch(() => null);
  } catch (err) {
    fail(`兑换请求失败（${url}）：${err && err.message ? err.message : err}`, 4);
  }
  const token = body && typeof body.token === 'string' ? body.token : '';
  if (!res.ok || !token) {
    fail(`兑换被拒：HTTP ${res.status} ${body && body.reason ? body.reason : ''}`.trim(), 5);
  }

  // ── --bundle：连接串 + token 合成一条 ───────────────────────────
  if (opts.bundle) {
    const line = await fetchP2pLine(base, token);
    const code = makeBundle({ address: line, token, proxy: base });

    const qrFile = path.join(stateDir, 'pair-qr.png');
    const qrOk = await writeQr(code, qrFile);

    if (opts.json) {
      console.log(
        JSON.stringify(
          { bundle: code, address: line, token, proxy: base, stateDir, qr: qrOk ? qrFile : null },
          null,
          2,
        ),
      );
      process.exit(0);
    }

    console.log('');
    if (qrOk) {
      console.log('  手机扫码，或整条复制给 APK（别手动抄）');
      console.log('');
      console.log(`  二维码图片  ${qrFile}`);
      const win = winPath(qrFile);
      if (win) console.log(`              ${win}`);
    } else {
      console.log(`  配对串（${code.length} 字符，二维码生成失败，请整条复制给 APK）`);
    }
    console.log('');
    console.log(`  ${code}`);
    console.log('');
    if (line) {
      console.log(`  P2P 连接串  已并入（${line.length} 字符，前缀 ${line.slice(0, 16)}…）`);
    } else {
      console.log('  P2P 连接串  未取到 —— 这条串只能走公网入口（tailcat 没就绪？跑 doctor 看）');
    }
    console.log(`  令牌        已并入（43 字符）`);
    console.log(`  代理入口    ${base}`);
    // 本机地址的码扫了也连不上，这是最容易白忙一场的地方，必须当场说清楚
    try {
      const h = new URL(base).hostname;
      if (h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '0.0.0.0') {
        console.log('');
        console.log('  ! 代理入口是本机地址，手机扫了连不上');
        console.log('    要出能用的码：--proxy https://你的公网域名');
      }
    } catch {
      /* 非法 URL 不在这里报，交给下游 */
    }
    console.log('');
    console.log(`  自查：dsh-outer-link-doctor  |  吊销：POST ${base}/dsh-outer-link/v1/revoke`);
    console.log('');
    process.exit(0);
  }

  if (opts.json) {
    console.log(JSON.stringify({ token, label: minted.label, proxy: base, stateDir }, null, 2));
  } else {
    console.log('');
    console.log(`  令牌      ${token}`);
    console.log(`  入口      ${base}`);
    console.log(`  状态目录  ${stateDir}`);
    console.log('');
    console.log('  手机端：把这个令牌填进 APK；吊销用 POST /dsh-outer-link/v1/revoke（带此令牌）。');
    console.log('');
  }
  process.exit(0);
}

if (opts.json) {
  console.log(
    JSON.stringify(
      {
        ticket: minted.ticket,
        expiresAt: minted.expiresAt,
        expiresAtIso: new Date(minted.expiresAt).toISOString(),
        ttlSec: minted.ttlSec,
        label: minted.label,
        stateDir,
        pairUrl: `${opts.proxy.replace(/\/+$/, '')}/dsh-outer-link/v1/pair`,
      },
      null,
      2,
    ),
  );
} else {
  const left = Math.max(0, Math.round((minted.expiresAt - Date.now()) / 1000));
  console.log('');
  console.log(`  票据      ${minted.ticket}`);
  console.log(`  有效期    ${minted.ttlSec}s（剩余 ${left}s）`);
  console.log(`  到期时间  ${new Date(minted.expiresAt).toLocaleString('zh-CN')}`);
  console.log(`  状态目录  ${stateDir}`);
  console.log('');
  console.log('  下一步：APK 扫码 → POST 到');
  console.log(`    ${opts.proxy.replace(/\/+$/, '')}/dsh-outer-link/v1/pair`);
  console.log('  或手动兑换：');
  console.log(
    `    curl -sS -X POST ${opts.proxy.replace(/\/+$/, '')}/dsh-outer-link/v1/pair \\\n      -H 'content-type: application/json' \\\n      -d '{"ticket":"${minted.ticket}"}'`,
  );
  console.log('');
}

process.exit(0);
