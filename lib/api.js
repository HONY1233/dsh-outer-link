/**
 * 插件自有的 HTTP API（`/dsh-outer-link/v1/*`）。
 *
 * 为什么要自己开一组路由，而不是塞进 dsh：
 * - **配对端点必须在门禁之外**，否则永远配不上（票据本身就是凭据）；
 * - 线路清单 / 状态是"电脑侧事实"，不该由远端 dsh 的路由表决定；
 * - 全部前缀命中即本地处理，**不转发**：外部拿这个前缀探路只会得到 404。
 *
 * 路由：
 * | 方法 | 路径 | 门禁 | 说明 |
 * |---|---|---|---|
 * | POST | `/pair`   | 无（凭票据） | 兑换票据 → 签发 bearer token |
 * | GET  | `/health` | 无 | 极简存活探针，不泄漏线路/凭据 |
 * | GET  | `/health`、`/healthz`、`/livez`、`/readyz`（根级） | 无 | 监控标准路径别名，同上响应；上游 DSH 全是 404，接管不撞车 |
 * | GET  | `/lines`  | 需 token | 统一线路清单 |
 * | GET  | `/status` | 需 token | 状态快照（checked / lines / offline） |
 * | POST | `/revoke` | 需 token | 吊销当前 token |
 */

import { extractBearer, isTokenShaped, isUpgradeRequest } from './auth.js';
import { pathnameForRouting } from './routes.js';
import { legacyEquivalents, safeForLog, toHostControlUrls } from './lines.js';

/** 所有自有 API 的前缀。 */
export const API_PREFIX = '/dsh-outer-link/v1';

/**
 * 根级探活别名。
 *
 * 为什么需要：外部监控（UptimeRobot / K8s probe / 各种健康检查脚本）默认探 `/health`。
 * 没有别名时，`/health` 会穿过本地 API 落到门禁上拿到 **401** ——
 * 监控据此判定「服务挂了」，人肉排查也会误以为异常（本机 200、公网 401 的假象）。
 *
 * 敢接管的前提：**上游 DSH 对下列路径一律 404**（2026-12-09 实测 3080），
 * 所以不存在抢路由的问题。响应体与 `/dsh-outer-link/v1/health` 完全一致，
 * 仍然只报存活与名字，不泄漏线路 / 凭据 / 上游端口。
 */
export const PROBE_PATHS = new Set(['/health', '/healthz', '/livez', '/readyz']);

/** 请求体上限：配对请求只带 ticket + pubkey，4KB 足够。 */
const BODY_LIMIT = 4096;

/**
 * 简易滑动窗口限流（内存）。
 *
 * 用途只有一个：让配对端点不能被无成本地猜。
 * 43 字符随机票据本来猜不出来，但"每次猜测都跑一遍 sha256/查表"也要有成本上限。
 *
 * @param {object} opts
 * @param {number} [opts.windowMs=60000]
 * @param {number} [opts.max=10]
 * @param {() => number} [opts.now=Date.now]
 */
export function createRateLimiter(opts = {}) {
  const { windowMs = 60000, max = 10, now = () => Date.now() } = opts;
  /** key -> number[] 命中时间戳 */
  const hits = new Map();

  function prune(key, t) {
    const arr = hits.get(key);
    if (!arr) return [];
    const kept = arr.filter((x) => t - x < windowMs);
    if (kept.length) hits.set(key, kept);
    else hits.delete(key);
    return kept;
  }

  /**
   * 记一次命中。
   * @returns {{allowed:boolean, remaining:number, retryAfterMs:number}}
   */
  function hit(key) {
    const k = String(key || 'unknown');
    const t = now();
    const arr = prune(k, t);
    if (arr.length >= max) {
      const retryAfterMs = Math.max(0, windowMs - (t - arr[0]));
      return { allowed: false, remaining: 0, retryAfterMs };
    }
    arr.push(t);
    hits.set(k, arr);
    return { allowed: true, remaining: Math.max(0, max - arr.length), retryAfterMs: 0 };
  }

  /** 只查不计。 */
  function inspect(key) {
    const k = String(key || 'unknown');
    const arr = prune(k, now());
    return { count: arr.length, remaining: Math.max(0, max - arr.length) };
  }

  function reset(key) {
    if (key === undefined) hits.clear();
    else hits.delete(String(key));
  }

  return { hit, inspect, reset, get size() { return hits.size; } };
}

/** 限流用的客户端标识：CF 场景用真实 IP，隧道场景退化成回环（单用户可接受）。 */
export function clientKeyOf(req) {
  const h = (req && req.headers) || {};
  const cf = h['cf-connecting-ip'];
  if (cf) return String(cf);
  const xff = h['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  const sock = req && req.socket ? req.socket : null;
  return (sock && sock.remoteAddress) || 'unknown';
}

/** 写 JSON 响应（统一 no-store，避免中间层缓存凭据状态）。 */
function json(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...(extraHeaders || {}),
  });
  res.end(body);
}

/** 读 JSON body（带大小上限）。 */
function readJson(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      if (size > limit) return; // 已经拒绝，后续 chunk 直接丢
      size += chunk.length;
      if (size > limit) {
        // ★ 不能 req.destroy()：那会让客户端收到 ECONNRESET/EPIPE 而不是 413。
        //   resume() 把剩余字节读掉丢弃，保证响应能正常写出去。
        try {
          req.resume();
        } catch {
          /* ignore */
        }
        reject(Object.assign(new Error('body too large'), { code: 'BODY_TOO_LARGE' }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(Object.assign(new Error('invalid json'), { code: 'BAD_JSON' }));
      }
    });
    req.on('error', reject);
  });
}

/**
 * @param {object} opts
 * @param {object} opts.auth       createAuthManager() 的返回值
 * @param {object} opts.pairing    createPairing() 的返回值
 * @param {() => Array} [opts.getLines]
 * @param {() => object} [opts.getStatus]
 * @param {() => object} [opts.getInfo]     { name, version }
 * @param {object} [opts.logger]            { info, warn }
 * @param {object} [opts.rateLimiter]       createRateLimiter() 的返回值（默认 10 次/分钟）
 */
export function createApi(opts = {}) {
  const {
    auth,
    pairing,
    getLines = () => [],
    getStatus = () => ({ checked: false, lines: null }),
    getInfo = () => ({ name: 'dsh-outer-link', version: '0.0.0' }),
    logger = null,
    rateLimiter = createRateLimiter({ windowMs: 60000, max: 10 }),
  } = opts;

  const log = {
    info: (m) => logger && logger.info && logger.info(`[api] ${m}`),
    warn: (m) => logger && logger.warn && logger.warn(`[api] ${m}`),
  };

  function unauthorized(res, extra) {
    json(res, 401, { ok: false, reason: 'unauthorized', ...(extra || {}) }, { 'www-authenticate': 'Bearer' });
  }

  function needToken(req, res) {
    // 本地 API 只认 Authorization 头：不在这里支持 ?token=（那是 WS 升级的妥协）
    const bearer = extractBearer(req);
    if (!bearer) {
      unauthorized(res);
      return false;
    }
    // 复用同一个校验器：伪造一个只带 Bearer 的视图，避免 query token 混进来
    const ok = auth.verify({ url: '/', headers: { authorization: `Bearer ${bearer}` } });
    if (!ok) {
      unauthorized(res);
      return false;
    }
    return true;
  }

  async function handlePair(req, res) {
    if (req.method !== 'POST') {
      json(res, 405, { ok: false, reason: 'method-not-allowed' }, { allow: 'POST' });
      return;
    }

    const gate = rateLimiter.hit(`pair:${clientKeyOf(req)}`);
    if (!gate.allowed) {
      json(res, 429, { ok: false, reason: 'too-many-requests', retryAfterMs: gate.retryAfterMs }, {
        'retry-after': String(Math.ceil(gate.retryAfterMs / 1000)),
      });
      return;
    }

    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      const code = err && err.code === 'BODY_TOO_LARGE' ? 413 : 400;
      json(res, code, { ok: false, reason: err && err.code ? err.code : 'bad-request' });
      return;
    }

    const result = pairing.redeem(body.ticket, { pubkey: body.pubkey, label: body.label });
    if (!result.ok) {
      log.warn(`配对失败：${result.reason}`);
      // 401 而不是 403：票据无效 = 未认证。具体 reason 对没有票据的人没有额外价值。
      json(res, 401, { ok: false, reason: result.reason });
      return;
    }

    log.info(`配对成功：${result.label}`);
    json(res, 200, {
      ok: true,
      token: result.token,
      expiresAt: result.expiresAt,
      fingerprint: result.fingerprint,
      label: result.label,
    });
  }

  function handleHealth(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { ok: false, reason: 'method-not-allowed' }, { allow: 'GET, HEAD' });
      return;
    }
    const info = getInfo() || {};
    // 只报存活与名字：不报凭据数量、不报线路、不报上游端口
    json(res, 200, { ok: true, name: info.name || 'dsh-outer-link', version: info.version || '' });
  }

  function handleLines(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { ok: false, reason: 'method-not-allowed' }, { allow: 'GET, HEAD' });
      return;
    }
    if (!needToken(req, res)) return;
    let lines = [];
    let skipped = [];
    let sources = {};
    try {
      const got = getLines() || {};
      lines = got.lines || [];
      skipped = got.skipped || [];
      sources = got.sources || {};
    } catch (err) {
      log.warn(`取线路失败：${err && err.message ? err.message : err}`);
      json(res, 500, { ok: false, reason: 'lines-unavailable' });
      return;
    }
    json(res, 200, {
      ok: true,
      count: lines.length,
      lines,
      skipped,
      sources,
      // 老 APK 兼容：direct/tcp 两类等价条目
      legacy: legacyEquivalents(lines),
      // 「电脑连电脑」可用的 URL 子集，tc/tcp 线路附原因
      hostControl: toHostControlUrls(lines),
    });
  }

  function handleStatus(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { ok: false, reason: 'method-not-allowed' }, { allow: 'GET, HEAD' });
      return;
    }
    if (!needToken(req, res)) return;
    let snap;
    try {
      snap = getStatus() || {};
    } catch (err) {
      log.warn(`取状态失败：${err && err.message ? err.message : err}`);
      json(res, 500, { ok: false, reason: 'status-unavailable' });
      return;
    }
    json(res, 200, { ok: true, status: snap });
  }

  function handleRevoke(req, res) {
    if (req.method !== 'POST') {
      json(res, 405, { ok: false, reason: 'method-not-allowed' }, { allow: 'POST' });
      return;
    }
    const token = extractBearer(req);
    if (!isTokenShaped(token)) {
      unauthorized(res);
      return;
    }
    if (!auth.verify({ url: '/', headers: { authorization: `Bearer ${token}` } })) {
      unauthorized(res);
      return;
    }
    const done = auth.revoke(token);
    log.info(`吊销当前凭据：${done ? '成功' : '未找到'}`);
    json(res, 200, { ok: true, revoked: done });
  }

  /**
   * 处理一个请求。
   * @returns {boolean} true = 已接手（proxy 不再转发）；false = 不是本插件路径
   */
  function handleApi(req, res) {
    let route;
    try {
      const path = pathnameForRouting(req.url);
      // 根级探活别名优先于前缀判断，也优先于门禁：
      // 监控默认探 /health，落到门禁就是 401，会被判成「服务挂了」。
      if (PROBE_PATHS.has(path)) {
        handleHealth(req, res);
        return true;
      }
      if (!path.startsWith(`${API_PREFIX}/`)) return false;
      route = path.slice(API_PREFIX.length); // '/pair'
    } catch {
      return false;
    }

    // WS 升级不带本地 API —— 线路清单不需要长连接
    if (isUpgradeRequest(req)) {
      json(res, 400, { ok: false, reason: 'not-supported' });
      return true;
    }

    try {
      switch (route) {
        case '/pair':
          void handlePair(req, res).catch((err) => {
            log.warn(`pair 处理异常：${err && err.message ? err.message : err}`);
            try {
              if (!res.headersSent) json(res, 500, { ok: false, reason: 'internal' });
              else res.destroy();
            } catch {
              /* ignore */
            }
          });
          return true;
        case '/health':
          handleHealth(req, res);
          return true;
        case '/lines':
          handleLines(req, res);
          return true;
        case '/status':
          handleStatus(req, res);
          return true;
        case '/revoke':
          handleRevoke(req, res);
          return true;
        default:
          // 前缀命中但路由不存在：不转发，直接 404（外部探路到此为止）
          json(res, 404, { ok: false, reason: 'unknown-route' });
          return true;
      }
    } catch (err) {
      log.warn(`API 处理异常（${safeForLog(req && req.url)}）：${err && err.message ? err.message : err}`);
      try {
        if (!res.headersSent) json(res, 500, { ok: false, reason: 'internal' });
        else res.destroy();
      } catch {
        /* ignore */
      }
      return true;
    }
  }

  // 暴露前缀：proxy 的 upgrade 分支靠它判断"这个路径不许升级"
  handleApi.prefix = API_PREFIX;
  return handleApi;
}
