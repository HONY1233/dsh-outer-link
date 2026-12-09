/**
 * 无状态配对票据（HMAC 签名 + 文件化密钥）。
 *
 * 为什么不用 pair.js 里的内存 Map：
 * 票据必须由一个**独立 CLI 进程**开出来，再被**常驻的 dsh 进程**验证。
 * 两者不共享内存、也不该为这件事开 IPC，所以票据只能自己携带凭据：
 * `HMAC(secret, version|exp|nonce)`。密钥落盘到 `stateDir/secret`（0600），双方读同一份。
 *
 * 三条硬规则（与 pair.js 对齐）：
 * - **一次性**：兑换时用 `flag: "wx"` 建占位文件，EEXIST 即「已用」。
 *   文件系统的原子创建保证并发兑换只有一个成功，天然防重放，不需要进程间锁。
 * - **有窗口**：exp 被签名覆盖，改不了；过期即废，不宽限。
 * - **形状即拒绝**：先判长度、版本、签名形状，再碰任何 IO。
 *
 * 票据形状：`v1.<expBase36>.<nonce>.<sig>`，约 74 字符，二维码与手输都能容纳。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { resolveStateDir } from './state.js';

/** 票据版本前缀。换算法时改这里，旧票据自然失效。 */
export const TICKET_VERSION = 'v1';

/** 密钥长度（字节）。 */
const SECRET_BYTES = 32;
/** nonce 长度（字节）：9 字节 → base64url 12 字符，生日碰撞可忽略。 */
const NONCE_BYTES = 9;
/** nonce 的 base64url 长度。 */
const NONCE_LEN = 12;
/** 签名 base64url 长度（32 字节 → 43 字符）。 */
const SIG_LEN = 43;
/** 票据整体长度上限，超了直接拒（防止拿超长串占内存或打日志）。 */
const MAX_TICKET_LEN = 200;
/** 已用占位文件的清理宽限：过期 1 小时后的标记可以删。 */
const MARKER_GRACE_MS = 60 * 60 * 1000;

const NONCE_RE = /^[A-Za-z0-9_-]{12}$/;
const SIG_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * 取（必要时生成）密钥。并发安全：`wx` 只有一方能建成，其余读现成的。
 * 文件损坏（长度不对）时备份后重建 —— 已签发票据随之失效，这是可接受的（票据只有 120 s）。
 *
 * @param {string} stateDir
 * @param {{warn?:Function}|null} [logger]
 * @returns {Buffer} 32 字节密钥
 */
export function loadOrCreateSecret(stateDir, logger = null) {
  const warn = (m) => logger && logger.warn && logger.warn(`[ticket] ${m}`);
  const secretPath = path.join(stateDir, 'secret');

  const readOk = () => {
    const buf = fs.readFileSync(secretPath);
    if (buf.length !== SECRET_BYTES) throw new Error(`secret 长度 ${buf.length} != ${SECRET_BYTES}`);
    return buf;
  };

  try {
    return readOk();
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      warn(`密钥不可用（${err.message}），备份后重建`);
      try {
        fs.renameSync(secretPath, `${secretPath}.corrupt-${Date.now()}`);
      } catch {
        /* ignore */
      }
    }
  }

  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const fresh = crypto.randomBytes(SECRET_BYTES);
  try {
    fs.writeFileSync(secretPath, fresh, { flag: 'wx', mode: 0o600 });
    return fresh;
  } catch (err) {
    if (err && err.code === 'EEXIST') return readOk();
    throw err;
  }
}

/** 对载荷签名。 */
function sign(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('base64url');
}

/**
 * 解析票据（**不校验签名**）。给测试与排查用：拆不开一律 null。
 * @param {unknown} ticket
 * @returns {{version:string, expiresAt:number, nonce:string, sig:string, payload:string}|null}
 */
export function parseTicket(ticket) {
  if (typeof ticket !== 'string' || ticket.length === 0 || ticket.length > MAX_TICKET_LEN) return null;
  const parts = ticket.split('.');
  if (parts.length !== 4) return null;
  const [version, expB36, nonce, sig] = parts;
  if (version !== TICKET_VERSION) return null;
  if (!NONCE_RE.test(nonce) || nonce.length !== NONCE_LEN) return null;
  if (!SIG_RE.test(sig) || sig.length !== SIG_LEN) return null;
  const expiresAt = Number.parseInt(expB36, 36);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) return null;
  return { version, expiresAt, nonce, sig, payload: `${version}|${expiresAt}|${nonce}` };
}

/**
 * 创建票据权威（签发 + 校验 + 一次性占位）。
 *
 * @param {object} opts
 * @param {string} opts.stateDir                     状态目录（与 tokens.json 同处）
 * @param {number} [opts.ttlSec=120]                 默认有效期
 * @param {() => number} [opts.now=Date.now]
 * @param {{info?:Function,warn?:Function}|null} [opts.logger]
 */
export function createTicketAuthority(opts = {}) {
  const { stateDir, ttlSec = 120, now = () => Date.now(), logger = null } = opts;
  if (!stateDir) throw new Error('stateDir 必填');

  const log = {
    info: (m) => logger && logger.info && logger.info(`[ticket] ${m}`),
    warn: (m) => logger && logger.warn && logger.warn(`[ticket] ${m}`),
  };

  const markerDir = path.join(stateDir, 'used');
  let secretCache = null;

  /** 密钥懒加载：第一次用到才建，插件启动不写盘。 */
  function secret() {
    if (!secretCache) secretCache = loadOrCreateSecret(stateDir, logger);
    return secretCache;
  }

  const markerPath = (nonce) => path.join(markerDir, nonce);

  /**
   * 校验票据（**不消费**）：只验形状、签名、有效期、是否已用。
   * @param {unknown} ticket
   * @returns {{ok:true, expiresAt:number, ttlMs:number, nonce:string}|{ok:false, reason:string}}
   */
  function verify(ticket) {
    const parsed = parseTicket(ticket);
    if (!parsed) return { ok: false, reason: 'bad-ticket' };

    const expected = sign(secret(), parsed.payload);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(parsed.sig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: 'bad-signature' };
    }

    const t = now();
    if (parsed.expiresAt <= t) return { ok: false, reason: 'expired-ticket' };
    if (fs.existsSync(markerPath(parsed.nonce))) return { ok: false, reason: 'used-ticket' };

    return { ok: true, expiresAt: parsed.expiresAt, ttlMs: parsed.expiresAt - t, nonce: parsed.nonce };
  }

  /** 顺手清掉过期很久的占位文件（目录很小，失败不影响主流程）。 */
  function pruneMarkers() {
    try {
      if (!fs.existsSync(markerDir)) return;
      const t = now();
      for (const name of fs.readdirSync(markerDir)) {
        const p = path.join(markerDir, name);
        let exp = 0;
        try {
          exp = Number(fs.readFileSync(p, 'utf8'));
        } catch {
          continue;
        }
        if (Number.isFinite(exp) && exp > 0 && exp + MARKER_GRACE_MS < t) {
          try {
            fs.unlinkSync(p);
          } catch {
            /* ignore */
          }
        }
      }
    } catch (err) {
      log.warn(`清理占位失败：${err && err.message ? err.message : err}`);
    }
  }

  /**
   * 消费票据：原子占位成功才算用掉。
   *
   * 调用顺序必须「先 verify → 再做自己的校验（如公钥格式）→ 最后 consume」，
   * 否则「公钥写错了」这种可纠正错误会把票据直接烧掉。
   *
   * @param {unknown} ticket
   * @returns {{ok:true, expiresAt:number}|{ok:false, reason:string}}
   */
  function consume(ticket) {
    const v = verify(ticket);
    if (!v.ok) return v;

    try {
      fs.mkdirSync(markerDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(markerPath(v.nonce), String(v.expiresAt), { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if (err && err.code === 'EEXIST') return { ok: false, reason: 'used-ticket' };
      log.warn(`占位失败：${err && err.message ? err.message : err}`);
      // fail-closed：占不上位就当用不了，不能放行（否则可能被重放）
      return { ok: false, reason: 'consume-failed' };
    }

    pruneMarkers();
    return { ok: true, expiresAt: v.expiresAt };
  }

  /**
   * 开一张票据。
   * @param {{ttlSec?:number, label?:string}} [meta]
   * @returns {{ticket:string, expiresAt:number, ttlSec:number, label:string}}
   */
  function mint(meta = {}) {
    const ttl = Number(meta.ttlSec) > 0 ? Number(meta.ttlSec) : Number(ttlSec) || 120;
    const expiresAt = now() + ttl * 1000;
    const nonce = crypto.randomBytes(NONCE_BYTES).toString('base64url');
    const payload = `${TICKET_VERSION}|${expiresAt}|${nonce}`;
    const ticket = `${TICKET_VERSION}.${expiresAt.toString(36)}.${nonce}.${sign(secret(), payload)}`;
    log.info(`开票据，${ttl}s 有效`);
    return { ticket, expiresAt, ttlSec: ttl, label: typeof meta.label === 'string' ? meta.label : '' };
  }

  return { mint, verify, consume, stateDir };
}

/**
 * 默认状态目录。与 index.js 的 `stateDirName` 默认值保持一致。
 * @param {string} homeDir
 * @param {string} [stateDirName]
 */
export function defaultStateDir(homeDir, stateDirName = 'dsh-outer-link') {
  // 与 lib/index.js 共用同一规则：DSH_HOME → ~/.dsh，并做一次老目录迁移。
  return resolveStateDir({ name: stateDirName, homeDir: homeDir || os.homedir() });
}
