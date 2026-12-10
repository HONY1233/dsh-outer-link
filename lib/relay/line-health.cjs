// 2026-12-10：新增。线路健康度：主动探测每条上报线路，连续失败的那条沉到底，
// 恢复后自动升回原位（顺序本身不动，只做稳定分区）。
'use strict';

/**
 * 上报线路的健康度与排序。
 *
 * 为什么要有它：`provider-lines.cjs` 给的顺序是**配置顺序**，跟「此刻哪条通」没有关系。
 * 一条已经死掉的公网线路排在前面，手机就会先撞一次超时才轮到能用那条 —— 这在弱网下
 * 就是「明明有可用线路，打开却要等十几秒」。
 *
 * 这里只做两件事，不做「按延迟重排」这种会打乱厂商优先级的动作：
 *  1. 主动探测每条线路（http(s) 打一次请求，tcp / mqtt 拨一次端口），记下通没通、延迟、连续失败次数；
 *  2. 排序时做**稳定分区**：健康与未知的保持原顺序在前，连续失败到阈值的整体沉底，
 *     它们恢复后自然回到原位 —— 不会出现「顺序每次轮询都在跳」。
 *
 * 探测函数、时钟、定时器全部可注入，测试里不碰真实网络。
 */

/** 每轮探测的间隔；面板轮询比这勤得多，别每条线路都打一遍。 */
const HEALTH_INTERVAL_MS = 60_000;
/** 单次探测的超时：超过就当这条不通。 */
const HEALTH_TIMEOUT_MS = 3_000;
/** 连续失败几次算「这条不能用了」。一次抖动不该把它沉底。 */
const DOWN_AFTER_FAILS = 3;

/** 一条线路的初始健康账。 */
function freshRecord() {
  return {
    ok: null,
    latencyMs: 0,
    fails: 0,
    lastOkAt: 0,
    lastFailAt: 0,
    checkedAt: 0,
    detail: '',
    probing: false,
  };
}

/**
 * 把一条线路地址拆成探测需要的形状。
 * http(s) 走 HTTP 请求；`tcp` 与 `mqtt` 都只验证端口能拨通（前者本来就是裸 TCP，
 * 后者的 WSS 能否握手要带协议，这里只确认「这台机器在不在」）。
 */
function probeTargetOf(url, transport) {
  const raw = typeof url === 'string' ? url.trim() : '';
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      return { kind: parsed.protocol === 'https:' ? 'https' : 'http', host: parsed.hostname, port: Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80) };
    } catch {
      return null;
    }
  }
  const bare = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const cut = bare.lastIndexOf(':');
  if (cut <= 0) return null;
  const host = bare.slice(0, cut).replace(/^\[|\]$/g, '');
  const port = Number(bare.slice(cut + 1));
  if (!host || !Number.isInteger(port) || port <= 0) return null;
  // 裸 TCP 与 WSS 都只拨端口：transport 只影响语义，不影响探测方式。
  return { kind: 'tcp', host, port, transport: transport === 'mqtt' ? 'mqtt' : 'tcp' };
}

/**
 * 默认探测器：真的去拨一次。
 *
 * 判据刻意宽松 —— HTTP 只要拿到**任何响应**就算通（401 / 404 说明网络与 TLS 都是好的，
 * 只是路径不对），只有连接失败、TLS 失败、超时才判死。
 */
function defaultProbe(url, transport, timeoutMs = HEALTH_TIMEOUT_MS) {
  const target = probeTargetOf(url, transport);
  if (!target) return Promise.resolve({ ok: false, latencyMs: 0, detail: '地址不可解析' });
  const started = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok, detail) => {
      if (settled) return;
      settled = true;
      resolve({ ok, latencyMs: Date.now() - started, detail: detail || '' });
    };
    if (target.kind === 'tcp') {
      const socket = require('node:net').connect({ host: target.host, port: target.port });
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => { socket.destroy(); done(true); });
      socket.once('timeout', () => { socket.destroy(); done(false, 'ECONNTIMEOUT'); });
      socket.once('error', (error) => done(false, error && error.code ? error.code : String(error)));
      return;
    }
    const lib = target.kind === 'https' ? require('node:https') : require('node:http');
    const req = lib.request({
      host: target.host,
      port: target.port,
      path: '/',
      method: 'GET',
      timeout: timeoutMs,
      rejectUnauthorized: false,
      headers: { accept: 'application/json', 'user-agent': 'dsh-outer-link-health' },
    }, (res) => {
      // 有响应头就说明这条线路通：状态码说明不了「手机能不能用」，但 4xx/5xx 也证明端口活着。
      res.resume();
      done(true, `HTTP ${res.statusCode}`);
    });
    req.on('timeout', () => { req.destroy(); done(false, 'ETIMEDOUT'); });
    req.on('error', (error) => done(false, error && error.code ? error.code : String(error)));
    req.end();
  });
}

/**
 * @param {object} [options]
 * @param {(url:string, transport:string, timeoutMs:number) => Promise<{ok:boolean, latencyMs?:number, detail?:string}>} [options.probe]
 * @param {() => number} [options.now]
 * @param {(message: string, ...rest: any[]) => void} [options.log]
 * @param {number} [options.intervalMs]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.downAfter]
 */
function createLineHealth(options = {}) {
  const {
    probe = defaultProbe,
    now = () => Date.now(),
    log = () => {},
    intervalMs = HEALTH_INTERVAL_MS,
    timeoutMs = HEALTH_TIMEOUT_MS,
    downAfter = DOWN_AFTER_FAILS,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (handle) => clearTimeout(handle),
  } = options;

  const table = new Map();
  let timer = null;
  let stopped = false;
  let getLines = () => [];

  const recordOf = (url) => table.get(url) || null;

  /** 这条线路此刻算不算「不能用了」：连续失败到阈值才沉底，未知（没探过）不算。 */
  function isDown(url) {
    const record = recordOf(url);
    return Boolean(record && record.ok === false && record.fails >= downAfter);
  }

  /**
   * 探测一条线路。并发调用同一地址时复用上一次（`probing` 挡住重复拨号）。
   * 成功后连续失败清零 —— 这就是「恢复后自动升回」的机制。
   */
  async function check(line) {
    const url = line && typeof line.url === 'string' ? line.url.trim() : '';
    if (!url) return null;
    const record = table.get(url) || freshRecord();
    if (record.probing) return record;
    record.probing = true;
    table.set(url, record);
    const started = now();
    let result;
    try {
      result = await probe(url, line.transport || 'http', timeoutMs);
    } catch (error) {
      result = { ok: false, latencyMs: 0, detail: String(error && error.message ? error.message : error) };
    }
    const at = now();
    record.probing = false;
    record.checkedAt = at;
    if (result && result.ok) {
      record.ok = true;
      record.fails = 0;
      record.lastOkAt = at;
      record.latencyMs = Math.max(0, Number(result.latencyMs) || (at - started));
    } else {
      record.ok = false;
      record.fails += 1;
      record.lastFailAt = at;
    }
    record.detail = result && result.detail ? String(result.detail) : '';
    table.set(url, record);
    if (record.ok === false && record.fails >= downAfter) {
      log('线路探测连续失败 %d 次，先沉底：%s（%s）', record.fails, url, record.detail);
    }
    return record;
  }

  /** 一轮巡检：只探「没探过」或「这一拍到期」的线路，顺手清掉已消失的线路。 */
  async function sweep() {
    let lines = [];
    try {
      lines = getLines() || [];
    } catch (error) {
      log('线路健康巡检取不到线路清单：%s', error && error.message ? error.message : error);
      return;
    }
    const alive = new Set();
    const due = [];
    for (const line of lines) {
      const url = line && typeof line.url === 'string' ? line.url.trim() : '';
      if (!url) continue;
      alive.add(url);
      const record = table.get(url);
      // 正在探的那条跳过；探过且还没到期的也跳过。**没探过的必须探**（record 为空≠到期）。
      if (record && record.probing) continue;
      if (record && record.checkedAt && now() - record.checkedAt < intervalMs) continue;
      due.push(line);
    }
    // 线路已经从清单里消失（用户删了 / 隧道停了）：账也删掉，不给下次复活留幽灵。
    for (const url of [...table.keys()]) {
      if (!alive.has(url)) table.delete(url);
    }
    await Promise.all(due.map((line) => check(line)));
  }

  /**
   * 排序：**稳定分区**，不是按延迟重排。
   *
   * 手机侧依赖的厂商优先级（ZeroNews → 节点小宝 → FRP → tailnet → 自定义 → MQTT）
   * 一个字都不动；只有已经确认死掉的那几条整体挪到最后，恢复后自然回到原位。
   */
  function order(lines) {
    if (!Array.isArray(lines) || lines.length < 2) return Array.isArray(lines) ? lines : [];
    const up = [];
    const down = [];
    for (const line of lines) {
      const url = line && typeof line.url === 'string' ? line.url.trim() : '';
      if (url && isDown(url)) down.push(line);
      else up.push(line);
    }
    return down.length ? [...up, ...down] : up;
  }

  /** 给面板 / 状态接口的一份只读快照：键是线路地址。 */
  function snapshot() {
    const out = {};
    for (const [url, record] of table) {
      out[url] = {
        ok: record.ok,
        latencyMs: record.latencyMs,
        fails: record.fails,
        lastOkAt: record.lastOkAt,
        lastFailAt: record.lastFailAt,
        checkedAt: record.checkedAt,
        detail: record.detail,
      };
    }
    return out;
  }

  function schedule() {
    if (stopped) return;
    if (timer) clearTimer(timer);
    timer = setTimer(async () => {
      timer = null;
      await sweep();
      schedule();
    }, intervalMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  /** @param {() => Array<{url:string, transport?:string}>} linesOf */
  function start(linesOf) {
    if (typeof linesOf === 'function') getLines = linesOf;
    stopped = false;
    return sweep().then(() => { schedule(); return snapshot(); });
  }

  function stop() {
    stopped = true;
    if (timer) { clearTimer(timer); timer = null; }
  }

  return { start, stop, sweep, check, order, isDown, snapshot, recordOf, downAfter };
}

module.exports = {
  createLineHealth,
  defaultProbe,
  probeTargetOf,
  HEALTH_INTERVAL_MS,
  HEALTH_TIMEOUT_MS,
  DOWN_AFTER_FAILS,
};
