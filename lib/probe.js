/**
 * 上游存活探针（状态上报用）。
 *
 * 只做一件事：dsh 本体端口还能不能连上。
 *
 * 为什么单独一个文件：`status.js` 是纯状态机（好测、无 IO），IO 放这里，
 * 这样状态语义的测试不需要开真实 socket。
 *
 * 阈值取 1500ms：本机回环正常在 1ms 内，1500ms 已经是"卡住"。
 */

import net from 'node:net';

/** 默认探测超时。 */
export const PROBE_TIMEOUT_MS = 1500;

/**
 * 探一次上游端口。
 *
 * @param {object} opts
 * @param {string} [opts.host='127.0.0.1']
 * @param {number|(() => number)} [opts.port=3080]  传函数则每次现读
 * @param {number} [opts.timeoutMs=1500]
 * @returns {Promise<Array<{line:string, reason:string, target:string}>>} 问题条目（空 = 正常）
 */
export function probeUpstream(opts = {}) {
  const { host = '127.0.0.1', port = 3080, timeoutMs = PROBE_TIMEOUT_MS } = opts;

  let resolved;
  try {
    resolved = typeof port === 'function' ? port() : port;
  } catch {
    return Promise.resolve([{ line: 'dsh', reason: 'bad-port', target: `${host}:?` }]);
  }
  const n = Number(resolved);
  const target = `${host}:${Number.isInteger(n) && n > 0 ? n : '?'}`;
  if (!Number.isInteger(n) || n <= 0) {
    return Promise.resolve([{ line: 'dsh', reason: 'bad-port', target }]);
  }

  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    let sock = null;

    const finish = (problems) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try {
        if (sock) sock.destroy();
      } catch {
        /* ignore */
      }
      resolve(problems);
    };

    try {
      sock = net.connect({ host, port: n });
    } catch (err) {
      finish([{ line: 'dsh', reason: err && err.code ? err.code : 'connect-threw', target }]);
      return;
    }

    timer = setTimeout(() => finish([{ line: 'dsh', reason: 'timeout', target }]), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    sock.once('connect', () => finish([]));
    sock.once('error', (err) => finish([{ line: 'dsh', reason: err && err.code ? err.code : 'error', target }]));
  });
}
