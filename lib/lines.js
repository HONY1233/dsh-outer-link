/**
 * 线路清单归一（方案 §4.4 + §4.2 两条例外）。
 *
 * 统一 schema：每条 `{ url, name, transport }`，`transport` 只认 http / tcp。
 *
 * 两条例外都来自实读源码，不是猜测：
 *
 * **例外一**：原始 `providerLinesOf.push()` 写的是
 *   `const clean = url.trim().replace(/\/+$/, '')`
 * 而 Tailcat 助手地址正则是 `^tc[\x21-\x7e]{0,4095}$`，**允许 `/` 结尾**。
 * 照抄就会把尾斜杠截掉 → 清单里有地址但死活连不通。
 * 所以 tc 地址必须原样保留。
 *
 * **例外二**：原始 `host-control.cjs.push()` 用 `new URL()` 且只收 http(s)，
 * `tc…` 没有 scheme 直接抛错被 `catch` 静默丢弃 → 电脑连电脑少一条线路且无报错。
 * 本实现不静默丢：把不能进 host-control 的线路放进 `skipped` 并给原因。
 *
 * **注意 Cloudflare**：方案 §4.5 —— 固定域名是 APK 默认入口，**不进清单**。
 * 所以 `providerLinesOf` 故意不接受 cloudflare 参数。
 */

/** 清单最多 16 条（移动 API 契约上限）。 */
export const MAX_LINES = 16;
/** name 上限 80 字。 */
export const NAME_MAX = 80;
/** url 上限 300 字。 */
export const URL_MAX = 300;

/** Tailcat 助手地址：`tc` + 可打印 ASCII（不含空格），允许 `/` 结尾。 */
const TC_RE = /^tc[\x21-\x7e]{0,4095}$/;

/** 是否 Tailcat 地址（大小写敏感：`TC…` 不是）。 */
export function isTcAddress(v) {
  return typeof v === 'string' && TC_RE.test(v);
}

/**
 * 裸 IPv6 归一：`[::1]:8080` → 输出 `[::1]:8080`。
 * 不带方括号的多冒号串（`::1:8080`）无法可靠区分「IPv6 地址 + 端口」，判 unparseable。
 * @param {string} raw
 * @returns {string|null}
 */
function normalizeBareIpv6(raw) {
  if (!raw.includes(':')) return null;
  try {
    const u = new URL(`http://${raw}`);
    if (u.username || u.password || u.search || u.hash) return null;
    if (!u.hostname.startsWith('[') && !u.hostname.includes(':')) return null;
    const port = u.port;
    if (!port) return null;
    return `[${u.hostname.replace(/^\[|\]$/g, '')}]:${port}`;
  } catch {
    return null;
  }
}

/**
 * 裸 `host:port`（IPv4 / 主机名，TCP 线路常用）：`10.2.200.213:5555` → 原样。
 * 与 IPv6 一样不猜：只接受 ASCII 主机名 + 十进制端口，且整串必须匹配。
 * @param {string} raw
 * @returns {string|null}
 */
function normalizeBareHostPort(raw) {
  const m = /^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?):(\d{1,5})$/i.exec(raw);
  if (!m) return null;
  const port = Number(m[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return `${m[1]}:${port}`;
}

/**
 * 校验并归一一个地址。
 * @param {unknown} raw
 * @returns {{ok:true,url:string,kind:'tc'|'http'|'ipv6'} | {ok:false,reason:string}}
 */
export function validateAddress(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'not-string' };
  const s = raw.trim();
  if (!s) return { ok: false, reason: 'empty' };

  // ① tc 地址：原样保留（不剥尾斜杠、不补 scheme、不改大小写）。
  //    先判 tc 再判长度：TC_RE 允许到 4096，若先卡 URL_MAX 会把长地址静默丢掉。
  if (isTcAddress(s)) return { ok: true, url: s, kind: 'tc' };
  if (s.length > URL_MAX) return { ok: false, reason: 'too-long' };

  // ② 裸 host:port（TCP 线路 / 局域网简写）：`10.2.200.213:5555`
  //    必须放在 URL 解析之前：`dev-box:7000` 会被 URL 当成 scheme `dev-box:`
  //    而落入 bad-scheme，明明是合法 TCP 地址却被拒。
  const hp = normalizeBareHostPort(s);
  if (hp) return { ok: true, url: hp, kind: 'ipv4' };

  // ③ 标准 URL：只收 http(s)，且不许带凭据 / 查询串 / fragment
  let parsed = null;
  try {
    parsed = new URL(s);
  } catch {
    parsed = null;
  }

  if (parsed) {
    const proto = String(parsed.protocol || '').toLowerCase();
    if (proto !== 'http:' && proto !== 'https:') return { ok: false, reason: 'bad-scheme' };
    if (parsed.username || parsed.password) return { ok: false, reason: 'has-credentials' };
    if (parsed.search) return { ok: false, reason: 'has-query' };
    if (parsed.hash) return { ok: false, reason: 'has-fragment' };
    if (!parsed.hostname) return { ok: false, reason: 'no-host' };
    // ★ 输出用原串，不用 parsed.href：
    //   href 会做规范化（补尾斜杠、percent-encode、小写 hostname），改写用户意图。
    //   只有「纯 origin」才剥尾斜杠；带路径的地址剥了会改变指向。
    const originOnly = /^https?:\/\/[^/?#]+\/*$/i.test(s);
    return { ok: true, url: originOnly ? s.replace(/\/+$/, '') : s, kind: 'http' };
  }

  // ④ 裸 IPv6（FRP 常见）：`[::1]:7000`
  const v6 = normalizeBareIpv6(s);
  if (v6) return { ok: true, url: v6, kind: 'ipv6' };

  return { ok: false, reason: 'unparseable' };
}

/** name 归一：trim + 截断；空则从地址派生。 */
function normalizeName(name, url, kind) {
  let n = typeof name === 'string' ? name.trim() : '';
  if (!n) {
    if (kind === 'tc') n = 'P2P';
    else {
      try {
        n = new URL(url).hostname;
      } catch {
        n = url.slice(0, NAME_MAX);
      }
    }
  }
  return n.slice(0, NAME_MAX);
}

/**
 * 往清单里加一条（原地改 list，返回 list）。
 * @param {Array} list
 * @param {{url?:string, name?:string, transport?:string}} entry
 */
export function pushLine(list, entry = {}) {
  if (!Array.isArray(list)) return list;
  if (list.length >= MAX_LINES) return list;

  const v = validateAddress(entry.url);
  if (!v.ok) return list;
  // 同址留第一条（按归一后的 url 去重）
  if (list.some((x) => x && x.url === v.url)) return list;

  list.push({
    url: v.url,
    name: normalizeName(entry.name, v.url, v.kind),
    transport: entry.transport === 'tcp' ? 'tcp' : 'http',
  });
  return list;
}

/**
 * 从各来源产出统一清单。
 *
 * 送进来的顺序就是优先级顺序（先到先得，同址去重留第一条）。
 * @param {object} src
 * @param {string} [src.manualLanUrl]
 * @param {string} [src.manualTcpUrl]
 * @param {string} [src.zeroNewsUrl]
 * @param {string} [src.frpUrl]
 * @param {string} [src.jdxbUrl]
 * @param {string} [src.jdxbTcpUrl]
 * @param {string} [src.tailcatUrl]
 * @returns {Array<{url:string,name:string,transport:'http'|'tcp'}>}
 */
export function providerLinesOf(src = {}) {
  const lines = [];
  const skipped = [];
  const sources = new Map(); // url → 配置键（同址留第一条）

  const add = (key, url, name, transport) => {
    if (url == null || (typeof url === 'string' && !url.trim())) return;
    const v = validateAddress(url);
    if (!v.ok) {
      skipped.push({ source: key, url: safeForLog(url), reason: v.reason });
      return;
    }
    if (sources.has(v.url)) return;
    if (lines.length >= MAX_LINES) {
      skipped.push({ source: key, url: safeForLog(v.url), reason: 'too-many-lines' });
      return;
    }
    sources.set(v.url, key);
    lines.push({ url: v.url, name: normalizeName(name, v.url, v.kind), transport: transport === 'tcp' ? 'tcp' : 'http' });
  };

  add('manualLanUrl', src.manualLanUrl, src.manualLanUrlName || '局域网', 'http');
  add('manualTcpUrl', src.manualTcpUrl, '局域网 TCP', 'tcp');
  add('zeroNewsUrl', src.zeroNewsUrl, 'ZeroNews', 'http');
  add('frpUrl', src.frpUrl, 'FRP', 'http');
  add('jdxbUrl', src.jdxbUrl, '节点小宝', 'http');
  add('jdxbTcpUrl', src.jdxbTcpUrl, '节点小宝 TCP', 'tcp');
  // P2 起由 Tailcat 助手写入；tc 地址靠例外一保住尾斜杠
  add('tailcatUrl', src.tailcatUrl, 'P2P', 'tcp');
  // Cloudflare 固定域名不进清单（方案 §4.5）——不接参数，避免有人误加
  return { lines, skipped, sources };
}

/**
 * 给 `host-control`（电脑连电脑）用的 URL 清单。
 *
 * 原始实现只收 http(s)，其它一律 `catch` 后静默丢弃。这里**不丢**：
 * 不能用的进 `skipped` 并带原因，调用方可以打日志/上报。
 *
 * @param {Array} lines
 * @returns {{urls:string[], skipped:Array<{url:string,reason:string}>}}
 */
export function toHostControlUrls(lines = []) {
  const urls = [];
  const skipped = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    if (!line || typeof line.url !== 'string' || !line.url) continue;
    if (isTcAddress(line.url)) {
      skipped.push({ url: line.url, reason: 'tc-needs-local-bridge' });
      continue;
    }
    if (line.transport === 'tcp') {
      skipped.push({ url: line.url, reason: 'tcp-needs-native-forwarder' });
      continue;
    }
    urls.push(line.url);
  }
  return { urls, skipped };
}

/**
 * 老版本 App 认识的等价条目（http → `direct`，tcp → `tcp`）。
 * **只在总控清单生成**，不要写进 manualLanUrl / manualTcpUrl（会互相覆盖）。
 * @param {Array} lines
 */
export function legacyEquivalents(lines = []) {
  const out = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    if (!line || typeof line.url !== 'string' || !line.url) continue;
    out.push({
      kind: line.transport === 'tcp' ? 'tcp' : 'direct',
      url: line.url,
      name: line.name || '',
    });
  }
  return out;
}

/** 日志/状态展示用：地址永远不带 query / fragment / 凭据（校验阶段已禁，这里再加一道）。 */
export function safeForLog(url) {
  const s = typeof url === 'string' ? url : '';
  if (!s) return '';
  if (isTcAddress(s)) return `tc…(${s.length})`;
  try {
    const u = new URL(s);
    return `${u.protocol}//${u.host}`;
  } catch {
    return s.slice(0, 40);
  }
}
