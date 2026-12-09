#!/usr/bin/env node
/**
 * `dsh-outer-link-doctor` —— 一条命令告诉你「哪儿断了」。
 *
 * 为什么要有它：这套东西的故障表现高度雷同（连不上），但根因分散在五六个完全不同的层
 * （bundles 没写 / 进程没重启 / 门禁拦了 / tailcat 没起 / 隧道断了）。
 * 挨个去翻日志，等于每次排障都从零开始。
 * 这里把每层各写一条断言，每条对应一个**已知的**故障模式，输出直接指向该做什么。
 *
 * 用法：
 *   dsh-outer-link-doctor
 *   dsh-outer-link-doctor --public https://dsh.example.com   # 顺带验公网入口
 *   dsh-outer-link-doctor --json
 *
 * 退出码：0 全绿；1 有 fail；2 参数错误。
 *
 * 深度检查（status / lines）需要 token。它是**本地自签**的：doctor 用状态目录里的密钥
 * 现开一张票据、当场兑换成 token，用完立刻吊销。所以不需要用户手输任何凭据。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { createTicketAuthority, defaultStateDir } from '../lib/ticket.js';
import { resolveTailcatCli } from '../lib/tailcat-serve.js';

const opts = {
  proxy: process.env.DSH_OUTER_LINK_PROXY || 'http://127.0.0.1:3082',
  stateDir: '',
  publicUrl: process.env.DSH_OUTER_LINK_PUBLIC || '',
  json: false,
};

for (let i = 2; i < process.argv.length; i += 1) {
  const a = process.argv[i];
  const next = () => {
    const v = process.argv[i + 1];
    if (v == null || v.startsWith('-')) {
      console.error(`错误: ${a} 需要一个值`);
      process.exit(2);
    }
    i += 1;
    return v;
  };
  if (a === '-h' || a === '--help') {
    console.log(`用法: dsh-outer-link-doctor [选项]

  --proxy <url>      代理入口，默认 http://127.0.0.1:3082
  --state-dir <路径> 状态目录，默认 ~/.dsh/dsh-outer-link
  --public <url>     顺带检查公网入口（如 https://dsh.example.com）
  --json             输出 JSON`);
    process.exit(0);
  } else if (a === '--proxy') {
    opts.proxy = next();
  } else if (a === '--state-dir') {
    opts.stateDir = next();
  } else if (a === '--public') {
    opts.publicUrl = next();
  } else if (a === '--json') {
    opts.json = true;
  } else {
    console.error(`错误: 未知参数 ${a}`);
    process.exit(2);
  }
}

const BASE = opts.proxy.replace(/\/+$/, '');
const stateDir = opts.stateDir
  ? path.resolve(opts.stateDir)
  : process.env.DSH_OUTER_LINK_STATE_DIR
    ? path.resolve(process.env.DSH_OUTER_LINK_STATE_DIR)
    : defaultStateDir(os.homedir());

/** @type {{name:string, status:'ok'|'fail'|'warn'|'skip', detail:string, hint?:string}[]} */
const rows = [];
const add = (name, status, detail, hint) => rows.push({ name, status, detail, hint });

async function req(url, init = {}, timeoutMs = 8000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  return { status: res.status, text };
}

// ── ① bundles 条目 ────────────────────────────────────────────────
// 「装了不生效」的唯一可靠判据：dependencies 有、bundles 没有时 dsh 静默不加载。
function checkProfiles() {
  const profilesDir = path.join(os.homedir(), '.dsh', 'profiles');
  if (!fs.existsSync(profilesDir)) {
    add('bundles 条目', 'fail', '没有 ~/.dsh/profiles', '先跑一次 dsh web 完成初始化');
    return;
  }
  const names = [];
  const missing = [];
  for (const entry of fs.readdirSync(profilesDir)) {
    const pkgPath = path.join(profilesDir, entry, 'package.json');
    if (!fs.existsSync(pkgPath)) continue;
    names.push(entry);
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const bundles = pkg?.dsh?.profile?.bundles;
      if (!Array.isArray(bundles) || !bundles.includes('dsh-outer-link')) missing.push(entry);
    } catch (err) {
      missing.push(`${entry}（package.json 解析失败：${err.message}）`);
    }
  }
  if (names.length === 0) {
    add('bundles 条目', 'fail', '没有任何 profile', '先跑一次 dsh web');
    return;
  }
  if (missing.length > 0) {
    add(
      'bundles 条目',
      'fail',
      `${missing.join('、')} 没有 dsh-outer-link`,
      '这是「装了不生效」的典型原因：重跑 install.sh（它会写 dsh.profile.bundles）',
    );
  } else {
    add('bundles 条目', 'ok', `${names.join('、')} 均已登记`);
  }
}

// ── ② 3082 可达 + ③ health 免鉴权 + ④ 门禁在拦 ────────────────────
async function checkProxy() {
  let health;
  try {
    health = await req(`${BASE}/dsh-outer-link/v1/health`);
  } catch (err) {
    const code = err && err.code ? err.code : err && err.name;
    add('3082 可达', 'fail', `连不上 ${BASE}（${code}）`, 'dsh 没在跑，或插件没加载：重启 dsh web');
    add('health 免鉴权', 'skip', '上一条已失败');
    add('门禁在拦', 'skip', '上一条已失败');
    return { tokenUsable: false };
  }

  add('3082 可达', 'ok', BASE);

  let body = null;
  try {
    body = JSON.parse(health.text);
  } catch {
    /* 非 JSON 也算不正常 */
  }
  if (health.status === 200 && body && body.name === 'dsh-outer-link') {
    add('health 免鉴权', 'ok', `200 name=${body.name}`);
  } else if (health.status === 200) {
    add('health 免鉴权', 'warn', `200 但不是本插件（${health.text.slice(0, 60)}）`, '3082 被别的进程占了？');
  } else {
    add('health 免鉴权', 'fail', `HTTP ${health.status}`, 'health 不该要鉴权；插件版本可能太旧');
  }

  // 根级 /health：监控与人工排查的默认路径，必须 200。
  // 回 401/404 都会造成「服务挂了」的误判 —— 这正是最初踩过的坑。
  try {
    const probe = await req(`${BASE}/health`);
    let pbody = null;
    try {
      pbody = JSON.parse(probe.text);
    } catch {
      /* 非 JSON 一律当异常 */
    }
    if (probe.status === 200 && pbody && pbody.name === 'dsh-outer-link') {
      add('根级 /health', 'ok', '200（监控默认路径可用）');
    } else if (probe.status === 404) {
      add('根级 /health', 'warn', '404', '上游抢了这个路径；改用 /healthz 或升级插件');
    } else {
      add('根级 /health', 'fail', `HTTP ${probe.status}`, '会被误判成服务挂了；重启 dsh web 让别名生效');
    }
  } catch {
    add('根级 /health', 'warn', '探测异常');
  }

  // 匿名打根路径：期望 401。200 意味着门禁没开。
  try {
    const root = await req(`${BASE}/`);
    if (root.status === 401 || root.status === 403) {
      add('门禁在拦', 'ok', `匿名 HTTP ${root.status}`);
    } else if (root.status === 200) {
      add(
        '门禁在拦',
        'fail',
        '匿名拿到了 200',
        'authEnabled 被关掉了？任何能连到 3082 的人都能进你的 dsh',
      );
    } else {
      add('门禁在拦', 'warn', `匿名 HTTP ${root.status}（既不是 401 也不是 200）`);
    }
  } catch (err) {
    add('门禁在拦', 'warn', `请求失败：${err && err.message ? err.message : err}`);
  }

  return { tokenUsable: true };
}

// ── ⑤⑥ tailcat 与线路（需要 token，本地自签）─────────────────────
async function checkDepth(tokenUsable) {
  if (!tokenUsable) {
    add('P2P 驱动', 'skip', '3082 不可达');
    add('线路有 P2P 地址', 'skip', '3082 不可达');
    return;
  }

  // tailcat 二进制先本地看：它不在状态里也能说明问题
  const cli = resolveTailcatCli({});
  if (!cli) {
    add(
      'P2P 驱动',
      'fail',
      '找不到 tailcat 二进制',
      '重跑 install.sh（会下载并校验），或把二进制放到 ~/.local/opt/tailcat/tailcat',
    );
    add('线路有 P2P 地址', 'skip', '缺二进制');
    return;
  }

  let token = '';
  let authority = null;
  try {
    authority = createTicketAuthority({ stateDir, ttlSec: 60 });
    const minted = authority.mint({ ttlSec: 60, label: 'doctor' });
    const r = await req(`${BASE}/dsh-outer-link/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket: minted.ticket, label: 'doctor' }),
    });
    if (r.status !== 200) throw new Error(`兑换被拒 HTTP ${r.status}`);
    token = JSON.parse(r.text).token || '';
    if (!token) throw new Error('兑换没返回 token');
  } catch (err) {
    add(
      'P2P 驱动',
      'warn',
      `无法自签 token（${err && err.message ? err.message : err}）`,
      '状态目录不一致？确认 --state-dir 与 dsh 进程用的是同一个',
    );
    add('线路有 P2P 地址', 'skip', '没有可用 token');
    return;
  }

  const auth = { headers: { authorization: `Bearer ${token}` } };
  try {
    const st = await req(`${BASE}/dsh-outer-link/v1/status`, auth);
    let s = null;
    try {
      s = JSON.parse(st.text).status || null;
    } catch {
      /* ignore */
    }
    if (!s) {
      add('P2P 驱动', 'fail', `status HTTP ${st.status}`);
    } else if (!('tailcat' in s)) {
      add(
        'P2P 驱动',
        'fail',
        'status 里没有 tailcat 层',
        '现网跑的是旧代码（插件代码改动必须重启 dsh，HMR 不追 lib/）',
      );
    } else {
      const tc = s.tailcat || {};
      const detail = `mode=${tc.mode || '?'} running=${tc.running} ready=${tc.ready}`;
      if (tc.ready) add('P2P 驱动', 'ok', detail);
      else if (tc.running) add('P2P 驱动', 'warn', `${detail}（进程在但还没拿到地址，通常再等几秒）`);
      else add('P2P 驱动', 'fail', detail, '看 dsh 日志里 tailcat-serve 的记录，或手工跑一次 tailcat serve 试');
    }

    const lines = await req(`${BASE}/dsh-outer-link/v1/lines`, auth);
    let arr = null;
    try {
      arr = JSON.parse(lines.text).lines;
    } catch {
      /* ignore */
    }
    if (!Array.isArray(arr)) {
      add('线路有 P2P 地址', 'fail', `lines HTTP ${lines.status}`);
    } else {
      const p2p = arr.find((l) => typeof l.url === 'string' && l.url.startsWith('tc'));
      if (p2p) {
        add('线路有 P2P 地址', 'ok', `${p2p.url.slice(0, 16)}… (${p2p.url.length} 字符)`);
      } else {
        add(
          '线路有 P2P 地址',
          'fail',
          `共 ${arr.length} 条，没有 tc 开头的`,
          'P2P 未就绪；手机只能走公网入口',
        );
      }
    }
  } finally {
    // 临时 token 用完立刻吊销：诊断不该留下可用的凭据
    try {
      await req(`${BASE}/dsh-outer-link/v1/revoke`, { ...auth, method: 'POST' }, 5000);
    } catch {
      /* ignore */
    }
  }
}

// ── ⑦ 公网入口 ────────────────────────────────────────────────────
async function checkPublic() {
  if (!opts.publicUrl) {
    add('公网入口', 'skip', '未指定（加 --public https://你的域名）');
    return;
  }
  const url = opts.publicUrl.replace(/\/+$/, '');
  try {
    const r = await req(`${url}/dsh-outer-link/v1/health`, {}, 12000);
    if (r.status === 200) add('公网入口', 'ok', `${url} → 200`);
    else if (r.status === 502 || r.status === 530 || r.status === 1033) {
      add(
        '公网入口',
        'fail',
        `${url} → ${r.status}`,
        '隧道没连上：起 cloudflared tunnel run（502/530/1033 都是这一件事）',
      );
    } else {
      add('公网入口', 'warn', `${url} → ${r.status}`);
    }
  } catch (err) {
    add(
      '公网入口',
      'fail',
      `${url} 请求失败（${err && (err.code || err.name)}）`,
      'DNS 没解析，或隧道没起',
    );
  }
}

// ── 跑 ────────────────────────────────────────────────────────────
checkProfiles();
const { tokenUsable } = await checkProxy();
await checkDepth(tokenUsable);
await checkPublic();

const bad = rows.filter((r) => r.status === 'fail');
const warn = rows.filter((r) => r.status === 'warn');

if (opts.json) {
  console.log(JSON.stringify({ ok: bad.length === 0, rows }, null, 2));
} else {
  const mark = { ok: 'ok  ', fail: 'FAIL', warn: 'warn', skip: 'skip' };
  console.log('');
  for (const r of rows) {
    // 不用 padEnd 对齐：名称是中英混排，按字符数补齐在等宽终端里反而更歪
    console.log(`  ${mark[r.status]}  ${r.name} · ${r.detail}`);
    if (r.hint) console.log(`        → ${r.hint}`);
  }
  console.log('');
  if (bad.length === 0) {
    console.log(`  全部通过${warn.length ? `（${warn.length} 条警告）` : ''}。`);
  } else {
    console.log(`  ${bad.length} 项失败，按上面的 → 逐条处理。`);
  }
  console.log('');
}

process.exit(bad.length === 0 ? 0 : 1);
