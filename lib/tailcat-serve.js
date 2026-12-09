/**
 * Tailcat **原生命令行**驱动（serve 模式）。
 *
 * 为什么要有这条，和 `tailcat.js` 的助手模式并存：
 *
 * - 助手模式（`dsh-tailcat-host`，dsh-mobile-plugin 的封装）走的是**配对窗口**：
 *   `pair` → 助手发一个 500 字符的连接串 → 手机连上来之后才给 `tc…` 地址。
 *   好处是每台设备显式配对；代价是**地址是配出来的，PC 侧永远先没有**，
 *   所以 `/v1/lines` 在手机配对前是空的，我们也没法把地址写进二维码。
 *
 * - 原生 serve 模式（本文件）走的是上游 `tailcat serve <port>`：
 *   起服即打印一个**自带 DERP 与密钥的连接串**，手机用
 *   `tailcat forward <串> <port>` 就能把本地端口接过来。地址立刻可用。
 *
 * 实测（v0.8.0，本机）：两者连接串形状完全一致（`tcp…`，500 字符），
 * 也就是说助手模式那个「配对载荷」本质上就是 tailcat serve 地址。
 * 于是 P2P 不需要自研协议：**用上游二进制，两头都能 exec**。
 *
 * 一条硬约束：**只 serve 3082**（本插件的门禁入口）。绝不 serve 3080/其它端口，
 * 否则隧道会绕过 bearer token 门禁——那是整个外连方案唯一的身份边界。
 */

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TC_ADDRESS_RE } from './tailcat.js';

/** 起不来时的重试退避（毫秒）。 */
const BACKOFF_MS = [1000, 2000, 5000, 10000, 30000];

/** 单行上限：连接串约 500 字符，留足余量。 */
const MAX_LINE = 16 * 1024;

/**
 * 保存身份（saved key）的文件路径。
 *
 * 有了它，`tailcat serve --key=<名>` 每次打印的**地址完全一样**（实测两次逐字节相同），
 * 手机端配一次就长期有效；没有它，插件每次重启都换地址，手机就得重新粘一遍——
 * 这是「能不能当日常工具用」的分水岭，不是可选项。
 */
export function savedKeyPath(name, opts = {}) {
  const home = opts.homeDir || os.homedir();
  const env = opts.env || process.env;
  const base = env.XDG_CONFIG_HOME && String(env.XDG_CONFIG_HOME).trim()
    ? String(env.XDG_CONFIG_HOME)
    : path.join(home, '.config');
  return path.join(base, 'tailcat', 'keys', `${name}.private.json`);
}

/** 保存身份文件在不在（默认实现，可被测试替换）。 */
function keyFileExists(name) {
  try {
    return fs.statSync(savedKeyPath(name)).isFile();
  } catch {
    return false;
  }
}

/** 调 `tailcat genkey --key=<名>`（同步，只在首次拉起时跑一次）。 */
function runGenkey(binary, name) {
  execFileSync(binary, ['genkey', `--key=${name}`], { stdio: 'ignore', timeout: 20000 });
  return true;
}

/**
 * 找 tailcat 原生二进制。
 *
 * 顺序：显式配置 → 环境变量 → `~/.local/opt/tailcat/tailcat` → `~/.cache/dsh-flab/tailcat/tailcat`
 * → PATH 里的 `tailcat`。
 * 找不到返回 null：P2P 标成不可用，代理与门禁照常工作（不能因为可选通道拖垮主链路）。
 *
 * @param {object} [opts]
 * @param {string} [opts.explicit]
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {string} [opts.homeDir]
 * @returns {string|null}
 */
export function resolveTailcatCli(opts = {}) {
  const home = opts.homeDir || os.homedir();
  const env = opts.env || process.env;

  const isFile = (p) => {
    try {
      return typeof p === 'string' && p.length > 0 && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };

  if (isFile(opts.explicit)) return opts.explicit;
  if (isFile(env.DSH_FLAB_TAILCAT_CLI)) return env.DSH_FLAB_TAILCAT_CLI;

  // 正式安装位置优先，其次才是我们下载时用的缓存目录
  const installed = path.join(home, '.local', 'opt', 'tailcat', 'tailcat');
  if (isFile(installed)) return installed;

  const cached = path.join(home, '.cache', 'dsh-flab', 'tailcat', 'tailcat');
  if (isFile(cached)) return cached;

  // PATH 兜底：不猜绝对路径，交给系统解析
  const dirs = String(env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, 'tailcat');
    if (isFile(candidate)) return candidate;
  }
  return null;
}

/**
 * 起一个 `tailcat serve <port>` 并托管它。
 *
 * @param {object} opts
 * @param {number} opts.port                要暴露的本地端口（只会是 3082）
 * @param {string} [opts.explicit]          显式二进制路径
 * @param {() => string} [opts.spawnBinary] 覆盖查找（测试用）
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {Function} [opts.spawnImpl]       覆盖 spawn（测试用）
 * @param {(address:string) => void} [opts.onAddress]
 * @param {{info?:Function,warn?:Function}|null} [opts.logger]
 */
export function createTailcatServe(opts = {}) {
  const log = {
    info: (m) => opts.logger && opts.logger.info && opts.logger.info(`[tailcat-serve] ${m}`),
    warn: (m) => opts.logger && opts.logger.warn && opts.logger.warn(`[tailcat-serve] ${m}`),
  };

  const port = Number(opts.port) || 0;
  const binary = opts.spawnBinary ? opts.spawnBinary() : resolveTailcatCli(opts);
  const spawnImpl = opts.spawnImpl || spawn;
  const keyName = typeof opts.key === 'string' ? opts.key.trim() : '';

  let child;
  let buffer = '';
  let closed = false;
  let restarts = 0;
  let backoffIndex = 0;
  let restartTimer;
  let address = '';
  let keyReady = false;

  const snapshot = () => ({
    mode: 'serve',
    available: Boolean(binary),
    running: Boolean(child),
    ready: Boolean(address),
    address,
    restarts,
    port,
    key: keyName || null,
  });

  /**
   * 确保保存身份存在；缺就生成一次（`tailcat genkey --key=<名>`）。
   *
   * 只在第一次拉起时做，失败就退回「不带 key」——宁可地址会变，也不能整个 P2P 起不来。
   */
  function ensureKey() {
    if (!keyName || keyReady) return true;
    if (typeof opts.keyExists === 'function' ? opts.keyExists(keyName) : keyFileExists(keyName)) {
      keyReady = true;
      return true;
    }
    try {
      const run = opts.runGenkey || runGenkey;
      const ok = run(binary, keyName);
      keyReady = Boolean(ok);
      if (ok) log.info(`已生成固定身份 ${keyName}（地址从此不再随重启变化）`);
      else log.warn('生成固定身份失败，本次仍可用，但地址会随重启变化');
      return Boolean(ok);
    } catch (err) {
      log.warn(`生成固定身份异常：${err && err.message ? err.message : err}`);
      return false;
    }
  }


  function scan(line) {
    if (!line) return;
    // 只认「tc + 一串可打印字符」且长度像连接串的；日志里的其它 tc 片段不认
    const match = line.match(/tc[\x21-\x7e]{16,}/);
    if (!match) return;
    const candidate = match[0].trim();
    if (!TC_ADDRESS_RE.test(candidate)) return;
    if (candidate === address) return;
    address = candidate;
    log.info(`地址就绪（${candidate.length} 字符），serve ${port}`);
    try {
      opts.onAddress?.(candidate);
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
    // 长驻：不 unref，否则空闲时永远不重拉
  }

  function launch() {
    // child 还在就不许再拉（退避窗口里外部再调 start() 会拉出第二个 serve）
    if (closed || child || !binary || !port) return;
    // 隧道里只该有门禁入口一个去处：端口被改到 3080 就等于把未门禁的 dsh 直接暴露给对端
    if (port !== 3082) {
      log.warn(`隧道端口必须是门禁入口 3082，当前 ${port}：拒绝启动 serve（避免暴露未门禁端口）`);
      return;
    }

    // 先确保固定身份，再拉起：没有 key 的话地址每次重启都变，手机得重配
    const useKey = keyName && ensureKey();
    const args = ['serve'];
    if (useKey) args.push(`--key=${keyName}`);
    args.push(String(port));

    let proc;
    try {
      proc = spawnImpl(binary, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        // 允许注入环境（测试替身要用；线上也可用它固定 DERP 等设置）
        env: opts.env ? { ...process.env, ...opts.env } : process.env,
      });
    } catch (err) {
      log.warn(`拉起失败：${err && err.message ? err.message : err}`);
      scheduleRestart();
      return;
    }
    child = proc;
    buffer = '';
    address = '';

    // 官方 CLI 把「地址」打在 stderr 上（`# 🐈 Server listening with new address: …`），
    // 所以两条流都看；同一行可能出现在任一边，scan 幂等。
    for (const stream of [proc.stdout, proc.stderr]) {
      stream?.setEncoding('utf8');
      stream?.on('data', (chunk) => {
        if (child !== proc) return;
        buffer += chunk;
        for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
          const line = buffer.slice(0, at);
          buffer = buffer.slice(at + 1);
          scan(line);
        }
        if (buffer.length > MAX_LINE) buffer = '';
      });
      stream?.on('error', () => {});
    }

    // spawn 失败（EACCES/ENOEXEC）不发 exit，只发 error：自己收尾并重试
    proc.on('error', (err) => {
      if (child !== proc) return;
      child = undefined;
      address = '';
      log.warn(`无法执行 tailcat：${(err && err.code) || (err && err.message) || err}（检查执行位与架构）`);
      if (!closed) scheduleRestart();
    });
    const launchedAt = Date.now();
    proc.on('exit', () => {
      if (child !== proc) return;
      child = undefined;
      address = '';
      if (!closed) {
        if (Date.now() - launchedAt > 30_000) backoffIndex = 0;
        log.warn('tailcat 退出，按退避重拉');
        scheduleRestart();
      }
    });
  }

  return {
    status: snapshot,
    address: () => address,
    binary: () => binary,
    start() {
      if (closed || child || !binary || !port) return;
      launch();
    },
    async close() {
      if (closed) return;
      closed = true;
      if (restartTimer) clearTimeout(restartTimer);
      restartTimer = undefined;
      const proc = child;
      child = undefined;
      address = '';
      if (!proc || proc.exitCode !== null) return;
      // SIGTERM 之后必须升级到 SIGKILL 并等真退出，否则 dispose/HMR 后隧道还开着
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
            /* 已退出 */
          }
          hardTimer = setTimeout(() => {
            try {
              proc.kill('SIGKILL');
            } catch {
              /* 已退出 */
            }
            setTimeout(() => finish('tailcat 未响应 SIGKILL，可能已被 init 收养'), 1000);
          }, 1000);
        }, 2000);
        try {
          proc.kill();
        } catch {
          finish();
        }
      });
    },
  };
}
