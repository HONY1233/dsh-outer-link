// 2026-12-10：自动编排改成运行时闭环（`auto-orchestrator.cjs` 周期调用）。本文件仍只做纯决策，
// 新增两件事：一、记住「上次是我们自己写的地址」（`tailnetAutoUrl`），tailnet IP 或局域网端口变了
// 就跟着改，用户手填的地址照旧不碰；二、命名隧道的决策看得见运行态（跑着 / 启动中 / 用户关掉 /
// 退避中），不再盲发 start。
'use strict';

/**
 * 启动时的自动线路编排：能自动就自动，用户不用再跑 `tailnet setup`。
 *
 * 这里只做**纯决策**——给状态、Tailscale 探测结果、Cloudflare 是否已配置，算出要写哪些
 * 运行时字段、以及要不要顺手把命名隧道拉起来。写盘与进程控制交给 impl（`settings.update`
 * 与 `cloudflareNamed.start`）。这样决策可以单测，也不会把副作用埋进一个纯函数里。
 *
 * 边界：
 *  - 只写「运行时地址」这类字段（`tailnetUrl` / `tailnetAutoUrl`），不碰用户配置、不动凭据；
 *  - 用户手填的地址永久保留：只有 `tailnetUrl` 等于我们上次写下的值（`tailnetAutoUrl`）时
 *    才允许改写 —— 否则 IP 变了也只会被当成「用户配的」而永远僵在那儿；
 *  - 每一项都有独立开关，默认开；关掉后连探测结果都不采用。
 */

const { directUrl, lanPortOf } = require('../tailnet/provision.cjs');

/** 读一个可能不是字符串的地址格，收成去掉尾斜杠的串。 */
function urlOf(value) {
  return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
}

/**
 * tailnet 那条线路的决策。
 *
 * 四种「不写」都在这里说清楚：开关关了、Tailscale 没装、没在跑、用户自己配过。
 * 唯一会改写已有值的情形是「这个值正是我们上次写的、而此刻算出来不一样了」。
 */
function decideTailnet(input, patch, decisions) {
  const state = input.state;
  const tailnet = input.tailnet;
  if (!input.autoTailnet) {
    decisions.push({ line: 'tailnet', action: 'skip', reason: 'disabled' });
    return;
  }
  if (!tailnet || !tailnet.available) {
    decisions.push({ line: 'tailnet', action: 'skip', reason: 'tailscale-unavailable' });
    return;
  }
  if (!tailnet.running) {
    decisions.push({ line: 'tailnet', action: 'skip', reason: 'tailscale-not-running' });
    return;
  }
  // 固定域名档（serve）永远优先：它一旦配过，直连档写不写都不影响上报。
  if (urlOf(state.tailnetServeUrl)) {
    decisions.push({ line: 'tailnet', action: 'keep', reason: 'already-configured' });
    return;
  }
  const current = urlOf(state.tailnetUrl);
  // 我们上次自动写下的值；空串表示这一格从来不是自动写的（用户手填 / CLI 写的）。
  const owned = urlOf(state.tailnetAutoUrl);
  const next = directUrl(tailnet, lanPortOf(state));

  if (!current) {
    if (!next) {
      decisions.push({ line: 'tailnet', action: 'skip', reason: 'no-tailnet-ipv4' });
      return;
    }
    patch.tailnetUrl = next;
    patch.tailnetAutoUrl = next;
    decisions.push({ line: 'tailnet', action: 'write', url: next, reason: 'auto' });
    return;
  }
  if (owned && current === owned) {
    // 是我们写的：IP 或局域网端口变了就跟着改，没变就别写盘。
    if (!next) {
      decisions.push({ line: 'tailnet', action: 'skip', reason: 'no-tailnet-ipv4' });
      return;
    }
    if (next === current) {
      decisions.push({ line: 'tailnet', action: 'keep', reason: 'up-to-date' });
      return;
    }
    patch.tailnetUrl = next;
    patch.tailnetAutoUrl = next;
    decisions.push({ line: 'tailnet', action: 'write', url: next, reason: 'address-changed' });
    return;
  }
  decisions.push({ line: 'tailnet', action: 'keep', reason: 'already-configured' });
}

/**
 * 命名隧道那条线路的决策。
 *
 * `input.cloudflare` 是运行态（`{configured,running,starting,retrying,enabled,userStopped}`）；
 * 老调用方没给这一格时退回「有凭据就发 start」的旧口径，行为与 5c619f5 一致。
 */
function decideCloudflareNamed(input, actions, decisions) {
  if (!input.autoCloudflare) {
    decisions.push({ line: 'cloudflare-named', action: 'skip', reason: 'disabled' });
    return;
  }
  const cf = input.cloudflare;
  if (!cf) {
    if (!input.cloudflareConfigured) {
      decisions.push({ line: 'cloudflare-named', action: 'skip', reason: 'not-configured' });
      return;
    }
    actions.push('start-cloudflare-named');
    decisions.push({ line: 'cloudflare-named', action: 'start', reason: 'auto' });
    return;
  }
  if (!cf.configured) {
    decisions.push({ line: 'cloudflare-named', action: 'skip', reason: 'not-configured' });
    return;
  }
  if (cf.running) {
    decisions.push({ line: 'cloudflare-named', action: 'keep', reason: 'already-running' });
    return;
  }
  if (cf.starting || cf.retrying) {
    decisions.push({ line: 'cloudflare-named', action: 'keep', reason: 'in-progress' });
    return;
  }
  if (cf.userStopped) {
    // 用户在本进程里按过「断开」：那是明确意图，自动编排不许把他刚关掉的东西拉起来。
    decisions.push({ line: 'cloudflare-named', action: 'skip', reason: 'user-stopped' });
    return;
  }
  actions.push('start-cloudflare-named');
  // enabled 为真却没在跑，说明进程退过而 runner 的重试也停了：这里按「恢复」算。
  decisions.push({ line: 'cloudflare-named', action: 'start', reason: cf.enabled ? 'recover' : 'auto' });
}

/**
 * @param {object} input
 * @param {object} input.state relay.json 状态（只读）
 * @param {object|null} input.tailnet `tailnet/detect.cjs` 的 readStatus() 结果
 * @param {boolean} [input.autoTailnet] 是否自动写 tailnet 线路
 * @param {boolean} [input.autoCloudflare] 是否自动拉起已配置的命名隧道
 * @param {boolean} [input.cloudflareConfigured] 旧口径：本机是否已有命名隧道凭据
 * @param {object} [input.cloudflare] 新口径：命名隧道运行态（见 decideCloudflareNamed）
 * @returns {{patch: object, decisions: Array<object>, actions: string[]}}
 */
function decideAutoLines(input = {}) {
  const raw = input.state && typeof input.state === 'object' ? input.state : {};
  const source = { ...input, state: raw };
  const patch = {};
  const decisions = [];
  const actions = [];
  decideTailnet(source, patch, decisions);
  decideCloudflareNamed(source, actions, decisions);
  return { patch, decisions, actions };
}

module.exports = { decideAutoLines };
