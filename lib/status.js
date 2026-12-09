/**
 * 状态上报（T1.5）。
 *
 * 核心语义 —— **「没检查过」和「检查过没问题」是两件事**：
 * - `lines === null`：还没检查过（插件刚起来、探针没跑完）→ 宿主不该显示"无线路"
 * - `lines === []`：检查过，确实没有线路 / 没有发现问题
 * - `lines.length > 0`：确有问题的条目
 *
 * 混用这两种会让 UI 把"不知道"画成"没有"，用户以为线路全挂了。
 *
 * 三条行为：
 * 1. **10s 权威轮询** + 即时上报（`markOff` 不等轮询）；
 * 2. 探针不重叠：上一次没跑完，本轮跳过；
 * 3. 探针抛异常**不往外抛**，转成 `offline + reason`。
 */

/** 默认轮询间隔。 */
export const DEFAULT_INTERVAL_MS = 10000;

/**
 * @param {object} opts
 * @param {number} [opts.intervalMs=10000]
 * @param {() => (Array|Promise<Array>)} [opts.probe]  返回「问题条目」数组
 * @param {(snapshot:object) => void} [opts.onReport]  每次状态变化回调
 * @param {() => number} [opts.now=Date.now]
 * @param {boolean} [opts.unref=false]  轮询定时器是否 unref（长驻插件应保持 false）
 */
export function createStatus(opts = {}) {
  const {
    intervalMs = DEFAULT_INTERVAL_MS,
    probe = null,
    onReport = null,
    now = () => Date.now(),
    unref = false,
  } = opts;

  /** @type {{checked:boolean, at:number|null, lines:Array|null, offline:boolean, reason:string}} */
  let snapshot = { checked: false, at: null, lines: null, offline: false, reason: '' };

  let timer = null;
  let inFlight = false;
  let lastError = '';
  /**
   * 代际计数：`markOff()` / `stop()` 之后，仍在飞的探针结果一律作废。
   * 没有它时，markOff 把状态置为离线后，旧探针回来又把 offline 翻回 false
   * （TCP connect 慢于掉线事件时必现）。
   */
  let generation = 0;

  /** 深拷贝一层：`lines` 是数组，浅拷贝会把内部引用漏出去给调用方改坏。 */
  function snapshotCopy() {
    return {
      ...snapshot,
      lines: Array.isArray(snapshot.lines) ? [...snapshot.lines] : snapshot.lines,
    };
  }

  function emit() {
    if (typeof onReport !== 'function') return;
    try {
      onReport(snapshotCopy());
    } catch {
      /* 回调抛异常不影响状态机 */
    }
  }

  function set(next) {
    snapshot = { ...snapshot, ...next, at: next.at !== undefined ? next.at : now() };
    emit();
  }

  /** 当前快照（一层深拷贝，调用方改不坏内部状态）。 */
  function get() {
    return snapshotCopy();
  }

  /**
   * 立刻跑一次探针。
   * @returns {Promise<object>} 跑完后的快照
   */
  async function check() {
    if (typeof probe !== 'function') {
      // 没有探针：保持「未检查」语义，不要假装检查过
      return get();
    }
    if (inFlight) return get();
    inFlight = true;
    const gen = generation;
    try {
      const result = await probe();
      if (gen !== generation) return get(); // 已被 markOff/stop 作废
      const lines = Array.isArray(result) ? result : [];
      lastError = '';
      set({ checked: true, lines, offline: false, reason: '' });
    } catch (err) {
      if (gen !== generation) return get();
      const reason = err && err.message ? err.message : String(err);
      lastError = reason;
      // 探针失败 = 不知道，不是「没有线路」。lines 置空并标 offline，
      // 同时 checked 置 true（确实检查了，只是没成功）。
      set({ checked: true, lines: [], offline: true, reason });
    } finally {
      inFlight = false;
    }
    return get();
  }

  /**
   * 进程退出等"确定掉线"事件：立刻上报，不等轮询。
   * @param {string} reason
   */
  function markOff(reason = 'offline') {
    generation += 1;
    set({ checked: true, lines: [], offline: true, reason: String(reason) });
    return get();
  }

  /** 启动轮询（幂等）。 */
  function start() {
    if (timer) return false;
    timer = setInterval(() => {
      void check();
    }, intervalMs);
    if (unref && typeof timer.unref === 'function') timer.unref();
    void check();
    return true;
  }

  /** 停止轮询（幂等）。 */
  function stop() {
    if (!timer) return false;
    generation += 1; // 在飞探针作废：dispose 后不该再 emit
    clearInterval(timer);
    timer = null;
    return true;
  }

  return {
    check,
    markOff,
    start,
    stop,
    get,
    get running() {
      return !!timer;
    },
    get lastError() {
      return lastError;
    },
  };
}
