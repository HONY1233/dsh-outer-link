/**
 * 两层门禁 + 凭据管理。
 *
 * 关键点（原 D3 / issue #115 的同类修法）：
 * 1. **不认回环地址特权**。经隧道进来的请求 remoteAddress 也是 127.0.0.1，
 *    所以「是回环就放行」等于把公网放进来。本文件**从不读取 remoteAddress**。
 *    本机管理走 dsh 原生端口（3080），不经过 3082。
 * 2. **敏感片段按原始 URL 判定**，包含 fragment。只剥 `?` 的判定会被
 *    `/x#/authAdminUnlock` 绕过。
 * 3. **fail-closed**：判定函数抛异常时返回拒绝，不是放行。
 *
 * 两层：
 * - 外部访问层：配对票据 → bearer token（pair.js 签发，本文件存储与校验）；
 * - 管理后台层：`reset-auth` 物理开关（touch 一个文件即吊销全部凭据）。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { normalizeRoute, unsafeRequestTarget } from './routes.js';

/** 外部访问不该出现的路径片段（含 fragment 也要拦）。 */
export const SENSITIVE_PATTERNS = Object.freeze([
  '/authAdminUnlock',
  '/__dsh_bridge__',
  '/reset-auth',
  '/internal-tunnel',
]);

/** token / 票据统一形状：32 字节 base64url = 43 字符。 */
export const TOKEN_LEN = 43;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * 是否为合法形状的 token（形状不对直接拒绝，不查表）。
 * @param {unknown} v
 */
export function isTokenShaped(v) {
  return typeof v === 'string' && v.length === TOKEN_LEN && TOKEN_RE.test(v);
}

/** 生成一个 43 字符 base64url 随机串。 */
export function randomToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * token 的落盘键：sha256 hex。
 *
 * 为什么要哈希而不是明文：`tokens.json` 一旦随备份/云盘/调试拷贝外流，
 * 明文 token 就是可直接使用的凭据；哈希后泄露不等于凭据泄露。
 * 校验时对候选 token 现算哈希再查表，常数额外开销可忽略。
 * @param {string} token
 */
export function hashToken(token) {
  return `sha256:${crypto.createHash('sha256').update(String(token)).digest('hex')}`;
}

const HASH_RE = /^sha256:[0-9a-f]{64}$/;

/**
 * 原始 URL 里是否含敏感片段（不看 pathname，故意包含 fragment）。
 * @param {string} rawUrl
 * @returns {string|null} 命中的片段，没有则 null
 */
export function matchSensitive(rawUrl) {
  const s = rawUrl == null ? '' : String(rawUrl);
  // percent-encoding 绕过：`/%61uthAdminUnlock` 原文不含敏感片段，但上游按
  // 标准解码后会命中。这里按上游的视角解码后再判（最多两轮，防双重编码）。
  let decoded = s;
  for (let i = 0; i < 2; i += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break; // 非法编码：按原文继续判，别把判定搞崩
    }
  }
  for (const needle of SENSITIVE_PATTERNS) {
    if (s.includes(needle) || decoded.includes(needle)) return needle;
  }
  return null;
}

/**
 * 从 query 里剥掉 `token=` —— 转发给 dsh 之前必须做。
 *
 * 为什么：WS 客户端（浏览器 WebSocket / 部分原生实现）无法设 Authorization 头，
 * 只能用 `?token=`。但上游 dsh 会把它写进访问日志、也可能进 Referer。
 * 所以 token 只在门禁处消费一次，转发前抹掉。
 *
 * 线性实现，不用 URL 类（相对路径 + 非法字符时 new URL 会抛）。
 * @param {string} rawUrl
 * @returns {string} 剥掉 token 后的 URL
 */
export function stripTokenParam(rawUrl) {
  const s = rawUrl == null ? '/' : String(rawUrl);
  const q = s.indexOf('?');
  if (q === -1) return s;
  const head = s.slice(0, q);
  const tail = s.slice(q + 1);
  const hash = tail.indexOf('#');
  const query = hash === -1 ? tail : tail.slice(0, hash);
  const frag = hash === -1 ? '' : tail.slice(hash);
  if (!query.includes('token=')) return s;

  const kept = [];
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq === -1 ? pair : pair.slice(0, eq);
    if (key === 'token') continue;
    kept.push(pair);
  }
  const outQuery = kept.length ? `?${kept.join('&')}` : '';
  return `${head}${outQuery}${frag}`;
}

/** 从 Authorization: Bearer 取 token。 */
export function extractBearer(req) {
  const h = req && req.headers ? req.headers.authorization : null;
  if (!h) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(String(h).trim());
  return m ? m[1] : null;
}

/** 从原始 URL 的 query 取 token（只给 WS upgrade 用）。 */
export function extractQueryToken(rawUrl) {
  const s = rawUrl == null ? '' : String(rawUrl);
  const q = s.indexOf('?');
  if (q === -1) return null;
  for (const pair of s.slice(q + 1).split('#')[0].split('&')) {
    const eq = pair.indexOf('=');
    if (eq === -1) continue;
    if (pair.slice(0, eq) === 'token') {
      try {
        return decodeURIComponent(pair.slice(eq + 1));
      } catch {
        return pair.slice(eq + 1);
      }
    }
  }
  return null;
}

/** 判定本次请求是不是 WS 升级。 */
export function isUpgradeRequest(req) {
  const headers = (req && req.headers) || {};
  const upgradeHeader = String(headers.upgrade || '').toLowerCase();
  const connectionHeader = String(headers.connection || '').toLowerCase();
  return upgradeHeader === 'websocket' || connectionHeader.includes('upgrade');
}

/**
 * 凭据管理器：token 签发 / 校验 / 吊销 / 持久化。
 *
 * 不读 remoteAddress、不签 adminToken、不区分「本机 / 隧道」——
 * 经 3082 的请求只有一个身份来源：bearer token。
 *
 * @param {object} opts
 * @param {string|null} [opts.resetAuthPath]  该文件存在即吊销全部凭据（物理开关）
 * @param {string|null} [opts.persistPath]    token 落盘路径（建议 600 权限，放 ~/.dsh/ 下）
 * @param {number} [opts.tokenTtlSec=0]       0 = 不过期；>0 = 签发后 N 秒过期
 * @param {() => number} [opts.now=Date.now]
 * @param {{info?:Function,warn?:Function}} [opts.logger]
 */
export function createAuthManager(opts = {}) {
  const {
    resetAuthPath = null,
    persistPath = null,
    tokenTtlSec = 0,
    now = () => Date.now(),
    logger = null,
  } = opts;

  /** token 的 sha256 -> { label, fingerprint, createdAt, expiresAt, lastUsedAt } */
  const tokens = new Map();

  const log = {
    info: (m) => logger && logger.info && logger.info(`[auth] ${m}`),
    warn: (m) => logger && logger.warn && logger.warn(`[auth] ${m}`),
  };

  function persist() {
    if (!persistPath) return;
    try {
      const dir = path.dirname(persistPath);
      if (dir && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const rows = [];
      for (const [hash, rec] of tokens) rows.push({ hash, ...rec });
      const tmp = `${persistPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ v: 2, tokens: rows }, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, persistPath);
      try {
        fs.chmodSync(persistPath, 0o600);
      } catch {
        /* ignore */
      }
    } catch (err) {
      log.warn(`凭据落盘失败（内存态仍可用）：${err && err.message ? err.message : err}`);
    }
  }

  function load() {
    if (!persistPath) return;
    try {
      if (!fs.existsSync(persistPath)) return;
      const raw = fs.readFileSync(persistPath, 'utf8');
      const parsed = JSON.parse(raw);
      const rows = Array.isArray(parsed && parsed.tokens) ? parsed.tokens : [];
      let skipped = 0;
      let migrated = 0;
      for (const row of rows) {
        if (!row) {
          skipped += 1;
          continue;
        }
        // v2：只认 hash；v1：明文 token → 现算 hash（透明迁移，用户无需重新配对）
        let hash = '';
        if (typeof row.hash === 'string' && HASH_RE.test(row.hash)) {
          hash = row.hash;
        } else if (isTokenShaped(row.token)) {
          hash = hashToken(row.token);
          migrated += 1;
        } else {
          skipped += 1;
          continue;
        }
        if (row.expiresAt && row.expiresAt <= now()) {
          skipped += 1;
          continue;
        }
        tokens.set(hash, {
          label: typeof row.label === 'string' ? row.label : '',
          fingerprint: typeof row.fingerprint === 'string' ? row.fingerprint : '',
          createdAt: Number(row.createdAt) || 0,
          expiresAt: Number(row.expiresAt) || 0,
          lastUsedAt: Number(row.lastUsedAt) || 0,
        });
      }
      log.info(`载入 ${tokens.size} 个凭据${skipped ? `，跳过 ${skipped} 条无效/过期` : ''}`);
      if (migrated) {
        // 立刻回写：磁盘上的明文只在这次启动时存在
        persist();
        log.info(`凭据文件已迁移为哈希存储（v2，${migrated} 条）`);
      }
    } catch (err) {
      // 文件坏了不能把插件带崩，也不能因此放行（tokens 保持空 = 全部拒绝）
      log.warn(`凭据文件读取失败，按空处理：${err && err.message ? err.message : err}`);
    }
  }

  /** 清空全部凭据（吊销）。 */
  function revokeAll(reason = '') {
    const n = tokens.size;
    tokens.clear();
    persist();
    if (n) log.warn(`已吊销全部 ${n} 个凭据${reason ? `（${reason}）` : ''}`);
    return n;
  }

  /**
   * 物理开关：文件存在 → 吊销全部凭据并删除文件。
   * 返回 true 表示本次请求期间发生过重置（该请求按拒绝处理，fail-closed）。
   */
  function consumeResetFlag() {
    if (!resetAuthPath) return false;
    try {
      if (!fs.existsSync(resetAuthPath)) return false;
      revokeAll('reset-auth 开关');
      fs.unlinkSync(resetAuthPath);
      log.warn('reset-auth 已消费并删除，APK 需重新配对');
      return true;
    } catch (err) {
      log.warn(`reset-auth 处理失败：${err && err.message ? err.message : err}`);
      return false;
    }
  }

  /**
   * 签发 token。
   * @param {{label?:string, fingerprint?:string}} meta
   * @returns {{token:string, expiresAt:number}}
   */
  function issue(meta = {}) {
    const token = randomToken();
    const createdAt = now();
    const expiresAt = tokenTtlSec > 0 ? createdAt + tokenTtlSec * 1000 : 0;
    tokens.set(hashToken(token), {
      label: typeof meta.label === 'string' ? meta.label : '',
      fingerprint: typeof meta.fingerprint === 'string' ? meta.fingerprint : '',
      createdAt,
      expiresAt,
      lastUsedAt: 0,
    });
    persist();
    return { token, expiresAt };
  }

  /** 吊销单个 token。 */
  function revoke(token) {
    if (!isTokenShaped(token)) return false;
    const hash = hashToken(token);
    if (!tokens.has(hash)) return false;
    tokens.delete(hash);
    persist();
    return true;
  }

  /**
   * 校验请求。不看 remoteAddress。
   * @param {object} req
   * @returns {boolean}
   */
  function verify(req) {
    try {
      if (consumeResetFlag()) return false;

      const raw = req && req.url ? String(req.url) : '/';
      let token = extractBearer(req);
      if (!token && isUpgradeRequest(req)) token = extractQueryToken(raw);

      if (!isTokenShaped(token)) return false;

      const hash = hashToken(token);
      const rec = tokens.get(hash);
      if (!rec) return false;
      if (rec.expiresAt && rec.expiresAt <= now()) {
        tokens.delete(hash);
        persist();
        return false;
      }
      rec.lastUsedAt = now();
      return true;
    } catch {
      return false;
    }
  }

  load();

  return {
    verify,
    issue,
    revoke,
    revokeAll,
    consumeResetFlag,
    size: () => tokens.size,
    /** 脱敏清单：只给前缀与元数据，不返回可用于认证的完整 token。 */
    list: () =>
      // 只给哈希前缀：它不可用于认证，也足够让用户区分不同设备
      [...tokens.entries()].map(([hash, rec]) => ({
        prefix: hash.slice(7, 13),
        label: rec.label,
        fingerprint: rec.fingerprint,
        createdAt: rec.createdAt,
        expiresAt: rec.expiresAt,
        lastUsedAt: rec.lastUsedAt,
      })),
    get resetAuthPath() {
      return resetAuthPath;
    },
  };
}

/**
 * 造一个 guard(req) → { allow, status?, reason? }。
 *
 * @param {object} opts
 * @param {boolean} [opts.enabled=false]  关闭时只保留敏感路径/opaque origin 拦截
 * @param {(req:object)=>boolean} [opts.verify]  凭据校验函数（authManager.verify）
 */
export function createGuard(opts = {}) {
  const { enabled = false, verify = null } = opts;

  return function guard(req) {
    try {
      const raw = req && req.url ? String(req.url) : '/';

      // ⓪ 畸形请求目标：absolute-form / `//host` / `..` 段
      const unsafe = unsafeRequestTarget(raw);
      if (unsafe) {
        return { allow: false, status: 400, reason: `unsafe request target: ${unsafe}` };
      }

      // ① 敏感片段：原始 URL 任一位置命中即拒绝（含 `#` 之后，含 percent-encoding）
      const hit = matchSensitive(raw);
      if (hit) {
        return { allow: false, status: 403, reason: `sensitive path: ${hit}` };
      }

      // ② 不透明 Origin：WS 升级带 Origin: null 一律拒绝（opaque origin 永不放行）
      if (isUpgradeRequest(req) && String((req.headers || {}).origin || '').trim().toLowerCase() === 'null') {
        return { allow: false, status: 403, reason: 'opaque origin' };
      }

      // ③ 门禁未开：只做代理 correctness
      if (!enabled) return { allow: true };

      // ④ 门禁开启：必须通过凭据校验（缺失校验器 = 一律拒绝）
      if (typeof verify !== 'function') {
        return { allow: false, status: 401, reason: 'auth enabled but no verifier' };
      }
      if (verify(req) === true) {
        // token 只在门禁处消费一次，转发前抹掉（WS 用 ?token= 的场景）
        if (typeof req.url === 'string' && req.url.includes('token=')) {
          req.url = stripTokenParam(req.url);
        }
        return { allow: true };
      }
      return { allow: false, status: 401, reason: 'unauthorized' };
    } catch (err) {
      // fail-closed：判定本身出错不许放行
      return { allow: false, status: 500, reason: `guard error: ${err && err.message ? err.message : err}` };
    }
  };
}

/**
 * 便捷判定：给测试和日志用，返回 'allow' | 'deny'。
 */
export function guardVerdict(guard, rawUrl) {
  const v = guard({ url: rawUrl, headers: {} });
  return v && v.allow ? 'allow' : 'deny';
}

export { normalizeRoute };
