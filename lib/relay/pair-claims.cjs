// 2026-12-10：局域网零接触配对——手机不扫码，凭 mDNS 发现电脑后自己生成票据来登记，电脑侧策略放行即配对。
'use strict';

/**
 * 零接触配对（不扫码）的一次性票据登记表。
 *
 * 与二维码那条路一样，配对阶段只认「一张一次性票据」：`pairKey = HKDF(ticket, instanceId)`，
 * 宿主用它解开手机发来的 `sealed`，回包同样用它加密。区别只在票据从哪来：
 *
 *  · 扫码：宿主生成票据、写进二维码、手机扫走；
 *  · 零接触：**手机自己生成**票据，随登记请求交过来，宿主只把它留在内存里等那条 sealed 请求。
 *
 * 为什么票据由手机生成、而不是宿主在回包里发一张：这条链路上没有任何加密，宿主若把票据
 * 写在响应里，同一 Wi-Fi 下旁观这次请求的人就能拿去自己配一台。手机生成的票据只在它自己的
 * 内存里，登记请求里那一份只留在旁车内存里、不再回传，链路上看不到第二份。
 *
 * 登记不等于放行：放不放行仍由电脑侧策略（`onApprove`）当场决定，被拒的登记直接不落表。
 * 登记记录还绑住来源地址——配对请求必须从同一个地址发出，拿别人的登记去配会落在「没有登记」
 * 那一档。票据只活很短一段时间（默认 3 分钟），配成功后立刻消费掉，重试要重新登记。
 *
 * 进程内表：旁车重拉即清空，用户重来一次即可。
 */

const crypto = require('node:crypto');

/** 票据形状：32 字节 base64url（与二维码票据、transfer ticket 同一种原语）。 */
const TICKET_RE = /^[A-Za-z0-9_-]{43}$/;

/** 登记有效期：够用户看一眼手机、点一下，又不给一条漏出去的票据长期可用的窗口。 */
const DEFAULT_TTL_MS = 3 * 60 * 1000;

/** 同时在册的登记上限：同一个 Wi-Fi 下刷新重试不该把内存堆满。 */
const MAX_CLAIMS = 32;

function createPairClaims(options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs > 0 ? options.ttlMs : DEFAULT_TTL_MS;
  const max = Number.isInteger(options.max) && options.max > 0 ? options.max : MAX_CLAIMS;

  /** claimId → { ticket, ip, device, expiresAt }。claimId 只进日志，不上线。 */
  const table = new Map();

  function prune(at = now()) {
    for (const [id, entry] of table) {
      if (entry.expiresAt <= at) table.delete(id);
    }
  }

  /**
   * 登记一张票据。
   *
   * 同一个来源地址只留一条：手机重试会重新生成票据，旧的那张留着只会让后面多试几把钥匙。
   * 表满时挤掉最早到期的那条，而不是拒绝新的——拒绝会让「有人在刷登记」把正常用户挡在外面。
   *
   * @param {{ ticket: string, ip?: string, device?: object }} input
   * @returns {{ claimId: string, expiresIn: number } | null} 票据形状不对回 null
   */
  function register(input = {}) {
    prune();
    const ticket = typeof input.ticket === 'string' ? input.ticket.trim() : '';
    if (!TICKET_RE.test(ticket)) return null;
    const ip = String(input.ip || '');
    for (const [id, entry] of table) {
      if (entry.ip === ip) table.delete(id);
    }
    if (table.size >= max) {
      let oldestId = null;
      let oldestAt = Infinity;
      for (const [id, entry] of table) {
        if (entry.expiresAt < oldestAt) { oldestAt = entry.expiresAt; oldestId = id; }
      }
      if (oldestId) table.delete(oldestId);
    }
    const claimId = crypto.randomBytes(9).toString('base64url');
    table.set(claimId, { ticket, ip, device: input.device && typeof input.device === 'object' ? input.device : {}, expiresAt: now() + ttlMs });
    return { claimId, expiresIn: Math.floor(ttlMs / 1000) };
  }

  /** 这个来源地址名下还活着的登记（按登记先后）。配对时逐张试，命中即用。 */
  function forIp(ip) {
    prune();
    const hits = [];
    for (const entry of table.values()) {
      if (entry.ip === String(ip || '')) hits.push(entry);
    }
    return hits;
  }

  /** 用掉一张票据：配成功之后登记立即作废。 */
  function consume(ticket) {
    for (const [id, entry] of table) {
      if (entry.ticket === ticket) table.delete(id);
    }
  }

  return { register, forIp, consume, prune, size: () => table.size };
}

module.exports = { createPairClaims, DEFAULT_TTL_MS, MAX_CLAIMS, TICKET_RE };
