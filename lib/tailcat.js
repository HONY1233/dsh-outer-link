/**
 * Tailcat 助手进程（P2 的 P2P 通道）。
 *
 * 这是**进程驱动**，不是协议实现：助手是 Go 原生程序（`dsh-mobile-tailcat-<平台>` 包里的
 * `dsh-tailcat-host`），跟它之间只有一条私有 IPC —— stdin 收 JSON 命令，stdout 出 JSON 事件，
 * 一行一条。所以本文件只做四件事：找到二进制、拉起、解析事件、挂了重拉。
 *
 * 三条边界（都是踩过的）：
 * 1. **二进制不能靠普通模块解析找**。本插件被 dsh 从 profile 的 `node_modules` 软链进来，
 *    模块的真实路径在仓库里，`import`/`require.resolve` 会从仓库往上找，永远找不到
 *    profile 里的平台包。所以按 `~/.dsh/profiles/<profile>/node_modules/<平台包>/` 显式扫。
 * 2. **身份和白名单由我们存**。助手自己不留状态（每次拉起都以 stdin 第 0 条消息为准），
 *    它只发 `persist` 事件要回执；不回执/存失败，下次拉起就会换身份，手机那边直接失联。
 * 3. **stdout 是私有 IPC**。脏行、多字段、少字段一律丢，不猜、不回显——别把半条 JSON
 *    当真导致把错误地址发给手机。
 */

import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 助手 IPC 版本，与 tailcat-host/main.go 的 protoVersion 一起改。 */
export const IPC_VERSION = 1;

/** 隧道里那个固定端口（与 tailcat-host/node.go 的 virtualPort 一致）。 */
export const TUNNEL_PORT = 48941;

/** 配对窗口端口。 */
export const PAIRING_PORT = 48942;

/** 一行 IPC 上限。 */
const MAX_LINE = 64 * 1024;

/** 重启退避：起不来时别把机器打满。 */
const BACKOFF_MS = [1000, 2000, 5000, 10000, 30000];

/** 地址形状：`tc` + 可打印 ASCII（允许 `/` 结尾，见 lines.js 例外一）。 */
export const TC_ADDRESS_RE = /^tc[\x21-\x7e]{0,4095}$/;

const PRIVATE_KEY_RE = /^privkey:[0-9a-f]{64}$/;
const CLIENT_KEY_RE = /^nodekey:[0-9a-f]{64}$/;
const PROOF_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * 助手给的时间戳是**秒**（实测 `1796715474`，与 `date +%s` 同量级）；
 * 本项目对外一律用**毫秒**。已经像毫秒的原样返回，所以这个换算是幂等的，
 * 上游换过一次、下游再换一次也不会放大成 5 万年以后。
 */
function toMs(value) {
  return Number.isSafeInteger(value) && value > 0 && value < 1e11 ? value * 1000 : value;
}

/** 每种事件允许出现的字段，多一个少一个都当脏数据丢掉。 */
const EVENT_KEYS = {
  ready: ['address'],
  p2pReady: ['url', 'candidates', 'peerKey'],
  p2pStopped: ['peerKey'],
  p2pStatus: ['running', 'url', 'path', 'active', 'detail', 'candidates', 'peerKey'],
  p2pKeys: ['private', 'public', 'port'],
  pairing: ['address', 'port', 'key', 'proof', 'expiresAt'],
  paired: ['address', 'client'],
  pairingClosed: [],
  persist: ['id', 'state', 'allowedClients'],
  error: ['code'],
};

/** 平台 id（与平台包命名一致）。 */
export function platformId(platform = process.platform, arch = process.arch) {
  const osName = platform === 'win32' ? 'win32' : platform;
  const cpu = arch === 'x64' ? 'x64' : arch === 'arm64' ? 'arm64' : arch;
  const id = `${osName}-${cpu}`;
  return ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'win32-x64', 'win32-arm64'].includes(id)
    ? id
    : undefined;
}

/** 平台包里的助手文件名。 */
export function binaryName(id) {
  return String(id).startsWith('win32-') ? 'dsh-tailcat-host.exe' : 'dsh-tailcat-host';
}

/**
 * 找助手二进制。
 *
 * 顺序：显式配置 → 环境变量 → `~/.dsh/profiles/<profile>/node_modules/<平台包>/<bin>` → null。
 * 找不到就返回 null，让调用方把这条通道标成「不可用」——不抛错、不影响插件启动。
 *
 * @param {object} [opts]
 * @param {string} [opts.explicit]   配置里写死的路径
 * @param {string} [opts.id]         平台 id
 * @param {string} [opts.homeDir]    默认 os.homedir()
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @returns {string|null}
 */
export function resolveBinary(opts = {}) {
  const home = opts.homeDir || os.homedir();
  const id = opts.id || platformId();
  if (!id) return null;
  const name = binaryName(id);

  const ok = (p) => {
    try {
      return typeof p === 'string' && p && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };

  if (ok(opts.explicit)) return opts.explicit;

  const env = opts.env || process.env;
  if (ok(env.DSH_OUTER_LINK_TAILCAT_BINARY)) return env.DSH_OUTER_LINK_TAILCAT_BINARY;

  // profile 里的平台包。软链加载时模块解析到仓库，找不到 profile 这份，只能显式扫。
  const profilesDir = path.join(home, '.dsh', 'profiles');
  let root = '';
  try {
    const pkgName = `dsh-mobile-tailcat-${id}`;
    for (const profile of fs.readdirSync(profilesDir)) {
      const candidate = path.join(profilesDir, profile, 'node_modules', pkgName, name);
      root = candidate;
      if (ok(candidate)) return candidate;
    }
  } catch {
    /* 没有 profiles 目录：当没装 */
  }
  // 兜底：插件的宿主可能把平台包装在别处（hoisted 到 ~/.dsh/node_modules）
  const hoisted = path.join(home, '.dsh', 'node_modules', `dsh-mobile-tailcat-${id}`, name);
  if (ok(hoisted)) return hoisted;
  return null;
}

/**
 * 身份存储：`{ identity, allowedClients }`，600。坏文件按空处理（不让插件带崩）。
 * @param {string} file
 * @param {{warn?:Function}|null} [logger]
 */
export function createTailcatStore(file, logger = null) {
  const warn = (m) => logger && logger.warn && logger.warn(`[tailcat] ${m}`);
  let cache = { identity: null, allowedClients: [] };
  let loaded = false;

  function load() {
    if (loaded) return cache;
    loaded = true;
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const j = JSON.parse(raw);
      cache = {
        identity: typeof j.identity === 'string' && j.identity ? j.identity : null,
        allowedClients: Array.isArray(j.allowedClients) ? j.allowedClients.filter((x) => typeof x === 'string') : [],
      };
    } catch (err) {
      if (err && err.code !== 'ENOENT') warn(`身份文件不可用，按空处理：${err.message}`);
    }
    return cache;
  }

  function save(next) {
    const incoming = typeof next.identity === 'string' ? next.identity.trim() : '';
    // 身份形状：base64/hex 类可见 ASCII，长度有界。null/空只允许"沿用已有身份"，
    // 否则回执 ok:true 但文件里没有身份 → 助手下次重启换身份、手机全部失联。
    if (incoming && !/^[\x21-\x7e]{16,4096}$/.test(incoming)) {
      warn('身份形状不合法，拒绝落盘');
      return false;
    }
    if (!incoming && !cache.identity) {
      warn('身份为空且无可沿用的旧身份，拒绝落盘');
      return false;
    }
    cache = {
      identity: incoming || cache.identity,
      allowedClients: Array.isArray(next.allowedClients) ? [...next.allowedClients] : cache.allowedClients,
    };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, file);
      return true;
    } catch (err) {
      warn(`身份落盘失败：${err && err.message ? err.message : err}`);
      return false;
    }
  }

  return { get: load, save };
}

/**
 * 配对窗口开关（文件触发，无 HTTP 表面）。
 *
 * 为什么不是一条 HTTP 接口：配对窗口是**授权一台新设备进 P2P 网络**的动作，
 * 只能由坐在电脑前的人发起。走文件开关和 `reset-auth` 同一套哲学 ——
 * 远端拿不到触发面，也就不存在"token 泄漏 → 顺手拉一台陌生节点进来"。
 *
 * 用法：
 *   touch ~/.dsh/dsh-outer-link/tailcat-pair
 *   cat  ~/.dsh/dsh-outer-link/tailcat-pairing.json   # 配对载荷（QR / 手输）
 *
 * 时序（实测）：`pair()` 之后助手先回 `pairing{address,port,key,proof,expiresAt}`，
 * 手机拨 port 换完公钥才有 `paired{address}`；**那之后 address 才是可连的 tc 地址**。
 * 所以配对前的地址永远是空串，清单里也就不该有 P2P 那条。
 *
 * @param {object} opts
 * @param {string} opts.stateDir
 * @param {object} opts.host            createTailcatHost 的返回
 * @param {string} [opts.switchFile='tailcat-pair']
 * @param {string} [opts.outputFile='tailcat-pairing.json']
 * @param {number} [opts.ttlSec=300]
 * @param {number} [opts.intervalMs=1000]
 * @param {{info?:Function,warn?:Function}|null} [opts.logger]
 */
export function createPairSwitch(opts = {}) {
  const {
    stateDir,
    host,
    switchFile = 'tailcat-pair',
    outputFile = 'tailcat-pairing.json',
    ttlSec = 300,
    intervalMs = 1000,
  } = opts;

  const log = {
    info: (m) => opts.logger && opts.logger.info && opts.logger.info(`[tailcat-pair] ${m}`),
    warn: (m) => opts.logger && opts.logger.warn && opts.logger.warn(`[tailcat-pair] ${m}`),
  };

  const switchPath = path.join(stateDir, switchFile);
  const outputPath = path.join(stateDir, outputFile);
  let timer = null;
  let last = null;
  let errors = 0;
  /** 开窗请求在飞：回执最多等 5s，期间别每秒再发一条 pair。 */
  let opening = false;

  function writeOutput(payload) {
    try {
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const body = { ...payload, ttlSec, openedAt: Date.now() };
      const tmp = `${outputPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(body, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, outputPath);
      try {
        fs.chmodSync(outputPath, 0o600);
      } catch {
        /* ignore */
      }
      return true;
    } catch (err) {
      log.warn(`配对载荷落盘失败：${err && err.message ? err.message : err}`);
      return false;
    }
  }

  /** 同一条告警只喊一次，避免每秒刷屏。 */
  let lastNote = '';
  function note(key, message) {
    if (lastNote === key) return;
    lastNote = key;
    log.warn(message);
  }

  /**
   * 看开关文件在不在；在就开窗口。
   *
   * ★ 开关代表**用户的一次请求**，不是一次性事件：助手没起来/还没就绪时
   *   **绝不能消费它**，否则用户点了等于没点（实测就是这么丢过一次）。
   *   留着文件，下一秒再试；真开成了才删。
   */
  function check() {
    let exists = false;
    try {
      exists = fs.existsSync(switchPath);
    } catch {
      return false;
    }
    if (!exists) {
      lastNote = '';
      return false;
    }

    if (!host || typeof host.pair !== 'function') {
      note('no-host', '助手不可用，配对开关保留（配置里关掉 P2P 时请手动删除）');
      return false;
    }

    const snap = typeof host.status === 'function' ? host.status() : null;
    if (!snap || snap.ready !== true) {
      note(
        'not-ready',
        `助手未就绪（running=${snap ? snap.running : '?'}），配对开关保留，就绪后再开窗口`,
      );
      return false;
    }

    // 就绪了才消费：即使 pair() 抛错也不会变成"每秒重试一次"的风暴
    try {
      fs.unlinkSync(switchPath);
    } catch {
      /* ignore */
    }
    lastNote = '';

    if (opening) return false;
    opening = true;
    // 有 pairAndWait 就等 `pairing` 回执；没有则退回"只看 stdin 可写"的旧行为
    const pending = typeof host.pairAndWait === 'function'
      ? host.pairAndWait(ttlSec, 5000)
      : Promise.resolve({ ok: host.pair(ttlSec) });
    void Promise.resolve(pending)
      .then((r) => {
        if (r && r.ok) {
          log.info(`配对窗口已开，${ttlSec}s 有效（等手机拨 ${PAIRING_PORT}）`);
          return;
        }
        errors += 1;
        log.warn(`配对窗口未开：${(r && r.reason) || 'unknown'}，开关已放回，稍后重试`);
        restoreSwitch();
      })
      .catch((err) => {
        errors += 1;
        log.warn(`开窗异常：${err && err.message ? err.message : err}`);
        restoreSwitch();
      })
      .finally(() => {
        opening = false;
      });
    return true;
  }

  /** 写失败就把请求放回去，别让用户白点一次。 */
  function restoreSwitch() {
    try {
      fs.writeFileSync(switchPath, '', { mode: 0o600 });
    } catch {
      /* ignore */
    }
  }

  /** 把助手事件喂进来：收到 pairing 就落盘，收到 paired 就记下可用地址。 */
  function handleEvent(event) {
    if (!event || typeof event !== 'object') return;
    if (event.event === 'pairing') {
      // 这是一份**要发给手机的凭据**，落盘前自己再验一遍形状。
      // 不指望上游一定验过：少一处校验，就可能把半条载荷变成一张废二维码。
      if (typeof event.address !== 'string' || !event.address) return;
      if (!Number.isSafeInteger(event.port)) return;
      if (typeof event.key !== 'string' || typeof event.proof !== 'string') return;
      if (!Number.isSafeInteger(event.expiresAt) || event.expiresAt <= 0) return;

      // 幂等换算：不管上游换没换过，落盘的那份一定是毫秒
      const expiresAt = toMs(event.expiresAt);
      last = {
        address: event.address,
        port: event.port,
        key: event.key,
        proof: event.proof,
        expiresAt,
        written: false,
      };
      last.written = writeOutput({
        address: event.address,
        port: event.port,
        key: event.key,
        proof: event.proof,
        expiresAt,
      });
      log.info(`配对载荷已写出（${last.written ? outputPath : '落盘失败'}）`);
    } else if (event.event === 'paired') {
      log.info('手机配对完成，P2P 地址可用');
      if (last) last = { ...last, pairedAt: Date.now() };
    }
  }

  function start() {
    if (timer) return false;
    timer = setInterval(check, intervalMs);
    // 长驻：不 unref，否则空闲时开关文件永远没人看
    return true;
  }

  function stop() {
    if (!timer) return false;
    clearInterval(timer);
    timer = null;
    return true;
  }

  return {
    check,
    handleEvent,
    start,
    stop,
    switchPath,
    outputPath,
    lastPairing: () => (last ? { ...last } : null),
    /**
     * 免密摘要：给 `/v1/status` 用。
     * **绝不含 key / proof / address** —— 那三个是配对凭据，能开窗就能冒充手机。
     */
    summary() {
      if (!last) return null;
      const expired = Number.isFinite(last.expiresAt) ? last.expiresAt <= Date.now() : true;
      return {
        open: !expired,
        written: Boolean(last.written),
        expiresAt: last.expiresAt,
        paired: Boolean(last.pairedAt),
        output: outputPath,
      };
    },
    errorCount: () => errors,
  };
}

/**
 * 拉起并托管一个助手进程。
 *
 * @param {object} opts
 * @param {number} opts.localPort        隧道唯一去处（本插件的 3082）
 * @param {string} [opts.name]           电脑名（手机配对时显示）
 * @param {object} [opts.store]          createTailcatStore 的返回
 * @param {(e:object)=>void} [opts.onEvent]
 * @param {(o:object)=>string|null} [opts.resolve]  覆盖二进制查找（测试用）
 * @param {Function} [opts.spawn]        覆盖 spawn（测试用）
 * @param {{info?:Function,warn?:Function}|null} [opts.logger]
 */
export function createTailcatHost(opts = {}) {
  const log = {
    info: (m) => opts.logger && opts.logger.info && opts.logger.info(`[tailcat] ${m}`),
    warn: (m) => opts.logger && opts.logger.warn && opts.logger.warn(`[tailcat] ${m}`),
  };
  const spawnImpl = opts.spawn || nodeSpawn;
  const binary = (opts.resolve || resolveBinary)(opts);
  const store = opts.store || null;

  let child;
  let buffer = '';
  let closed = false;
  let restarts = 0;
  let backoffIndex = 0;
  let restartTimer;
  let ready = false;
  let address = '';
  /** 等 `pairing` 回执的调用方（pairAndWait）；助手退出/报错时统一拒绝。 */
  const pairingWaiters = new Set();

  function settlePairing(result) {
    for (const waiter of pairingWaiters) {
      try {
        waiter.settle(result);
      } catch {
        /* ignore */
      }
    }
    pairingWaiters.clear();
  }

  const snapshot = () => ({
    available: Boolean(binary),
    running: Boolean(child),
    ready,
    // 未就绪时地址必须为空：error/exit 后上次的地址已经不可用，
    // 继续回显会让 /v1/status 与 /v1/lines 互相矛盾。
    address: ready ? address : '',
    restarts,
    tunnelPort: TUNNEL_PORT,
  });

  function write(value) {
    if (!child || !child.stdin || !child.stdin.writable) return false;
    try {
      child.stdin.write(`${JSON.stringify(value)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  function handleLine(line) {
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      return; // 脏行直接丢，从不回显
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const kind = value.event;
    // 必须用 hasOwn：普通对象会命中 Object.prototype 的成员（constructor/toString…），
    // 一条 `{"event":"constructor"}` 就能让 fields.some 抛 TypeError 带崩 dsh 主进程。
    if (typeof kind !== 'string' || !Object.hasOwn(EVENT_KEYS, kind)) return;

    const fields = EVENT_KEYS[kind];
    if (fields.some((f) => !(f in value))) return;
    const extra = Object.keys(value).filter((k) => k !== 'event' && !fields.includes(k));
    if (extra.length > 0) return;

    if ((kind === 'p2pReady' || kind === 'p2pStatus' || kind === 'p2pStopped')
      && (typeof value.peerKey !== 'string' || !value.peerKey.trim())) return;

    if (kind === 'ready') {
      if (typeof value.address !== 'string') return;
      if (value.address !== '' && !TC_ADDRESS_RE.test(value.address)) return;
      ready = true;
      address = value.address;
      if (address) log.info(`就绪，地址 ${address.slice(0, 12)}…（${address.length} 字符）`);
    } else if (kind === 'pairing') {
      if (!TC_ADDRESS_RE.test(String(value.address)) || value.port !== PAIRING_PORT) return;
      if (!PRIVATE_KEY_RE.test(String(value.key)) || !PROOF_RE.test(String(value.proof))) return;
      if (!Number.isSafeInteger(value.expiresAt) || value.expiresAt <= 0) return;
      // ★ 助手给的是秒，在这里统一换成毫秒；下游（摘要 / 载荷 / APK）只认毫秒。
      //   换错单位的表现就是「窗口明明刚开，却显示已过期」。
      value.expiresAt = toMs(value.expiresAt);
      // 只有真收到回执才算"开窗成功"：write 成功只代表 stdin 可写
      settlePairing({ ok: true, event: { ...value } });
    } else if (kind === 'paired') {
      if (!CLIENT_KEY_RE.test(String(value.client)) || !TC_ADDRESS_RE.test(String(value.address))) return;
      address = value.address;
    } else if (kind === 'persist') {
      if (typeof value.id !== 'string' || value.id.length > 32) return;
      if (!Array.isArray(value.allowedClients)) return;
      // ★ 必须回执：存成功才让助手把这套身份用于下次拉起
      const ok = store
        ? store.save({ identity: value.state, allowedClients: value.allowedClients })
        : false;
      write({ command: 'ack', id: value.id, ok: Boolean(ok) });
      if (!ok) log.warn('身份未落盘，助手下次会换身份（手机将失联）');
    } else if (kind === 'error') {
      ready = false;
      settlePairing({ ok: false, reason: 'assistant-error' });
      if (typeof value.code === 'string') {
        const code = value.code.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200);
        log.warn(`助手报错：${code || 'error'}`);
      }
    }

    try {
      opts.onEvent?.({ ...value });
    } catch {
      /* 回调炸了不能带崩进程管理 */
    }
  }

  function scheduleRestart() {
    if (closed || restartTimer) return;
    const delay = BACKOFF_MS[Math.min(backoffIndex, BACKOFF_MS.length - 1)];
    backoffIndex += 1;
    restarts += 1;
    restartTimer = setTimeout(() => {
      restartTimer = undefined;
      launch();
    }, delay);
    // 长驻插件：不 unref，否则事件循环空闲时永远不重拉
  }

  function launch() {
    // child 还在就不许再拉：退避窗口里外部再调 start() 会拉出第二个助手（同 key 抢端口）
    if (closed || child || !binary) return;
    let proc;
    try {
      proc = spawnImpl(binary, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    } catch (err) {
      log.warn(`拉起失败：${err && err.message ? err.message : err}`);
      scheduleRestart();
      return;
    }
    child = proc;
    buffer = '';
    ready = false;

    /**
     * spawn 失败（EACCES/ENOEXEC/ENOENT）只发 error、不发 exit：这里必须自己收尾，
     * 否则 child 永不清空 → status 永远 running:true、永不重试，且日志一片空白。
     */
    proc.on('error', (err) => {
      if (child !== proc) return;
      child = undefined;
      ready = false;
      address = '';
      settlePairing({ ok: false, reason: 'spawn-error' });
      log.warn(
        `助手无法执行：${(err && err.code) || (err && err.message) || err}（检查执行位与架构）`,
      );
      if (!closed) scheduleRestart();
    });
    proc.stdin?.on('error', () => {});
    proc.stdout?.setEncoding('utf8');
    proc.stdout?.on('data', (chunk) => {
      if (child !== proc) return;
      buffer += chunk;
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        handleLine(line);
      }
      if (buffer.length > MAX_LINE) proc.kill();
    });
    const launchedAt = Date.now();
    proc.on('exit', () => {
      if (child !== proc) return;
      child = undefined;
      ready = false;
      address = '';
      settlePairing({ ok: false, reason: 'exited' });
      if (!closed) {
        // 只有「活过 30s」才算真正稳定，才把退避清零；
        // 打印地址后立刻退出时继续指数退避，避免 1s 一次无限重拉。
        if (Date.now() - launchedAt > 30_000) backoffIndex = 0;
        log.warn('助手退出，按退避重拉');
        scheduleRestart();
      }
    });

    const saved = store ? store.get() : { identity: null, allowedClients: [] };
    write({
      version: IPC_VERSION,
      localPort: Number(opts.localPort) || 0,
      name: String(opts.name || os.hostname()).slice(0, 64),
      state: saved.identity,
      allowedClients: saved.allowedClients,
    });
  }

  return {
    status: snapshot,
    /** 当前 `tc…` 地址；没就绪就是空串。 */
    address: () => (ready ? address : ''),
    start() {
      if (closed || child || !binary) return;
      launch();
    },
    /** 开配对窗口（助手自己管过期）。 */
    pair(ttlSeconds) {
      return write({ command: 'pair', ttl: ttlSeconds });
    },
    /**
     * 开配对窗口并等 `pairing` 回执（最多 timeoutMs）。
     *
     * `pair()` 的 true 只代表 stdin 可写；助手拒绝、挂起或被 kill 时它同样是 true，
     * 手机拿到开关文件却拨不通，表现为"配对码一直无效"。这里必须等真回执。
     * @param {number} ttlSeconds
     * @param {number} [timeoutMs=5000]
     * @returns {Promise<{ok:boolean, event?:object, reason?:string}>}
     */
    pairAndWait(ttlSeconds, timeoutMs = 5000) {
      if (!child) return Promise.resolve({ ok: false, reason: 'not-running' });
      return new Promise((resolve) => {
        let timer = null;
        const waiter = {
          settle(result) {
            if (timer) clearTimeout(timer);
            resolve(result);
          },
        };
        timer = setTimeout(() => {
          pairingWaiters.delete(waiter);
          resolve({ ok: false, reason: 'no-ack' });
        }, Math.max(1, Number(timeoutMs) || 5000));
        pairingWaiters.add(waiter);
        if (!write({ command: 'pair', ttl: ttlSeconds })) {
          pairingWaiters.delete(waiter);
          clearTimeout(timer);
          resolve({ ok: false, reason: 'write-failed' });
        }
      });
    },
    cancelPairing() {
      return write({ command: 'cancelPairing' });
    },
    setAllowed(allowedClients) {
      const list = Array.isArray(allowedClients) ? allowedClients.filter((x) => typeof x === 'string') : [];
      if (store) store.save({ allowedClients: list });
      return write({ command: 'setAllowed', allowedClients: list });
    },
    /** 测试缝：原样写一条命令。 */
    writeCommand(value) {
      return write(value);
    },
    async close() {
      if (closed) return;
      closed = true;
      if (restartTimer) clearTimeout(restartTimer);
      restartTimer = undefined;
      const proc = child;
      child = undefined;
      if (!proc || proc.exitCode !== null) return;
      // 先礼后兵：stdin EOF 是助手的停止信号 → 2s 后 SIGTERM → 再 1s 后 SIGKILL。
      // 只发一次 SIGTERM 就 resolve 的话，无视信号的进程会在 dispose/HMR 后继续占着隧道。
      await new Promise((done) => {
        let settled = false;
        let softTimer = null;
        let hardTimer = null;
        const finish = (why) => {
          if (settled) return;
          settled = true;
          clearTimeout(softTimer);
          clearTimeout(hardTimer);
          if (why) log.warn(why);
          done();
        };
        proc.once('exit', () => finish());
        softTimer = setTimeout(() => {
          try {
            proc.kill();
          } catch {
            /* 进程已退出 */
          }
          hardTimer = setTimeout(() => {
            try {
              proc.kill('SIGKILL');
            } catch {
              /* 已退出 */
            }
            setTimeout(() => finish('助手未响应 SIGKILL，可能已被 init 收养'), 1000);
          }, 1000);
        }, 2000);
        try {
          proc.stdin?.end();
        } catch {
          finish();
        }
      });
    },
  };
}
