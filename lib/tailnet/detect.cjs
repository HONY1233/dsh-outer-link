'use strict';

/**
 * Tailscale 探测：找可用的 tailscale CLI、读 `status --json`、以及 serve 这三个原语。
 *
 * 为什么要单独一层：
 *  - 这台机器是 WSL + Windows 的 mirrored 网络，WSL 里的 `100.66.8.3` 就是 Windows 那个
 *    Tailscale 节点的地址；tailscaled 跑在 Windows 上，所以 CLI 要调 Windows 的
 *    `tailscale.exe`，而不是 WSL 里另装一份。
 *  - 所有 exec 都走注入的 `exec`，测试里不碰真实 tailscaled；也方便把错误如实往上抛。
 *
 * 只做「读」和「开关 serve」，不碰 relay.json —— 状态写入在 provision / CLI 那层。
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

const STATUS_TIMEOUT_MS = 8000;

/** 候选可执行文件，按优先级：显式环境变量 → WSL 下的 Windows 安装 → PATH。 */
function candidateBinaries() {
  const out = [];
  const env = typeof process.env.TAILSCALE_BIN === 'string' ? process.env.TAILSCALE_BIN.trim() : '';
  if (env) out.push(env);
  out.push('/mnt/c/Program Files/Tailscale/tailscale.exe');
  out.push('/mnt/c/Program Files (x86)/Tailscale/tailscale.exe');
  out.push('tailscale');
  return out;
}

/** 把 `status --json` 的原始结果收成这份代码只认的几格。 */
function normalizeStatus(binary, json) {
  const self = json && json.Self && typeof json.Self === 'object' ? json.Self : {};
  const ips = Array.isArray(self.TailscaleIPs) ? self.TailscaleIPs.filter(ip => typeof ip === 'string') : [];
  const ipv4 = ips.find(ip => /^100\.\d+\.\d+\.\d+$/.test(ip)) || ips.find(ip => /^\d+\.\d+\.\d+\.\d+$/.test(ip)) || '';
  const ipv6 = ips.find(ip => ip.includes(':')) || '';
  const dnsName = typeof self.DNSName === 'string' ? self.DNSName.replace(/\.$/, '') : '';
  const backendState = typeof json.BackendState === 'string' ? json.BackendState : '';
  return {
    available: true,
    binary,
    running: backendState === 'Running',
    backendState,
    online: self.Online !== false,
    dnsName,
    ipv4,
    ipv6,
  };
}

/**
 * 读一次 Tailscale 状态。
 *
 * @param {object} [options]
 * @param {(bin:string, args:string[]) => string} [options.exec] 注入用；默认同步 execFile
 * @param {(p:string) => boolean} [options.exists]
 * @returns {{available:false, reason:string, tried?:object[]} | ReturnType<typeof normalizeStatus>}
 */
function readStatus(options = {}) {
  const exec = options.exec
    || ((bin, args) => execFileSync(bin, args, { encoding: 'utf8', timeout: STATUS_TIMEOUT_MS, windowsHide: true }));
  const exists = options.exists || fs.existsSync;
  const tried = [];
  for (const binary of candidateBinaries()) {
    // 只有绝对路径能提前判存在；裸 `tailscale` 交给 PATH，执行失败再走下一个。
    if (binary.includes('/') || binary.includes('\\')) {
      if (!exists(binary)) { tried.push({ binary, reason: 'missing' }); continue; }
    }
    let stdout;
    try {
      stdout = exec(binary, ['status', '--json']);
    } catch (error) {
      tried.push({ binary, reason: 'exec-failed', message: String(error && error.message ? error.message : error) });
      continue;
    }
    let json = null;
    try { json = JSON.parse(stdout); } catch { tried.push({ binary, reason: 'bad-json' }); continue; }
    return normalizeStatus(binary, json);
  }
  return { available: false, reason: 'not-installed', tried };
}

function defaultExec() {
  return (bin, args) => execFileSync(bin, args, { encoding: 'utf8', timeout: STATUS_TIMEOUT_MS, windowsHide: true });
}

/** 读 serve 当前配置；没配置或命令不可用时返回 null。 */
function readServeStatus(binary, options = {}) {
  if (!binary) return null;
  const exec = options.exec || defaultExec();
  try {
    const stdout = exec(binary, ['serve', 'status', '--json']);
    const json = JSON.parse(stdout);
    if (!json || typeof json !== 'object') return null;
    // 没配置时 tailscale 回 `{}`；把空对象当成「没有」而不是「有配置」。
    if (Object.keys(json).length === 0) return null;
    return json;
  } catch {
    return null;
  }
}

/**
 * 把本机端口挂到 tailnet 的 https 固定域名上（`tailscale serve --bg <port>`）。
 *
 * serve 跑在 Windows 那个 tailscaled 上：它把 443 转给 Windows 的 127.0.0.1:<port>，
 * 而 mirrored 网络下 Windows 的 127.0.0.1:<port> 正好打到 WSL 里绑 0.0.0.0 的 LAN 代理。
 * 需要 tailnet 后台开启 HTTPS 证书；没开时这里会抛，CLI 如实转述。
 */
function serveEnable(binary, port, options = {}) {
  if (!binary) throw new Error('找不到可用的 tailscale');
  const exec = options.exec || defaultExec();
  exec(binary, ['serve', '--bg', String(port)]);
  return readServeStatus(binary, options);
}

/** 关掉 serve 的固定域名配置。 */
function serveReset(binary, options = {}) {
  if (!binary) return false;
  const exec = options.exec || defaultExec();
  exec(binary, ['serve', 'reset']);
  return true;
}

module.exports = {
  candidateBinaries,
  normalizeStatus,
  readStatus,
  readServeStatus,
  serveEnable,
  serveReset,
};
