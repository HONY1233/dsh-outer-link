#!/usr/bin/env node
/**
 * `dsh-outer-link-verify` —— 现网安装验收（跑在 PC 上，对 3082 打真实请求）。
 *
 * 为什么要这个脚本：
 * 「插件装上了」和「手机真能连」是两件事。--dump-config 只能证明配置进了树，
 * 证明不了 loader 真把模块 import 进来了、真监听了、真能换出 token。
 * 这里按手机的真实动作走一遍，任一步失败就红。
 *
 * 用法：
 *   node scripts/verify-live.mjs                 # 默认 127.0.0.1:3082
 *   node scripts/verify-live.mjs --proxy http://127.0.0.1:3082
 *   node scripts/verify-live.mjs --json
 *
 * 退出码：0 全通过；1 有失败项。
 */

import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { createTicketAuthority, defaultStateDir } from '../lib/ticket.js';

const argv = process.argv.slice(2);
const opts = { proxy: 'http://127.0.0.1:3082', stateDir: '', json: false, keepToken: false };

for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  const next = () => {
    const v = argv[i + 1];
    if (v == null) throw new Error(`${a} 需要一个值`);
    i += 1;
    return v;
  };
  if (a === '--proxy') opts.proxy = next();
  else if (a === '--state-dir') opts.stateDir = next();
  else if (a === '--json') opts.json = true;
  else if (a === '--keep-token') opts.keepToken = true;
  else if (a === '-h' || a === '--help') {
    console.log('用法: verify-live.mjs [--proxy url] [--state-dir path] [--json] [--keep-token]');
    process.exit(0);
  } else {
    console.error(`未知参数 ${a}`);
    process.exit(2);
  }
}

const BASE = opts.proxy.replace(/\/+$/, '');
const stateDir = opts.stateDir ? path.resolve(opts.stateDir) : defaultStateDir(os.homedir());

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail: detail == null ? '' : String(detail) });
  if (!opts.json) {
    console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? `  —  ${detail}` : ''}`);
  }
}

async function req(pathname, init = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(`${BASE}${pathname}`, { ...init, signal: ctrl.signal });
    const text = await r.text();
    return { status: r.status, text, headers: r.headers };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 裸 socket 发原始请求行。
 *
 * 为什么不能用 fetch/curl 验 fragment 绕过：HTTP 客户端会在发出前把 `#...` 剥掉，
 * 服务器永远看不到。要验「`#/authAdminUnlock` 会不会被当成正常路径放过去」，
 * 只能自己拼请求行，把 `#` 原样塞进去。
 */
function rawRequest(rawTarget, token) {
  return new Promise((resolve) => {
    const u = new URL(BASE);
    const sock = net.connect({ host: u.hostname, port: Number(u.port) || 80 });
    let buf = '';
    let done = false;
    const finish = (out) => {
      if (done) return;
      done = true;
      try {
        sock.destroy();
      } catch {
        /* ignore */
      }
      resolve(out);
    };
    const timer = setTimeout(() => finish({ status: 0, text: 'timeout' }), 5000);
    sock.on('connect', () => {
      sock.write(
        `GET ${rawTarget} HTTP/1.1\r\n` +
          `Host: ${u.host}\r\n` +
          `Authorization: Bearer ${token}\r\n` +
          `Connection: close\r\n\r\n`,
      );
    });
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      const m = /^HTTP\/1\.[01] (\d{3})/.exec(buf);
      if (m) {
        clearTimeout(timer);
        finish({ status: Number(m[1]), text: buf.slice(0, 200) });
      }
    });
    sock.on('error', (err) => {
      clearTimeout(timer);
      finish({ status: 0, text: err.code || err.message });
    });
    sock.on('close', () => {
      clearTimeout(timer);
      if (!done) {
        const m = /^HTTP\/1\.[01] (\d{3})/.exec(buf);
        finish({ status: m ? Number(m[1]) : 0, text: m ? buf.slice(0, 200) : 'no-response' });
      }
    });
  });
}

const auth = (token) => ({ authorization: `Bearer ${token}` });

async function main() {
  if (!opts.json) console.log(`\n验收目标 ${BASE}    状态目录 ${stateDir}\n`);

  // ① 存活 + 身份：证明 loader 真把模块 import 进来了，而不是配置里写着好看
  let health;
  try {
    health = await req('/dsh-outer-link/v1/health');
  } catch (err) {
    record('health 可达', false, `${err.code || err.message}（3082 没监听？插件没挂上？）`);
    return finish();
  }
  let info = {};
  try {
    info = JSON.parse(health.text);
  } catch {
    /* ignore */
  }
  record('health 可达', health.status === 200, `HTTP ${health.status}`);
  record('身份是 dsh-outer-link', info && info.name === 'dsh-outer-link', `name=${info && info.name}`);

  // ② 门禁默认关死：没有 token 一律拒绝
  const noTok = await req('/dsh-outer-link/v1/status');
  record('无 token 被拒', noTok.status === 401, `HTTP ${noTok.status}`);

  // ③ 开票（模拟 CLI）→ 兑换（模拟 APK）
  let minted;
  try {
    minted = createTicketAuthority({ stateDir, ttlSec: 120 }).mint({ label: 'verify-live' });
  } catch (err) {
    record('CLI 侧开票', false, err.message);
    return finish();
  }
  record('CLI 侧开票', typeof minted.ticket === 'string', `${minted.ticket.slice(0, 18)}…`);

  const pairRes = await req('/dsh-outer-link/v1/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: minted.ticket, label: 'verify-live' }),
  });
  let paired = {};
  try {
    paired = JSON.parse(pairRes.text);
  } catch {
    /* ignore */
  }
  record('票据兑换 token', pairRes.status === 200 && paired.ok === true, paired.reason || `HTTP ${pairRes.status}`);
  record('token 形状 43 字符', typeof paired.token === 'string' && paired.token.length === 43, `len=${paired.token ? paired.token.length : 0}`);

  if (!paired.token) return finish();
  const token = paired.token;

  // ④ 票据一次性：同一张票再换一次必须被拒
  const replay = await req('/dsh-outer-link/v1/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: minted.ticket }),
  });
  let replayJson = {};
  try {
    replayJson = JSON.parse(replay.text);
  } catch {
    /* ignore */
  }
  record('票据重放被拒', replay.status >= 400 || replayJson.ok === false, replayJson.reason || `HTTP ${replay.status}`);

  // ⑤ 带 token 的受保护端点
  const st = await req('/dsh-outer-link/v1/status', { headers: auth(token) });
  record('token 可读 status', st.status === 200, `HTTP ${st.status}`);

  // ⑤-b P2：`tailcat` 层存不存在，是「现网到底跑哪版代码」的唯一证据。
  // 缺这一层说明进程还是 P1 的，需要重启 dsh（HMR 不追 lib/ 改动）。
  let stJson = null;
  try {
    stJson = JSON.parse(st.text);
  } catch {
    /* 非 JSON：上面的断言已经报过了 */
  }
  const tc = stJson && stJson.status ? stJson.status.tailcat : null;
  record(
    'status 含 tailcat 层（P2 已加载）',
    Boolean(tc),
    tc ? `mode=${tc.mode}` : '缺 tailcat 字段 —— 现网仍是 P1 代码，重启后才生效',
  );
  record(
    'P2P 驱动 serve 且已就绪',
    Boolean(tc && tc.mode === 'serve' && tc.ready),
    tc
      ? `mode=${tc.mode} running=${tc.running} ready=${tc.ready} addrLen=${String(tc.address || '').length}`
      : '-',
  );
  record('status 不含配对凭据', !/privkey:|nodekey:/.test(st.text), '摘要只能是 open/written/expiresAt');

  // ⑤-c 线路：有 P2P 条目才说明地址真的发出去了（APK 就靠这条）
  const ln = await req('/dsh-outer-link/v1/lines', { headers: auth(token) });
  let p2pLine = null;
  try {
    const j = JSON.parse(ln.text);
    p2pLine = (j.lines || []).find((l) => l.transport === 'tcp' || l.name === 'P2P') || null;
  } catch {
    /* ignore */
  }
  record(
    '线路清单有 P2P 地址',
    Boolean(p2pLine && String(p2pLine.url || '').length > 50),
    p2pLine ? `len=${String(p2pLine.url).length}` : `lines 里没有 P2P（count=${ln.text.length} 字节响应）`,
  );

  // ⑥ 反向代理真的要通到 dsh 本体（拿到 HTML 就算通，状态码是 dsh 自己的门禁）
  const home = await req('/', { headers: auth(token) });
  record('代理到 dsh 本体', home.status > 0 && home.text.length > 0, `HTTP ${home.status}, ${home.text.length} bytes`);

  // ⑦ 敏感路径（含 fragment）必须拦：用裸 socket 才能把 `#` 真发出去
  const unlock = await rawRequest('/x#/authAdminUnlock', token);
  record('敏感路径被拦', unlock.status === 401 || unlock.status === 403, `HTTP ${unlock.status}`);

  // ⑧ 吊销后立刻失效
  const rv = await req('/dsh-outer-link/v1/revoke', { method: 'POST', headers: auth(token) });
  record('吊销成功', rv.status === 200, `HTTP ${rv.status}`);
  const after = await req('/dsh-outer-link/v1/status', { headers: auth(token) });
  record('吊销后 token 失效', after.status === 401, `HTTP ${after.status}`);

  return finish();
}

function finish() {
  const failed = results.filter((r) => !r.ok);
  if (opts.json) {
    console.log(JSON.stringify({ proxy: BASE, stateDir, results, ok: failed.length === 0 }, null, 2));
  } else {
    console.log(`\n${results.length - failed.length}/${results.length} 通过${failed.length ? `，失败：${failed.map((f) => f.name).join('、')}` : ''}\n`);
  }
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  record('验收脚本异常', false, err && err.message ? err.message : String(err));
  finish();
});
