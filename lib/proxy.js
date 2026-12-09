/**
 * 3082 固定 HTTP 反向代理。
 *
 * 为什么是「固定 HTTP 反向代理」而不是「TCP ingress」（v7.4 定稿）：
 * - 隧道 / 公网入口只认一个固定端口，端口漂移就变成「连上就断」；
 * - 落点（dsh 本体端口）每次请求现读，dsh 换端口不影响隧道；
 * - 在 HTTP 层才能做鉴权、剥 hop-by-hop、注入 SSE 保活帧 —— 纯 TCP pipe 做不到。
 *
 * 四防御（照 dsh-bridge）：
 * 1. 路由剥离 `?` 和 `#`（routes.js）—— 防 `#/authAdminUnlock` 绕过；
 * 2. 去尾斜杠线性扫描（routes.js）—— 防 ReDoS；
 * 3. Host 栅栏：改写 host/origin/referer 成回环，否则 dsh 回 403；
 * 4. hop-by-hop 剥离：connection / transfer-encoding 等不进响应。
 *
 * WS 三条硬边界（issue #81 教训）：
 * - upgrade 与普通 HTTP 走**同一个 guard**；
 * - 101 只透传 5 个白名单头（防上游注入 set-cookie）；
 * - 上游 socket 必须挂 error 监听，否则 RST 变未捕获异常打死 dsh 进程。
 */

import http from 'node:http';
import net from 'node:net';
import { createGuard } from './auth.js';
import { pathnameForRouting } from './routes.js';

/** hop-by-hop：只在单跳有效，不能透传。 */
export const HOP_BY_HOP = Object.freeze([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/** 101 回传白名单：只这 5 个头允许透传。 */
export const WS_101_ALLOW = Object.freeze([
  'connection',
  'upgrade',
  'sec-websocket-accept',
  'sec-websocket-extensions',
  'sec-websocket-protocol',
]);

/** SSE 保活帧：注释行，客户端忽略。 */
export const SSE_KEEPALIVE_FRAME = ': keepalive\n\n';

const MAX_WS_HEAD_BYTES = 64 * 1024;

function lowerSet(list) {
  return new Set(list.map((x) => x.toLowerCase()));
}

const HOP_SET = lowerSet(HOP_BY_HOP);
const WS101_SET = lowerSet(WS_101_ALLOW);

/** 剥掉 hop-by-hop 响应头。 */
export function stripHopByHop(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (!HOP_SET.has(String(k).toLowerCase())) out[k] = v;
  }
  return out;
}

/** 是否 SSE 响应。 */
export function isSseResponse(headers) {
  const ct = String((headers && headers['content-type']) || '').toLowerCase();
  return ct.includes('text/event-stream');
}

/**
 * @param {object} options
 * @param {number} [options.port=3082]
 * @param {string} [options.bindHost='127.0.0.1']
 * @param {string|Function} [options.targetHost='127.0.0.1'] 传函数则每次请求现读
 * @param {number|Function} [options.targetPort=3080]  传函数则每次请求现读
 * @param {Function} [options.guard]                  默认 createGuard()
 * @param {object} [options.logger]                   { info, warn }
 * @param {number} [options.sseKeepaliveMs=25000]
 * @param {boolean} [options.sseKeepalive=true]
 */
export function createProxy(options = {}) {
  const port = Number(options.port ?? 3082);
  const bindHost = options.bindHost || '127.0.0.1';
  const targetHost = options.targetHost ?? '127.0.0.1';
  const targetPort = options.targetPort ?? 3080;
  const sseKeepaliveMs = Number(options.sseKeepaliveMs ?? 25000);
  const sseKeepalive = options.sseKeepalive !== false;
  // 上游连不上时不能永久挂住客户端：WSL 实测连死端口可能是 DROP（不是 RST），
  // 没有这个超时客户端会一直等。
  const upstreamTimeoutMs = Number(options.upstreamTimeoutMs ?? 10000);
  const guard = options.guard || createGuard();
  // (req, res) => boolean；true 表示本插件已处理，不再转发
  const localHandler = typeof options.localHandler === 'function' ? options.localHandler : null;
  // 本地 API 前缀：这些路径的 WS 升级必须拒绝，不能转发上游
  const localPathPrefix = options.localPathPrefix || (localHandler && localHandler.prefix) || null;

  const rawLogger = options.logger || {};
  const log = {
    info: (m) => rawLogger.info && rawLogger.info(`[proxy] ${m}`),
    warn: (m) => rawLogger.warn && rawLogger.warn(`[proxy] ${m}`),
  };

  const stats = { http: 0, upgrade: 0, denied: 0, errors: 0, sse: 0 };

  /** 每次请求现读落点端口；非法值返回 0，让上层走 502。 */
  function resolveTargetPort() {
    let v;
    try {
      v = typeof targetPort === 'function' ? targetPort() : targetPort;
    } catch {
      return 0;
    }
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : 0;
  }

  /** 每次请求现读落点主机；空值回退回环，避免拼出非法 Host。 */
  function resolveTargetHost() {
    let v;
    try {
      v = typeof targetHost === 'function' ? targetHost() : targetHost;
    } catch {
      return '127.0.0.1';
    }
    const s = typeof v === 'string' ? v.trim() : '';
    return s || '127.0.0.1';
  }

  /** 构造上游请求头：Host 栅栏 + 不压缩。 */
  function buildUpstreamHeaders(req, tport) {
    const headers = {};
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (v === undefined) continue;
      if (HOP_SET.has(k.toLowerCase())) continue;
      headers[k] = v;
    }
    const authority = `127.0.0.1:${tport}`;
    headers.host = authority;
    if (headers.origin) headers.origin = `http://${authority}`;
    if (headers.referer) {
      try {
        const u = new URL(String(headers.referer));
        headers.referer = `http://${authority}${u.pathname}${u.search}`;
      } catch {
        delete headers.referer;
      }
    }
    // 不压缩：SSE 保活帧是明文，往压缩流里插明文会损坏字节流
    delete headers['accept-encoding'];
    return headers;
  }

  function denyHttp(res, verdict) {
    stats.denied += 1;
    const status = verdict.status || 401;
    const body = String(verdict.reason || 'unauthorized');
    res.writeHead(status, {
      'content-type': 'text/plain; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
    });
    res.end(body);
  }

  function handleHttp(req, res) {
    // ★ 本地 API 优先于门禁：配对端点必须在门禁之外（票据自己就是凭据）。
    //   handler 返回 true 表示已接手，绝不能再往上游转发。
    if (typeof localHandler === 'function') {
      let handled = false;
      try {
        handled = localHandler(req, res) === true;
      } catch (err) {
        log.warn(`本地处理器异常：${err && err.message ? err.message : err}`);
        handled = false;
      }
      if (handled) return;
    }

    const verdict = guard(req);
    if (!verdict || !verdict.allow) {
      denyHttp(res, verdict || {});
      return;
    }

    const tport = resolveTargetPort();
    if (!tport) {
      stats.errors += 1;
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('target port unavailable');
      return;
    }

    stats.http += 1;

    let upstream;
    try {
      upstream = http.request(
        {
          host: resolveTargetHost(),
          port: tport,
          method: req.method,
          path: req.url,
          headers: buildUpstreamHeaders(req, tport),
        },
        (up) => {
          const headers = stripHopByHop(up.headers);
          const sse = isSseResponse(headers);

          if (sse) {
            stats.sse += 1;
            // 三护栏：event-stream / 无 content-length / 不压缩
            delete headers['content-length'];
            if (headers['content-encoding']) {
              delete headers['content-encoding'];
              log.warn('SSE 响应带 content-encoding，已跳过保活注入（避免损坏字节流）');
            }
            res.writeHead(up.statusCode || 200, headers);
            if (typeof res.flushHeaders === 'function') res.flushHeaders();

            if (sseKeepalive && sseKeepaliveMs > 0) {
              const timer = setInterval(() => {
                try {
                  res.write(SSE_KEEPALIVE_FRAME);
                } catch {
                  /* 连接已断，close 事件会清掉定时器 */
                }
              }, sseKeepaliveMs);
              if (typeof timer.unref === 'function') timer.unref();
              const stop = () => clearInterval(timer);
              res.on('close', stop);
              res.on('finish', stop);
              up.on('close', stop);
            }
          } else {
            res.writeHead(up.statusCode || 200, headers);
          }

          up.pipe(res);
          up.on('error', (err) => {
            stats.errors += 1;
            log.warn(`上游响应错误：${err && err.message ? err.message : err}`);
            try {
              res.destroy();
            } catch {
              /* ignore */
            }
          });
        },
      );
    } catch (err) {
      stats.errors += 1;
      log.warn(`构造上游请求失败：${err && err.message ? err.message : err}`);
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('bad gateway');
      return;
    }

    upstream.on('error', (err) => {
      stats.errors += 1;
      log.warn(`上游请求错误：${err && err.message ? err.message : err}`);
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('bad gateway');
      } else {
        try {
          res.destroy();
        } catch {
          /* ignore */
        }
      }
    });

    // 上游静默不响应（DROP / 半开连接）时的兜底。
    // ★ 不能用 upstream.setTimeout()：那是 socket 空闲超时，TCP 还没建连时不生效，
    //   而且响应体阶段（SSE 长流）不该被空闲超时砍掉。这里只给「连接 + 响应头」阶段计时。
    let connTimer = null;
    const clearConnTimer = () => {
      if (connTimer) {
        clearTimeout(connTimer);
        connTimer = null;
      }
    };
    if (upstreamTimeoutMs > 0) {
      connTimer = setTimeout(() => {
        connTimer = null;
        log.warn(`上游 ${upstreamTimeoutMs}ms 未返回响应头，断开`);
        try {
          upstream.destroy(new Error(`upstream timeout ${upstreamTimeoutMs}ms`));
        } catch {
          /* ignore */
        }
      }, upstreamTimeoutMs);
    }
    upstream.on('response', clearConnTimer);
    upstream.on('error', clearConnTimer);

    res.on('close', () => {
      try {
        upstream.destroy();
      } catch {
        /* ignore */
      }
    });

    req.pipe(upstream);
  }

  function refuseUpgrade(socket, status, reason) {
    stats.denied += 1;
    const text =
      status === 400
        ? 'Bad Request'
        : status === 403
          ? 'Forbidden'
          : status === 502
            ? 'Bad Gateway'
            : 'Unauthorized';
    try {
      socket.write(`HTTP/1.1 ${status} ${text}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    } catch {
      /* ignore */
    }
    socket.destroy();
    if (reason) log.warn(`拒绝 WS 升级：${reason}`);
  }

  function handleUpgrade(req, socket, head) {
    // ★ 本地 API 路径不接受 WS 升级。
    //   注意：upgrade 请求走的是 server 的 'upgrade' 事件，**不会进 handleHttp**，
    //   所以 `localHandler` 在这里根本不会被调用 —— 必须单独判前缀，
    //   否则外部拿 `/dsh-outer-link/v1/*` 发升级请求会被原样转发给 dsh。
    if (localPathPrefix) {
      let localPath = null;
      try {
        localPath = pathnameForRouting(req && req.url);
      } catch {
        localPath = null;
      }
      if (localPath && localPath.startsWith(localPathPrefix)) {
        refuseUpgrade(socket, 400, 'local-api-not-upgradable');
        return;
      }
    }

    // ★ 与普通 HTTP 走同一个 guard —— 只包 HTTP 等于把控制通道敞开
    const verdict = guard(req);
    if (!verdict || !verdict.allow) {
      refuseUpgrade(socket, (verdict && verdict.status) || 401, verdict && verdict.reason);
      return;
    }

    const tport = resolveTargetPort();
    if (!tport) {
      refuseUpgrade(socket, 502, 'target port unavailable');
      return;
    }

    stats.upgrade += 1;

    const upstream = net.connect({ host: resolveTargetHost(), port: tport });
    let closed = false;
    let handshaken = false;
    let connectTimer = null;

    const teardown = (why) => {
      if (closed) return;
      closed = true;
      if (connectTimer) clearTimeout(connectTimer);
      try {
        upstream.destroy();
      } catch {
        /* ignore */
      }
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      if (why) log.info(`WS 收尾：${why}`);
    };

    // 上游连不上 / 不响应：给客户端一个明确状态，不静默挂着
    if (upstreamTimeoutMs > 0 && upstreamTimeoutMs < 60000) {
      connectTimer = setTimeout(() => {
        if (handshaken || closed) return;
        refuseUpgrade(socket, 502, `upstream connect timeout ${upstreamTimeoutMs}ms`);
        teardown('connect-timeout');
      }, upstreamTimeoutMs);
      if (typeof connectTimer.unref === 'function') connectTimer.unref();
    }

    upstream.on('connect', () => {
      if (connectTimer) clearTimeout(connectTimer);
      const headers = buildUpstreamHeaders(req, tport);
      headers.connection = 'Upgrade';
      headers.upgrade = req.headers && req.headers.upgrade ? req.headers.upgrade : 'websocket';

      const lines = [`${req.method || 'GET'} ${req.url || '/'} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers)) {
        if (v === undefined) continue;
        lines.push(`${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
      }
      try {
        upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
        if (head && head.length) upstream.write(head);
      } catch (err) {
        log.warn(`写上游握手失败：${err && err.message ? err.message : err}`);
        teardown('write-failed');
        return;
      }

      let buffer = Buffer.alloc(0);
      const onUpstreamData = (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (buffer.length > MAX_WS_HEAD_BYTES) {
          log.warn('上游握手响应头超过 64KB，放弃');
          teardown('head-too-large');
          return;
        }
        const idx = buffer.indexOf('\r\n\r\n');
        if (idx === -1) return;

        upstream.removeListener('data', onUpstreamData);
        handshaken = true;
        if (connectTimer) clearTimeout(connectTimer);

        const headText = buffer.subarray(0, idx).toString('latin1');
        const rest = buffer.subarray(idx + 4);
        const [firstLine, ...headerLines] = headText.split('\r\n');
        const statusMatch = /^HTTP\/1\.[01]\s+(\d{3})/.exec(firstLine || '');
        const status = statusMatch ? Number(statusMatch[1]) : 0;

        let outHead;
        if (status === 101) {
          // 只透传白名单头，防上游注入 set-cookie
          const kept = headerLines.filter((line) => {
            const name = String(line.split(':')[0] || '').trim().toLowerCase();
            return name && WS101_SET.has(name);
          });
          outHead = `${firstLine}\r\n${kept.join('\r\n')}\r\n\r\n`;
        } else {
          outHead = `${headText}\r\n\r\n`;
        }

        try {
          socket.write(outHead);
          if (rest.length) socket.write(rest);
        } catch (err) {
          log.warn(`回写客户端握手失败：${err && err.message ? err.message : err}`);
          teardown('write-client-failed');
          return;
        }

        // 双向 pipe（WS 分支绝不注入 SSE 保活帧 —— 两条独立通道）
        upstream.pipe(socket);
        socket.pipe(upstream);
        upstream.resume();
      };

      upstream.on('data', onUpstreamData);
    });

    // ★ issue #81：上游 RST 必须有 error 监听
    upstream.on('error', (err) => {
      stats.errors += 1;
      log.warn(`WS 上游错误：${err && err.message ? err.message : err}`);
      teardown('upstream-error');
    });
    upstream.on('close', () => teardown('upstream-close'));
    socket.on('error', (err) => {
      log.warn(`WS 客户端错误：${err && err.message ? err.message : err}`);
      teardown('client-error');
    });
    socket.on('close', () => teardown('client-close'));
  }

  let server = null;
  let starting = null;
  let lastError = null;

  /**
   * 绑端口重试上限：覆盖「旧实例正在释放端口」的窗口，又不会在真占用时死等。
   * 这里的 1.5s 只兜 HMR；长期占用由 index.js 的「稍后重试」接管（见 apply 的 retryTimer），
   * 所以失败必须能被再次 start()，不能把失败的 Promise 缓存下来。
   */
  const BIND_RETRY_MAX = Number.isInteger(options.bindRetryMax) ? options.bindRetryMax : 5;
  /** 首次重试间隔，之后按 2 倍指数退避。 */
  const BIND_RETRY_BASE_MS = options.bindRetryBaseMs ?? 100;

  function start() {
    if (server) {
      const addr = server.address();
      const actual = addr && typeof addr === 'object' ? addr.port : port;
      return Promise.resolve({ ok: true, port: actual });
    }
    if (starting) return starting;
    starting = new Promise((resolve) => {
      let attempt = 0;

      /**
       * 绑一次；EADDRINUSE 有界重试。
       *
       * 为什么要重试：HMR / 热重载会在**旧实例还没 dispose 完**时就 apply 新实例，
       * 此时 3082 仍被旧实例占着，但几毫秒后就会释放。一次失败就永久放弃的话，
       * 表现是「改一行插件代码，3082 就再也不通了」，而进程还活着 —— 极难排查。
       * 重试也有上限：真被别的程序占着时，该报错就报错，不无限重试。
       */
      const tryListen = () => {
        attempt += 1;
        const s = http.createServer(handleHttp);
        s.on('upgrade', handleUpgrade);
        s.on('clientError', (err, sock) => {
          try {
            sock.end('HTTP/1.1 400 Bad Request\r\n\r\n');
          } catch {
            /* ignore */
          }
        });
        s.on('error', (err) => {
          lastError = err;
          if (err && err.code === 'EADDRINUSE') {
            if (attempt < BIND_RETRY_MAX) {
              const delay = BIND_RETRY_BASE_MS * 2 ** (attempt - 1);
              log.warn(`${bindHost}:${port} 被占用，${delay}ms 后重试（${attempt}/${BIND_RETRY_MAX}）`);
              // 不 unref：unref 过的定时器在事件循环空闲时可能永不触发，Promise 会一直悬着
              setTimeout(tryListen, delay);
              return;
            }
            log.warn(
              `${bindHost}:${port} 已被占用（EADDRINUSE），重试 ${attempt} 次仍未成功；稍后自动重试，dsh 本体不受影响`,
            );
          } else {
            log.warn(`服务错误：${err && err.message ? err.message : err}`);
          }
          resolve({ ok: false, error: err });
        });
        // 长连接（SSE）不能被请求超时打断
        s.requestTimeout = 0;
        s.timeout = 0;
        s.keepAliveTimeout = 65000;

        s.listen(port, bindHost, () => {
          server = s;
          const addr = s.address();
          const actual = addr && typeof addr === 'object' ? addr.port : port;
          log.info(
            `监听 ${bindHost}:${actual} → 上游 ${resolveTargetHost()}:${resolveTargetPort() || '(未知)'}`,
          );
          resolve({ ok: true, port: actual });
        });
      };

      tryListen();
    });
    // 失败的 Promise 不缓存：index.js 的定时重试要能真正再试一次
    const attempt = starting;
    attempt.then((r) => {
      if ((!r || !r.ok) && starting === attempt) starting = null;
    });
    return attempt;
  }

  function stop() {
    const s = server;
    server = null;
    starting = null;
    if (!s) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        resolve();
      };
      // ★ 这个兜底 timer 绝不能 unref：unref 后事件循环一空闲它就不触发，
      //   stop() 的 Promise 永不 resolve（第一次跑测试就是这么卡死的）。
      timer = setTimeout(() => {
        try {
          if (typeof s.closeAllConnections === 'function') s.closeAllConnections();
        } catch {
          /* ignore */
        }
        finish();
      }, 1000);
      try {
        s.close(finish);
      } catch {
        finish();
      }
    });
  }

  return {
    start,
    stop,
    stats,
    guard,
    resolveTargetPort,
    get port() {
      const addr = server && server.address ? server.address() : null;
      return addr && typeof addr === 'object' ? addr.port : port;
    },
    get lastError() {
      return lastError;
    },
  };
}
