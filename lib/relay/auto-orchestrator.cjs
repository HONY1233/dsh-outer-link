// 2026-12-10：新增。启动时那次自动编排升级成运行时闭环：周期复查 + 端口变化即时触发，
// 决策仍是 auto-lines.cjs 的纯函数，这里只管节拍、去重写盘与失败退避。
'use strict';

/**
 * 自动线路编排的运行时闭环。
 *
 * 为什么需要它：`auto-lines.cjs` 只是一次性的决策函数，宿主要在启动时调一次。可现实是
 * 「启动那一刻 Tailscale 还没登录」「命名隧道半路崩了」「局域网端口冲突换了号」都会发生，
 * 一次性编排之后就再也没人把线路补回去，用户看到的是「明明开了 Tailscale，手机还是连不上」。
 *
 * 三件事：
 *  1. **周期复查**：默认 30 秒一轮；Tailscale 探不到时放慢到 2 分钟，省掉每轮都 spawn CLI。
 *  2. **去重写盘**：patch 里的值和 state 现值逐格比对，全一样就一个字都不写。
 *  3. **失败退避**：拉起命名隧道失败时按 5s→10s→…→60s 退避，不在崩溃现场疯狂重启。
 *
 * 这个模块不 require 任何通道实现：探测、写盘、起进程全部由调用方注入，
 * 所以测试里可以拿假时钟与假探测器把每个分支走一遍。
 */

const { decideAutoLines } = require('./auto-lines.cjs');

/** 正常运行时的复查间隔。 */
const DEFAULT_INTERVAL_MS = 30_000;
/** 探不到 Tailscale（没装 / 没登录）时的复查间隔：没必要每 30 秒问一次。 */
const IDLE_INTERVAL_MS = 120_000;
/** 自动拉起命名隧道失败后的首次退避，之后逐次翻倍，封顶 MAX_RETRY_MS。 */
const BASE_RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;

/**
 * @param {object} options
 * @param {object} options.state relay.json 内存状态（唯一真值）
 * @param {{ update: (patch: object, options?: object) => Promise<any> }} options.settings
 * @param {() => object} options.readTailnet 读 Tailscale 状态（`tailnet/detect.cjs` 的 readStatus）
 * @param {object|null} [options.cloudflareNamed] 命名隧道（`start` / `status`）
 * @param {() => boolean} [options.cloudflareConfigured] 没有 cloudflareNamed 时用它判断「有没有凭据」
 * @param {(message: string, ...rest: any[]) => void} [options.log]
 * @param {number} [options.intervalMs]
 * @param {number} [options.idleIntervalMs]
 * @param {() => number} [options.now]
 * @param {(fn: () => void, ms: number) => any} [options.setTimer]
 * @param {(handle: any) => void} [options.clearTimer]
 */
function createAutoOrchestrator(options = {}) {
  const {
    state,
    settings,
    readTailnet,
    cloudflareNamed = null,
    cloudflareConfigured = () => false,
    log = () => {},
    intervalMs = DEFAULT_INTERVAL_MS,
    idleIntervalMs = IDLE_INTERVAL_MS,
    now = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (handle) => clearTimeout(handle),
  } = options;

  if (!state || typeof state !== 'object') throw new Error('自动编排缺少 state');
  if (!settings || typeof settings.update !== 'function') throw new Error('自动编排缺少 settings.update');
  if (typeof readTailnet !== 'function') throw new Error('自动编排缺少 readTailnet');

  let snapshot = { at: 0, patch: {}, decisions: [], actions: [] };
  let timer = null;
  let stopped = false;
  let running = null;
  let retryFailures = 0;
  let retryAt = 0;

  /** 面板读的那份快照：形状与 5c619f5 的 `autoLinesSnapshot` 逐格一致。 */
  const snapshotOf = () => snapshot;

  /** 失败退避：下一次允许尝试的时刻。 */
  const retryDelay = () => {
    const step = Math.min(BASE_RETRY_MS * 2 ** Math.max(retryFailures - 1, 0), MAX_RETRY_MS);
    return step;
  };

  /**
   * 命名隧道此刻的运行态。`userStopped` 由装配层给的取值器决定 ——
   * 只有用户按过「断开」才算他不想跑，进程自己崩掉不算。
   */
  function cloudflareState() {
    let status = {};
    if (cloudflareNamed && typeof cloudflareNamed.status === 'function') {
      try { status = cloudflareNamed.status() || {}; } catch (error) {
        log('自动编排读命名隧道状态失败：%s', error && error.message ? error.message : error);
        status = {};
      }
    }
    const configured = typeof status.configured === 'boolean'
      ? status.configured
      : Boolean(cloudflareConfigured());
    let userStopped = false;
    if (cloudflareNamed && typeof cloudflareNamed.userStopped === 'function') {
      try { userStopped = cloudflareNamed.userStopped() === true; } catch { userStopped = false; }
    }
    return {
      configured,
      running: status.running === true,
      starting: status.starting === true,
      retrying: status.retrying === true,
      enabled: status.enabled,
      userStopped,
    };
  }

  /** 只写真的变了的格：全一样就一次盘都不落。 */
  async function applyPatch(patch) {
    const keys = Object.keys(patch || {});
    if (!keys.length) return 0;
    const changed = keys.filter((key) => state[key] !== patch[key]);
    if (!changed.length) return 0;
    const delta = {};
    for (const key of changed) delta[key] = patch[key];
    // notify:false —— 这两格只影响「上报哪条线路」，不改变隧道/局域网怎么连，不惊动订阅者。
    await settings.update(delta, { notify: false });
    return changed.length;
  }

  /** 执行 `start-cloudflare-named`，带失败退避。 */
  async function startCloudflareNamed() {
    if (!cloudflareNamed || typeof cloudflareNamed.start !== 'function') return false;
    if (now() < retryAt) return false;
    try {
      await cloudflareNamed.start();
    } catch (error) {
      retryFailures += 1;
      retryAt = now() + retryDelay();
      log('自动拉起命名隧道失败（第 %d 次，%d 秒后再试）：%s', retryFailures, Math.round(retryDelay() / 1000), error && error.message ? error.message : error);
      return false;
    }
    // start() 只负责把进程拉起来，连上与否看下一轮状态；这一轮就算成功，退避清零。
    retryFailures = 0;
    retryAt = 0;
    return true;
  }

  /** 走一轮决策。被并发调用时复用同一轮，不叠着跑。 */
  function runOnce() {
    if (stopped) return Promise.resolve(snapshot);
    if (running) return running;
    running = (async () => {
      let tailnet = null;
      try {
        tailnet = readTailnet();
      } catch (error) {
        tailnet = { available: false, reason: String(error && error.message ? error.message : error) };
      }
      const result = decideAutoLines({
        state,
        tailnet,
        autoTailnet: state.autoTailnet !== false,
        autoCloudflare: state.autoCloudflare !== false,
        cloudflare: cloudflareState(),
      });
      let decisions = result.decisions;
      // 退避窗口内不发 start：把它如实改成 skip，面板上看得到「为什么这轮没动」。
      const cooling = now() < retryAt;
      if (cooling) {
        decisions = decisions.map((row) => (row.action === 'start'
          ? { ...row, action: 'skip', reason: 'backoff' }
          : row));
      }
      try {
        await applyPatch(result.patch);
      } catch (error) {
        log('自动编排写盘失败：%s', error && error.message ? error.message : error);
      }
      const actions = [];
      if (!cooling && result.actions.includes('start-cloudflare-named')) {
        if (await startCloudflareNamed()) actions.push('start-cloudflare-named');
      }
      snapshot = { at: now(), patch: result.patch, decisions, actions };
      return snapshot;
    })().finally(() => { running = null; });
    return running;
  }

  /** 排下一轮：探不到 Tailscale 时放慢，避免每 30 秒 spawn 一次 CLI。 */
  function schedule() {
    if (stopped) return;
    if (timer) clearTimer(timer);
    const idle = !snapshot.decisions.some((row) => row.line === 'tailnet' && row.action !== 'skip');
    timer = setTimer(async () => {
      timer = null;
      await runOnce();
      schedule();
    }, idle ? idleIntervalMs : intervalMs);
    // 后台定时器不该把进程钉住（Node 的 unref；测试注入的假定时器没有这个方法）。
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function start() {
    if (stopped) return Promise.resolve(snapshot);
    return runOnce().then((value) => { schedule(); return value; });
  }

  function stop() {
    stopped = true;
    if (timer) { clearTimer(timer); timer = null; }
    return Promise.resolve(snapshot);
  }

  /**
   * 就地补一轮（不等周期到点）：端口换了、或者某条线路刚起完，调用方希望状态立刻回正。
   * 不做防抖 —— `runOnce` 自己保证不并发，重复调用最多多打一次探测。
   */
  function trigger() {
    return runOnce();
  }

  return { start, stop, trigger, runOnce, snapshot: snapshotOf };
}

module.exports = { createAutoOrchestrator, DEFAULT_INTERVAL_MS, IDLE_INTERVAL_MS };
