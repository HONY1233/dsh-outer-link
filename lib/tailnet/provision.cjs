'use strict';

/**
 * tailnet 线路的两档地址计算与状态 patch。
 *
 * 与 Cloudflare 的两档一一对应：
 *  - 默认档（像快速隧道）：直连 tailnet IP，`http://100.x:<lanPort>`，零配置、纯 http。
 *  - 固定域名档（像命名隧道）：`tailscale serve` 给出的 https MagicDNS 地址，
 *    `https://<节点名>.<tailnet>.ts.net`，地址稳定、有合法证书。
 *
 * 上报线路时沿用 CF 的口径：**固定域名优先**，没有它才退回直连 IP。
 */

const DEFAULT_LAN_PORT = 51887;

/** 状态里的局域网端口；坏值按默认 51887（与 core/schema 同口径）。 */
function lanPortOf(state) {
  const port = Number(state && state.lanPort);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_LAN_PORT;
}

/** 默认档地址：tailnet IPv4 + 局域网端口。拿不到 IPv4 时返回空串。 */
function directUrl(status, lanPort) {
  const host = status && typeof status.ipv4 === 'string' ? status.ipv4 : '';
  if (!host) return '';
  return `http://${host}:${Number(lanPort) || DEFAULT_LAN_PORT}`;
}

/** 固定域名档地址：MagicDNS 名 + https（serve 默认终结在 443，不带端口）。 */
function serveUrl(status) {
  const host = status && typeof status.dnsName === 'string' ? status.dnsName : '';
  return host ? `https://${host}` : '';
}

/** 当前状态最终会上报的那一条 tailnet 线路：固定域名优先。 */
function effectiveUrl(state) {
  const serve = typeof state?.tailnetServeUrl === 'string' ? state.tailnetServeUrl.trim() : '';
  if (serve) return { url: serve, mode: 'serve' };
  const direct = typeof state?.tailnetUrl === 'string' ? state.tailnetUrl.trim() : '';
  if (direct) return { url: direct, mode: 'direct' };
  return { url: '', mode: '' };
}

/**
 * 算出 setup 要写入的两格。
 *
 * @param {object} status detect.readStatus() 的返回
 * @param {{lanPort:number, serve:boolean}} options
 * @param {{enableServe?: (binary:string, port:number) => any}} deps 注入 serve 开关（测试用）
 * @returns {{patch:{tailnetUrl:string, tailnetServeUrl:string}, warnings:string[]}}
 */
function setupPlan(status, options = {}, deps = {}) {
  const lanPort = Number(options.lanPort) || DEFAULT_LAN_PORT;
  const patch = { tailnetUrl: directUrl(status, lanPort), tailnetServeUrl: '' };
  const warnings = [];
  if (!patch.tailnetUrl) warnings.push('没拿到 tailnet IPv4，默认档地址为空');
  if (options.serve) {
    const enableServe = deps.enableServe;
    if (typeof enableServe !== 'function') throw new Error('固定域名档缺少 serve 开关实现');
    if (!status || !status.binary) throw new Error('找不到可用的 tailscale，无法开启固定域名');
    const url = serveUrl(status);
    if (!url) throw new Error('没拿到 MagicDNS 名，无法生成固定域名地址');
    enableServe(status.binary, lanPort);
    patch.tailnetServeUrl = url;
  }
  return { patch, warnings };
}

/** remove 要写入的两格（清空）。 */
function removePatch() {
  return { tailnetUrl: '', tailnetServeUrl: '' };
}

module.exports = {
  DEFAULT_LAN_PORT,
  lanPortOf,
  directUrl,
  serveUrl,
  effectiveUrl,
  setupPlan,
  removePatch,
};
