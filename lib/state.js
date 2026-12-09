import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 解析插件状态目录（`tokens.json`、`secret`、`tailcat.json`、`reset-auth`）。
 *
 * 为什么不能写死 `~/.dsh`：CLI、`dsh web`、桌面端三者的 DSH_HOME 并不相同
 * （桌面端实测 `~/.dsh-desktop/home`），写死会让同一次安装在两个位置各存一份凭据。
 * 顺序与 DSH 一致：`DSH_HOME` 环境变量 → `~/.dsh`。
 *
 * 老安装（状态落在 `~/.dsh`）第一次解析时自动迁移一次，避免升级后 token 全部消失。
 * 迁移只是复制，不删旧目录——回滚到旧版本仍能读。
 *
 * @param {{ name?: string, homeDir?: string, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {string} 状态目录绝对路径（调用方负责 mkdir）
 */
export function resolveStateDir(opts = {}) {
  const name = opts.name || 'dsh-outer-link';
  const homeDir = opts.homeDir || os.homedir();
  const env = opts.env || process.env;

  const legacy = path.join(homeDir, '.dsh', name);
  const dshHome = detectDshHome(homeDir, env);

  const target = path.join(dshHome, name);

  // 目标与旧位置相同（CLI 未设 DSH_HOME）时不迁移。
  if (target !== legacy && !fs.existsSync(target) && fs.existsSync(legacy)) {
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.cpSync(legacy, target, { recursive: true });
      fs.chmodSync(target, 0o700);
    } catch {
      // 迁移失败就继续用旧目录：宁可位置不理想，也不能让已发的 token 失效。
      return legacy;
    }
  }
  return target;
}

/**
 * 找 DSH_HOME：显式环境变量 > 桌面端安装（`~/.dsh-desktop/home`）> CLI 默认 `~/.dsh`。
 *
 * 为什么 CLI 也要认桌面端：`dsh-outer-link-pair` 通常在普通 shell 里跑，
 * 那里没有 DSH_HOME；若它去 `~/.dsh` 找 secret，就会和桌面端插件（DSH_HOME）
 * 签出互相验不过的票据。两边都装时用 `--state-dir` 显式对齐。
 *
 * @param {string} homeDir
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
export function detectDshHome(homeDir, env = process.env) {
  const fromEnv = env.DSH_HOME && env.DSH_HOME.trim();
  if (fromEnv) return fromEnv;
  const desktop = path.join(homeDir, '.dsh-desktop', 'home');
  try {
    if (fs.existsSync(path.join(desktop, 'profiles'))) return desktop;
  } catch {
    // 读不到就按 CLI 默认。
  }
  return path.join(homeDir, '.dsh');
}
