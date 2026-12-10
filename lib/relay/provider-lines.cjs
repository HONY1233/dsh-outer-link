// 2026-12-10：接入线路健康度（`line-health.cjs`）—— 确认死掉的那条整体沉底，其余顺序一个字不动。
// 2026-12-09：provision 加载失败时跳过 MQTT 保底线路，回滚/裁剪包不再拖垮整张配对码。
// 2026-12-09：MQTT 保底线路排在队尾：连上后把当前 broker 的 WSS 地址作为一条 transport:'mqtt' 线路上报。
// 2026-12-01：FRP 地址兼容 frpc 回报的裸 IPv6 host:port（只规整 FRP，别家线路不动）。
// 2026-11-23：服务商线路收成唯一一份清单，总控信封 / 手机心跳 / 配对二维码三处共用。
// 以后加服务商只往这里加，二维码与手机都自动跟上，不再一处一处补。
'use strict';

const { isIP } = require('node:net');

/**
 * 服务商线路清单。
 *
 * 这几家（ZeroNews / 节点小宝 / FRP）是插件自己从运行时读到的独立字段，用户自己加的第三方
 * 线路在 `customRoutes` 里。它们的共同形状只有两种：一条 http(s) 地址，或一条 `主机:端口`
 * 的裸 TCP 地址。手机端（心跳的 `customRoutes`、总控信封的 `kind:'custom'`）和配对二维码
 * 认的是同一份形状，所以这里只产出一次，别处不许再各拼一遍——三处各拼一次迟早漏一处，
 * 表现就是「心跳里有这条线路、二维码里没有」这种最难查的分叉。
 *
 * 每条：`{ url, name, transport }`，`transport` 是 `'http'`、`'tcp'` 或队尾 MQTT 那条 `'mqtt'`。
 * 空地址、重复地址丢掉；顺序即配置顺序（ZeroNews → 节点小宝 → FRP → 用户自定义 → MQTT）。
 *
 * 注意：Cloudflare 兜底隧道**不在这里**。它在三处都单独一格（心跳 `cloudflare`、信封
 * `kind:'cf'`），并进这份清单会让手机把它当成第三方线路重复画一遍。二维码那边要带它，
 * 由调用方单独补一条即可。
 */
/**
 * 只服务 FRP 的局部规整：frpc 在 IPv6 自建 frps 下会把地址回报成裸 `IPv6:port`，而 lineOf /
 * tcpDirectTarget 只认 `[v6]:port`、IPv4 或 http(s)，裸 IPv6 会被拒，FRP 线路就永远不出现在手机
 * 网络页。这里只把「无 scheme、无方括号、host 经 isIP 判为 6、端口在最后一个冒号后」这一种转成
 * `[host]:port`，让 FRP 保持 tcp 形态；http(s)、IPv4、已带方括号的地址原样交给 lineOf。
 */
function normalizeFrpUrl(value) {
  const raw = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
  if (!raw || /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || raw.includes('[')) return raw;
  const cut = raw.lastIndexOf(':');
  if (cut <= 0) return raw;
  const host = raw.slice(0, cut);
  const port = raw.slice(cut + 1);
  if (!/^\d+$/.test(port) || isIP(host) !== 6) return raw;
  return `[${host}]:${port}`;
}

/**
 * 可选的健康度排序钩子：`line-health.cjs` 在装配层注册进来，测试与老调用方不注册就回到原顺序。
 * 用模块级变量而不是改签名，是因为这份清单有六个消费方（心跳、二维码、远程桌面、CLI……），
 * 一处加参数就得六处跟着改，漏一处就是「二维码里有、心跳里没有」那种最难查的分叉。
 */
let healthOrder = null;

/** @param {null | ((lines: Array<object>) => Array<object>)} fn */
function setLineHealthProvider(fn) {
  healthOrder = typeof fn === 'function' ? fn : null;
}

function providerLinesOf(state) {
  const out = [];
  const seen = new Set();
  const push = (url, name, transport) => {
    const clean = typeof url === 'string' ? url.trim().replace(/\/+$/, '') : '';
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push({
      url: clean,
      name: typeof name === 'string' ? name.trim().slice(0, 80) : '',
      transport: transport === 'tcp' || transport === 'mqtt' ? transport : 'http',
    });
  };
  const s = state && typeof state === 'object' ? state : {};
  const zero = typeof s.zeroNewsUrl === 'string' ? s.zeroNewsUrl.trim().replace(/\/+$/, '') : '';
  if (zero) push(zero, 'ZeroNews', 'http');
  // 节点小宝有「网页服务（https 域名）」与「TCP服务（主机:端口）」两类，由 lineOf 认形状。
  const { lineOf } = require('../jdxb/probe.cjs');
  const jdxb = lineOf(s.jdxbUrl);
  if (jdxb) push(jdxb.url, '节点小宝', jdxb.transport);
  // FRP 是本机 frpc 分到的公网地址，算一条独立线路。
  const frp = lineOf(normalizeFrpUrl(s.frpUrl));
  if (frp) push(frp.url, 'FRP', frp.transport);
  // tailnet（Tailscale）：固定域名档优先，没有就退回直连 IP。两档都是 http(s) 一条线路。
  const tailnetServe = typeof s.tailnetServeUrl === 'string' ? s.tailnetServeUrl.trim().replace(/\/+$/, '') : '';
  const tailnetDirect = typeof s.tailnetUrl === 'string' ? s.tailnetUrl.trim().replace(/\/+$/, '') : '';
  const tailnet = tailnetServe || tailnetDirect;
  if (tailnet) push(tailnet, 'Tailscale', 'http');
  if (Array.isArray(s.customRoutes)) {
    for (const route of s.customRoutes) {
      if (!route || typeof route !== 'object') continue;
      push(route.url, route.name, route.transport);
    }
  }
  // MQTT 是队尾保底：运行时连上的每个 broker 各报一条，顺序由内置表决定；全断时清空。
  // 老状态只有三格（mqttUrl/mqttConnected）时按一条报，行为与以前一致。
  // 名字先用 url 兜底；provision 加载成功就换成它的显示名。回滚/裁剪后的包里没有 lib/mqtt，
  // require 抛 MODULE_NOT_FOUND 时整条 MQTT 跳过，已收集的其它线路照常返回，别拖垮整张配对码。
  let labelOf = (url) => (typeof url === 'string' ? url : 'MQTT');
  try {
    ({ labelOf } = require('../mqtt/provision.cjs'));
  } catch {
    return finish(out);
  }
  const lines = Array.isArray(s.mqttLines) ? s.mqttLines : [];
  let anyMqtt = false;
  for (const line of lines) {
    if (!line || typeof line.url !== 'string' || !line.url) continue;
    anyMqtt = true;
    push(line.url, labelOf(line.url), 'mqtt');
  }
  if (!anyMqtt && s.mqttConnected === true) push(s.mqttUrl, labelOf(s.mqttUrl), 'mqtt');
  return finish(out);
}

/** 出口统一走健康度排序：没注册钩子（测试 / CLI 冷启动）时原样返回。 */
function finish(lines) {
  if (!healthOrder) return lines;
  try {
    return healthOrder(lines) || lines;
  } catch {
    // 排序只是锦上添花，坏掉不能拖垮整张配对码。
    return lines;
  }
}

module.exports = { providerLinesOf, setLineHealthProvider };
