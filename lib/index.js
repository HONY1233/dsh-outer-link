/**
 * dsh-outer-link —— DSH 外连插件入口。
 *
 * 设计约束（都是踩过的坑，2026-12-08 已按官方文档复核更新）：
 * 1. **顶层 import 约束已放宽**：最小 bundle 实测（0.2.3-alpha.3）证实
 *    「插件 import 失败」现在只是**跳过该行 + 警告**（"N entry did not activate"），
 *    不再挂整棵插件树；宿主包（peer 声明）在 link:/git:/tgz 安装下也都能解析。
 *    因此本文件顶层可以 import `@deepseek-ai/schemastery`（经 defaults.js）。
 *    但保持纪律：除宿主 peer 外仍零第三方依赖，第三方包照样不进顶层。
 * 2. **逐块兜底**：任何一块挂载失败只记日志，不影响其它块，也不影响 dsh 启动。
 * 3. **不阻塞启动**：代理的 listen 是异步的，apply 不 await 它。
 * 4. **幂等**：重复 apply 不重复监听。
 * 5. **清理走 ctx.effect**（官方机制）——不要用 ctx.on('dispose')，
 *    当前 cordis 没有 dispose 事件，那种写法等于从不清理。
 */

import fs from 'node:fs';
import path from 'node:path';

import { DEFAULTS, Config as ConfigSchema } from './defaults.js';
import { createProxy } from './proxy.js';
import { createAuthManager, createGuard } from './auth.js';
import { createPairing } from './pair.js';
import { createTicketAuthority } from './ticket.js';
import { providerLinesOf } from './lines.js';
import { createStatus } from './status.js';
import { createApi, createRateLimiter } from './api.js';
import { probeUpstream } from './probe.js';
import { createTailcatHost, createTailcatStore, createPairSwitch } from './tailcat.js';
import { resolveStateDir } from './state.js';
import { createTailcatServe } from './tailcat-serve.js';

export const name = 'dsh-outer-link';

/** cordis 加载期校验配置用的 schema（官方约定：与 name/apply 并列导出）。 */
export const Config = ConfigSchema;

/** 进程级单例：同一进程里被 apply 多次也只监听一次。 */
let singleton = null;

/** 测试用：重置单例（生产路径不调用）。 */
export function _resetForTest() {
  singleton = null;
}

export function apply(ctx, config) {
  const cfg = { ...DEFAULTS, ...(config || {}) };

  const logger = {
    info: (m) => {
      try {
        ctx.logger?.info?.(`[dsh-outer-link] ${m}`);
      } catch {
        /* ignore */
      }
    },
    warn: (m) => {
      try {
        ctx.logger?.warn?.(`[dsh-outer-link] ${m}`);
      } catch {
        /* ignore */
      }
    },
  };

  const mount = (label, fn) => {
    try {
      return fn();
    } catch (err) {
      logger.warn(`${label} 挂载失败：${err && err.message ? err.message : err}`);
      return null;
    }
  };

  /**
   * 上游 = dsh 本体。显式配置优先；targetHost 留空 / targetPort=0 时跟随宿主
   * `ctx.webServer`（每次现读，宿主换端口不用重启插件）。
   * 之前写死 3080：本机实际起在别的端口时，代理永远 502。
   */
  /**
   * 最近一次读到的宿主 webServer。
   *
   * 为什么要缓存：cordis 的服务是**按 fiber 作用域**取用的，在请求回调这类
   * 不在插件 fiber 里的上下文访问 `ctx.webServer` 会抛
   * （现网桌面端就是这样：/v1/status 500、所有代理 502，而插件启动正常）。
   * 启动时先取一次，之后能读就刷新，读不到就用上次的对象 —— 宿主换端口时
   * 同一对象的 port 会变，缓存不会过期。
   */
  let hostWebServer = null;
  try {
    hostWebServer = (ctx && ctx.webServer) || null;
  } catch {
    /* 挂载期宿主还没就绪 */
  }
  // 挂载顺序不保证 webServer 先就绪：cordis 的 inject 会在服务可用（及变更）时
  // 在插件 fiber 里回调一次 —— 那时读 ctx.webServer 才是合法的。
  try {
    ctx.inject?.(['webServer'], (c) => {
      try {
        hostWebServer = c.webServer || hostWebServer;
      } catch {
        /* 仍不可读就等下一次 */
      }
    });
  } catch {
    /* 老宿主没有 inject：只靠挂载期与请求期现读 */
  }

  const readWebServer = () => {
    try {
      const live = ctx && ctx.webServer;
      if (live) hostWebServer = live;
    } catch {
      /* 非 fiber 上下文：退回上次读到的对象 */
    }
    const ws = hostWebServer;
    if (!ws) return null;
    try {
      const host = typeof ws.host === 'string' ? ws.host.trim() : '';
      const port = Number(ws.port);
      if (Number.isInteger(port) && port > 0) return { host: host || '127.0.0.1', port };
    } catch {
      /* 宿主 getter 抛错时按未就绪处理 */
    }
    return null;
  };

  const resolveUpstream = () => {
    try {
      const ws = readWebServer();
      const explicitPort = Number(cfg.targetPort);
      const port = Number.isInteger(explicitPort) && explicitPort > 0 ? explicitPort : ws ? ws.port : 0;
      const host = (cfg.targetHost || (ws ? ws.host : '') || '127.0.0.1').trim();
      return { host, port };
    } catch {
      // 兜底：任何宿主侧异常都不该把状态/代理整条打挂
      return { host: (cfg.targetHost || '127.0.0.1').trim(), port: Number(cfg.targetPort) || 0 };
    }
  };

  if (singleton) {
    logger.info('已挂载，跳过重复 apply');
    return;
  }

  // ── 状态目录与凭据 ─────────────────────────────────────────────
  const stateDir = resolveStateDir({ name: cfg.stateDirName || 'dsh-outer-link' });
  const resetAuthPath = path.join(stateDir, 'reset-auth');
  const tokensPath = path.join(stateDir, 'tokens.json');

  // 状态目录必须一开始就存在：`reset-auth` 和 `tailcat-pair` 都是"touch 一个文件"的开关，
  // 目录不存在时连 touch 都落不下去，操作者会以为插件没装好。
  try {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  } catch (err) {
    logger.warn(`状态目录创建失败（开关与凭据可能不可用）：${err && err.message ? err.message : err}`);
  }

  const auth = mount('auth', () =>
    createAuthManager({
      resetAuthPath,
      persistPath: tokensPath,
      tokenTtlSec: Number(cfg.tokenTtlSec) || 0,
      logger,
    }),
  );

  // ── 配对票据权威（跨进程）────────────────────────────────────────
  // 必须和 CLI 读同一个 stateDir：密钥、已用占位都在那里。
  const tickets = mount('tickets', () =>
    createTicketAuthority({
      stateDir,
      ttlSec: Number(cfg.pairTtlSec) || DEFAULTS.pairTtlSec,
      logger,
    }),
  );

  const pairing = mount('pairing', () =>
    createPairing({
      ttlSec: Number(cfg.pairTtlSec) || DEFAULTS.pairTtlSec,
      issueToken: (meta) => auth.issue(meta),
      // 票据权威：CLI（scripts/pair.mjs）签的票据只有它能验。缺了这块，
      // 「PC 侧开票」就退化成进程内 Map —— CLI 进程开的票永远换不出 token。
      ticketAuthority: tickets,
      logger,
    }),
  );

  // ── Tailcat（P2 的 P2P 通道）────────────────────────────────────
  // 两种驱动，见 defaults.js 的 tailcatMode：
  //   serve —— 上游 `tailcat serve 3082`，地址立刻可用（默认）
  //   host  —— dsh-mobile-plugin 的助手 + 配对窗口，地址要等手机配对后才有
  // port 只能是 3082：隧道里只有一个去处，这样门禁才不会被绕开。
  let pairSwitch = null;
  const tailcatMode = cfg.tailcatMode === 'host' ? 'host' : 'serve';
  const tailcat = mount('tailcat', () => {
    if (cfg.tailcatEnabled === false) return null;
    const exposedPort = Number(cfg.proxyPort) || DEFAULTS.proxyPort;
    // 安全断言：P2P 的对端只能落到代理端口（带门禁）。若配置把代理端口写成
    // dsh 本体端口，serve 会把**未门禁的 dsh** 直接暴露给对端，这里宁可关掉 P2P。
    if (exposedPort === resolveUpstream().port) {
      logger.warn(
        `P2P 已禁用：proxyPort(${exposedPort}) 等于上游 dsh 端口，serve 会绕过门禁`,
      );
      return null;
    }

    if (tailcatMode === 'serve') {
      const serve = createTailcatServe({
        port: exposedPort,
        explicit: cfg.tailcatCli || '',
        key: cfg.tailcatKey === '' ? '' : cfg.tailcatKey || DEFAULTS.tailcatKey,
        logger,
      });
      if (!serve.status().available) {
        logger.warn('未找到 tailcat 原生二进制，P2P 不可用（代理与门禁不受影响）');
      }
      return serve;
    }

    const store = createTailcatStore(path.join(stateDir, cfg.tailcatStateFile || 'tailcat.json'), logger);
    const host = createTailcatHost({
      localPort: exposedPort,
      name: cfg.tailcatName || undefined,
      store,
      explicit: cfg.tailcatBinary || '',
      logger,
      // 配对载荷要落盘，所以把事件转给开关；此时 pairSwitch 可能还没建，
      // 但事件一律在 start() 之后才来，用可选链兜住即可。
      onEvent: (e) => pairSwitch?.handleEvent(e),
    });
    pairSwitch = mount('tailcat-pair', () =>
      createPairSwitch({
        stateDir,
        host,
        switchFile: cfg.tailcatPairSwitch || DEFAULTS.tailcatPairSwitch,
        outputFile: cfg.tailcatPairFile || DEFAULTS.tailcatPairFile,
        ttlSec: Number(cfg.tailcatPairTtlSec) || DEFAULTS.tailcatPairTtlSec,
        logger,
      }),
    );
    if (!host.status().available) {
      logger.warn('未找到 Tailcat 助手二进制，P2P 通道不可用（代理与门禁不受影响）');
    }
    return host;
  });

  // ── 线路与状态 ─────────────────────────────────────────────────
  const getLines = () => {
    const src = { ...(cfg.lineSources || {}) };
    // 助手就绪前 address 是空串，此时清单里就没有 P2P 那条 —— 别把空地址当成一条线路
    const tcAddr = tailcat ? tailcat.address() : '';
    if (tcAddr) src.tailcatUrl = tcAddr;
    return providerLinesOf(src);
  };

  const status = mount('status', () =>
    createStatus({
      intervalMs: 10000,
      // 探活只关心上游端口；线路清单由 /v1/lines 现读，不再塞给探针（此前是死参数）
      probe: () => probeUpstream(resolveUpstream()),
      onReport: (snap) => {
        if (snap.offline) logger.warn(`状态：离线（${snap.reason || '未知'}）`);
      },
      // 长驻插件：轮询定时器不该 unref，否则进程"看起来空闲"时状态会停止刷新
      unref: false,
    }),
  );

  /** 代理层的最新事实：供 /v1/status 的 layers 使用（不依赖闭包里的 proxy 变量）。 */
  let boundPort = 0;
  let lastBindError = '';

  // ── 门禁 ───────────────────────────────────────────────────────
  const guard = mount('guard', () =>
    createGuard({
      enabled: cfg.authEnabled !== false,
      // auth 挂载失败时 verify 为 undefined → guard fail-closed（401），不会放行
      verify: auth ? auth.verify : undefined,
    }),
  );

  // ── 自有 API ───────────────────────────────────────────────────
  const api = mount('api', () => {
    if (cfg.apiEnabled === false) return null;
    if (!auth || !pairing) {
      logger.warn('凭据或配对未就绪，自有 API 关闭（只剩反向代理）');
      return null;
    }
    return createApi({
      auth,
      pairing,
      getLines,
      getStatus: () => ({
        ...(status ? status.get() : { checked: false, lines: null }),
        // 分层事实：一眼看出是代理没绑上、P2P 没就绪、还是没有凭据
        layers: {
          proxy: { ok: boundPort > 0, port: boundPort || cfg.proxyPort, lastError: lastBindError },
          tailcat: tailcat ? tailcat.status() : { available: false, running: false, ready: false, address: '' },
          auth: { enabled: cfg.authEnabled !== false, tokens: auth ? auth.size() : 0 },
          upstream: resolveUpstream(),
        },
        // P2P 通道现状单独一层：助手可用/就绪/重拉次数，APK 排查时不用去翻日志
        // 注意 pairing 只给免密摘要：key/proof/address 是配对凭据，不能出现在 HTTP 里
        tailcat: {
          ...(tailcat ? tailcat.status() : { available: false, running: false, ready: false, address: '' }),
          pairing: pairSwitch ? pairSwitch.summary() : null,
        },
      }),
      getInfo: () => ({ name, version: cfg.version || '0.1.0' }),
      logger,
      rateLimiter: createRateLimiter({
        windowMs: Number(cfg.pairRateLimitWindowMs) || DEFAULTS.pairRateLimitWindowMs,
        max: Number(cfg.pairRateLimitMax) || DEFAULTS.pairRateLimitMax,
      }),
    });
  });

  // ── 代理 ───────────────────────────────────────────────────────
  const proxy = mount('proxy', () =>
    createProxy({
      port: cfg.proxyPort,
      bindHost: cfg.bindHost,
      // 传函数：宿主 webServer 可能比插件晚就绪，端口也可能变（每次现读）
      targetHost: () => resolveUpstream().host,
      targetPort: () => resolveUpstream().port,
      upstreamTimeoutMs: cfg.upstreamTimeoutMs,
      guard: guard || undefined,
      localHandler: api || undefined,
      logger,
      sseKeepaliveMs: cfg.sseKeepaliveMs,
      sseKeepalive: cfg.sseKeepalive,
    }),
  );

  if (!proxy) {
    logger.warn('代理未创建，插件空转（dsh 本体不受影响）');
    return;
  }

  singleton = { proxy, auth, tickets, pairing, tailcat, status, api, guard, cfg, stateDir };

  /**
   * 绑定失败（3082 被旧实例或别的程序占着）后不能一走了之：每 5s 再试，
   * 直到成功或插件被 dispose。之前只在 start() 里重试 3×120ms 就永久放弃，
   * 于是「启动那一刻端口被占」= 本次会话 3082 永久不通，只能重启 dsh。
   */
  const RETRY_BIND_MS = 5000;
  let retryTimer = null;
  let bound = false;

  const onBound = (r) => {
    if (bound) return;
    bound = true;
    boundPort = r.port;
    lastBindError = '';
    const up = resolveUpstream();
    logger.info(`就绪：${cfg.bindHost}:${r.port} → ${up.host}:${up.port || '(宿主未就绪，稍后自动跟随)'}`);
    logger.info(`门禁：${cfg.authEnabled !== false ? '已开启（bearer token）' : '已关闭（排查模式）'}`);
    if (auth) logger.info(`凭据：${auth.size()} 个；状态目录 ${stateDir}`);
    if (status) status.start();
    // 代理先起，P2P 后起：隧道一开就有人在 3082 接，不会「连上即拒」
    if (tailcat) {
      tailcat.start();
      pairSwitch?.start();
      const st = tailcat.status();
      if (!st.available) logger.info('P2P：不可用（缺二进制）');
      else if (st.mode === 'serve') logger.info(`P2P：tailcat serve ${st.port}（地址稍后写入线路）`);
      else logger.info(`P2P：助手已拉起（隧道落点 ${st.port || cfg.proxyPort}）`);
    }
  };

  const startProxy = () => {
    retryTimer = null;
    // 异步启动：EADDRINUSE 之类只记日志，不抛
    Promise.resolve()
      .then(() => proxy.start())
      .then((r) => {
        if (r && r.ok) {
          onBound(r);
          return;
        }
        if (singleton === null || singleton.proxy !== proxy) return;
        const err = r && r.error;
        lastBindError = err && (err.code || err.message) ? String(err.code || err.message) : 'bind-failed';
        // 绑定失败 = 入口暂时不存在，先按离线报，别让状态页显示"正常"
        status?.markOff(`bind-failed:${lastBindError}`);
        logger.warn(`${cfg.bindHost}:${cfg.proxyPort} 绑定失败，${RETRY_BIND_MS}ms 后自动重试`);
        retryTimer = setTimeout(startProxy, RETRY_BIND_MS);
        // 别让定时器单独撑住事件循环（测试里 start 失败不应留下活句柄）
        retryTimer.unref?.();
      })
      .catch((err) => logger.warn(`启动异常：${err && err.message ? err.message : err}`));
  };

  startProxy();

  /**
   * 释放全部资源。返回 Promise，让框架的 dispose 能**等**到端口真正关掉——
   * 否则 HMR 里新旧实例会在同一瞬间都认为 3082 是自己的。
   */
  const dispose = () => {
    if (singleton === null || singleton.proxy !== proxy) return;
    singleton = null;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    try {
      status?.stop();
      pairSwitch?.stop();
    } catch {
      /* ignore */
    }
    return Promise.all([
      Promise.resolve()
        .then(() => tailcat?.close())
        .catch(() => {}),
      Promise.resolve()
        .then(() => proxy.stop())
        .catch(() => {}),
    ]).then(() => {
      logger.info('已停止');
    });
  };

  // ★ 资源清理必须注册成 **cordis effect**：卸载 / 配置热替换时框架才会调用它。
  //   之前写的是 `ctx.on('dispose', dispose)` —— 当前 Cordis 只 emit `internal/*` 事件，
  //   根本没有 'dispose' 这个事件，于是清理函数从未执行过。这正是 HMR 之后
  //   「进程活着但 3082 再也不通 / 新旧实例抢端口」的真根因（当时只加了 EADDRINUSE
  //   重试兜底，没治本）。官方文档：`Register every resource inside apply with
  //   ctx.effect or ctx.on and return its cleanup`。
  //   ctx.effect 缺失时退回老宿主写法，兼容但不依赖。
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => dispose);
  } else {
    try {
      ctx.on?.('dispose', dispose);
    } catch {
      /* ignore */
    }
  }
}

/** 测试用：拿到当前单例（生产路径不依赖）。 */
export function _current() {
  return singleton;
}

/** 兼容旧名。 */
export function _currentProxy() {
  return singleton ? singleton.proxy : null;
}
