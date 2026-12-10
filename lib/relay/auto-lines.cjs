'use strict';

/**
 * 启动时的自动线路编排：能自动就自动，用户不用再跑 `tailnet setup`。
 *
 * 这里只做**纯决策**——给状态、Tailscale 探测结果、Cloudflare 是否已配置，算出要写哪些
 * 运行时字段、以及要不要顺手把命名隧道拉起来。写盘与进程控制交给 impl（`settings.update`
 * 与 `cloudflareNamed.start`）。这样决策可以单测，也不会把副作用埋进一个纯函数里。
 *
 * 边界：
 *  - 只写「运行时地址」这类字段（`tailnetUrl`），不碰用户配置、不动凭据；
 *  - 已有值就保留，不覆盖用户手填 / 上次写入的地址；
 *  - 每一项都有独立开关，默认开；关掉后连探测结果都不采用。
 */

const { directUrl, lanPortOf } = require('../tailnet/provision.cjs');

/**
 * @param {object} input
 * @param {object} input.state relay.json 状态（只读）
 * @param {object|null} input.tailnet `tailnet/detect.cjs` 的 readStatus() 结果
 * @param {boolean} [input.autoTailnet] 是否自动写 tailnet 线路
 * @param {boolean} [input.autoCloudflare] 是否自动拉起已配置的命名隧道
 * @param {boolean} [input.cloudflareConfigured] 本机是否已有命名隧道凭据
 * @returns {{patch: object, decisions: Array<object>, actions: string[]}}
 */
function decideAutoLines(input = {}) {
  const state = input.state && typeof input.state === 'object' ? input.state : {};
  const patch = {};
  const decisions = [];
  const actions = [];

  if (!input.autoTailnet) {
    decisions.push({ line: 'tailnet', action: 'skip', reason: 'disabled' });
  } else if (!input.tailnet || !input.tailnet.available) {
    decisions.push({ line: 'tailnet', action: 'skip', reason: 'tailscale-unavailable' });
  } else if (!input.tailnet.running) {
    decisions.push({ line: 'tailnet', action: 'skip', reason: 'tailscale-not-running' });
  } else if ((typeof state.tailnetUrl === 'string' && state.tailnetUrl.trim())
    || (typeof state.tailnetServeUrl === 'string' && state.tailnetServeUrl.trim())) {
    // 用户手动配过、或上一次已经写过：尊重现值，不覆盖。
    decisions.push({ line: 'tailnet', action: 'keep', reason: 'already-configured' });
  } else {
    const url = directUrl(input.tailnet, lanPortOf(state));
    if (!url) {
      decisions.push({ line: 'tailnet', action: 'skip', reason: 'no-tailnet-ipv4' });
    } else {
      patch.tailnetUrl = url;
      decisions.push({ line: 'tailnet', action: 'write', url, reason: 'auto' });
    }
  }

  if (!input.autoCloudflare) {
    decisions.push({ line: 'cloudflare-named', action: 'skip', reason: 'disabled' });
  } else if (!input.cloudflareConfigured) {
    decisions.push({ line: 'cloudflare-named', action: 'skip', reason: 'not-configured' });
  } else {
    actions.push('start-cloudflare-named');
    decisions.push({ line: 'cloudflare-named', action: 'start', reason: 'auto' });
  }

  return { patch, decisions, actions };
}

module.exports = { decideAutoLines };
