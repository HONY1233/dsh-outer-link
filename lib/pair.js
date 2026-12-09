/**
 * 一次性配对票据 + 公钥登记。
 *
 * 流程（APK 侧）：
 * 1. PC 侧调 `open()` 拿到票据 + expiresAt，画进二维码（或显示 6 组字符）；
 * 2. APK 扫码 → `POST /dsh-outer-link/v1/pair {ticket, pubkey}`；
 * 3. 服务端 `redeem()` 校验票据 → 登记公钥指纹 → 签发 bearer token；
 * 4. APK 把 token 存 SecureStore（Keystore），之后每个请求带 `Authorization: Bearer`。
 *
 * 三条硬规则：
 * - **一次性**：票据用过立刻作废，且先置位再签发（异常路径也不留可重放票据）；
 * - **有窗口**：默认 120 s（与方案 §3.2 的 `pair(ttl)` 一致）。过期即废，不做宽限；
 * - **配对端点在门禁之外**：否则永远配不上。它的凭据就是票据本身。
 *
 * 票据是 43 字符 base64url（32 字节随机），与 bearer token 同形状但语义不同。
 */

import crypto from 'node:crypto';

import { isTokenShaped, randomToken } from './auth.js';

/** 默认配对窗口（秒）。 */
export const PAIR_TTL_SEC = 120;

/** 同时存活的未用票据上限。超过就淘汰最早的那张。 */
export const MAX_OPEN_TICKETS = 8;

/** 公钥长度下限（PEM / base64 都远大于此）。 */
const MIN_PUBKEY_LEN = 16;
const MAX_PUBKEY_LEN = 8192;

/** 公钥指纹：sha256 前 16 hex，只存指纹不存原文。 */
export function fingerprintOf(pubkey) {
  return crypto.createHash('sha256').update(String(pubkey), 'utf8').digest('hex').slice(0, 16);
}

/**
 * @param {object} opts
 * @param {number} [opts.ttlSec=120]
 * @param {() => number} [opts.now=Date.now]
 * @param {number} [opts.maxTickets=8]
 * @param {(meta:{label:string,fingerprint:string}) => {token:string, expiresAt:number}} [opts.issueToken]
 * @param {{mint:Function,verify:Function,consume:Function}|null} [opts.ticketAuthority]
 *        无状态票据权威（lib/ticket.js）。传了就**优先用它**：
 *        CLI 进程签发的票据只有它认，内存 Map 认不出别的进程开的票。
 * @param {{info?:Function,warn?:Function}} [opts.logger]
 */
export function createPairing(opts = {}) {
  const {
    ttlSec = PAIR_TTL_SEC,
    now = () => Date.now(),
    maxTickets = MAX_OPEN_TICKETS,
    issueToken = null,
    ticketAuthority = null,
    logger = null,
  } = opts;

  /** ticket -> { createdAt, expiresAt, used, label } */
  const tickets = new Map();
  /** fingerprint -> { label, addedAt, lastRedeemAt } */
  const allowed = new Map();

  const log = {
    info: (m) => logger && logger.info && logger.info(`[pair] ${m}`),
    warn: (m) => logger && logger.warn && logger.warn(`[pair] ${m}`),
  };

  /** 清掉已用/过期的票据，避免 Map 无限增长。 */
  function prune() {
    const t = now();
    for (const [ticket, rec] of tickets) {
      if (rec.used || rec.expiresAt <= t) tickets.delete(ticket);
    }
  }

  /**
   * 开一张新票据。
   * @param {{label?:string}} [meta]
   * @returns {{ticket:string, expiresAt:number, ttlSec:number}}
   */
  function open(meta = {}) {
    // 有权威时交给它：签出来的票据 CLI 与常驻进程都能验，跨进程配对才成立。
    if (ticketAuthority) {
      const r = ticketAuthority.mint(meta);
      log.info(`开票据（签名态），${r.ttlSec}s 有效`);
      return { ticket: r.ticket, expiresAt: r.expiresAt, ttlSec: r.ttlSec };
    }
    prune();
    // 超上限先淘汰最早的那张（不是让它永远有效）
    if (tickets.size >= maxTickets) {
      let oldestKey = null;
      let oldestAt = Infinity;
      for (const [ticket, rec] of tickets) {
        if (rec.createdAt < oldestAt) {
          oldestAt = rec.createdAt;
          oldestKey = ticket;
        }
      }
      if (oldestKey) tickets.delete(oldestKey);
    }
    const ticket = randomToken();
    const createdAt = now();
    const expiresAt = createdAt + ttlSec * 1000;
    tickets.set(ticket, {
      createdAt,
      expiresAt,
      used: false,
      label: typeof meta.label === 'string' ? meta.label : '',
    });
    log.info(`开票据，${ttlSec}s 有效，当前未用 ${tickets.size} 张`);
    return { ticket, expiresAt, ttlSec };
  }

  /**
   * 兑换票据。
   * @param {string} ticket
   * @param {{pubkey?:string, label?:string}} [meta]
   * @returns {{ok:true, token:string, expiresAt:number, fingerprint:string, label:string}
   *          |{ok:false, reason:string}}
   */
  function redeem(ticket, meta = {}) {
    // ── ① 票据校验（不消费）──────────────────────────────────────
    // 有权威：验签名 + 有效期 + 是否已用；无权威：退回内存 Map（纯测试场景）。
    let rec = null;
    if (ticketAuthority) {
      const v = ticketAuthority.verify(ticket);
      if (!v.ok) return { ok: false, reason: v.reason };
    } else {
      if (!isTokenShaped(ticket)) return { ok: false, reason: 'bad-ticket' };

      rec = tickets.get(ticket);
      if (!rec) return { ok: false, reason: 'unknown-ticket' };
      if (rec.used) return { ok: false, reason: 'used-ticket' };
      if (rec.expiresAt <= now()) {
        tickets.delete(ticket);
        return { ok: false, reason: 'expired-ticket' };
      }
    }

    // ── ② 公钥校验 ───────────────────────────────────────────────
    // 放在消费票据之前：公钥写错是**可纠正**的错，不该把一次性票据直接烧掉。
    // 公钥：P1 允许不传（先把通道打通），传了就必须形状合法
    let fingerprint = '';
    const pubkey = meta.pubkey;
    if (pubkey != null && pubkey !== '') {
      if (typeof pubkey !== 'string' || pubkey.length < MIN_PUBKEY_LEN || pubkey.length > MAX_PUBKEY_LEN) {
        return { ok: false, reason: 'bad-pubkey' };
      }
      fingerprint = fingerprintOf(pubkey);
    }

    if (typeof issueToken !== 'function') return { ok: false, reason: 'no-issuer' };

    // ── ③ 消费票据（先置位，再签发）──────────────────────────────
    // 即使签发抛异常，这张票据也不能被重放。
    // 不立刻 delete：保留「已用」痕迹才能区分「重放」（used-ticket）和「瞎猜」
    // （unknown-ticket），审计时这两件事性质完全不同。
    if (ticketAuthority) {
      const c = ticketAuthority.consume(ticket);
      if (!c.ok) return { ok: false, reason: c.reason };
    } else {
      rec.used = true;
    }

    // 走权威时没有内存记录（rec 为 null），票据自带的 label 只在 CLI 侧可见，
    // 所以这里只用调用方传入的 label，缺省给一个中性名字。
    const fromTicket = rec && typeof rec.label === 'string' ? rec.label : '';
    const label = typeof meta.label === 'string' && meta.label ? meta.label : fromTicket || 'paired-device';

    let issued;
    try {
      issued = issueToken({ label, fingerprint });
    } catch (err) {
      log.warn(`签发失败：${err && err.message ? err.message : err}`);
      return { ok: false, reason: 'issue-failed' };
    }
    if (!issued || !isTokenShaped(issued.token)) return { ok: false, reason: 'issue-failed' };

    if (fingerprint) {
      allowed.set(fingerprint, { label, addedAt: now(), lastRedeemAt: now() });
    }
    log.info(`配对成功：${label}${fingerprint ? ` fp=${fingerprint}` : '（无公钥）'}`);

    return { ok: true, token: issued.token, expiresAt: issued.expiresAt || 0, fingerprint, label };
  }

  /** 吊销某个公钥的登记（注意：不动已签发的 token，token 由 authManager.revoke 单独处理）。 */
  function unallow(fingerprint) {
    return allowed.delete(fingerprint);
  }

  /** 是否已登记某公钥。 */
  function isAllowed(fingerprint) {
    return !!fingerprint && allowed.has(fingerprint);
  }

  /** 已登记公钥清单（脱敏，只有指纹）。 */
  function listAllowed() {
    return [...allowed.entries()].map(([fingerprint, rec]) => ({ fingerprint, ...rec }));
  }

  /** 未用票据数（监控/测试用）。 */
  function pendingCount() {
    prune();
    return tickets.size;
  }

  /** 测试用：直接看某张票据状态。 */
  function inspect(ticket) {
    const rec = tickets.get(ticket);
    if (!rec) return null;
    return { ...rec };
  }

  return { open, redeem, unallow, isAllowed, listAllowed, pendingCount, inspect };
}
