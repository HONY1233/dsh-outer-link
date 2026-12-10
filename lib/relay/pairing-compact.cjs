'use strict';

/**
 * 配对二维码瘦身：把一张带全部候选的码压到「一条能拨通的地址」。
 *
 * 为什么需要：正常二维码要带中转、局域网、直连、IPv6、TCP 桥、各家服务商与 MQTT，
 * 实测能到 1100+ 字符，码密到不少手机扫不出来。而配对这一刻**只需要一条能拨通的地址**；
 * 其余候选在配对之后由心跳 / `/connection-info` 补齐，不会因为这张码里没有就永远缺。
 *
 * 取舍：`--compact` 是用户显式要的，默认行为一个字都不变。
 */

function firstUsable(payload) {
  // 默认优先中转：它是最不依赖「手机此刻在哪个网」的一条；没有中转才退回局域网。
  if (typeof payload?.relayUrl === 'string' && payload.relayUrl) return payload.relayUrl;
  const lan = Array.isArray(payload?.lanUrls) ? payload.lanUrls.filter(url => typeof url === 'string' && url) : [];
  if (lan.length) return lan[0];
  const routes = Array.isArray(payload?.routes) ? payload.routes : [];
  const dialable = routes.find(row => row && (row.transport === 'http' || row.transport === 'tcp') && typeof row.url === 'string' && row.url);
  return dialable ? dialable.url : '';
}

/** 从 routes 里取 tailnet 那一条（provider-lines 给它的名字就是 Tailscale）。 */
function tailnetUrl(payload) {
  const routes = Array.isArray(payload?.routes) ? payload.routes : [];
  const row = routes.find(item => item && item.name === 'Tailscale' && typeof item.url === 'string' && item.url);
  return row ? row.url : '';
}

/**
 * 把载荷压成「只留一条地址」。
 *
 * @param {object} payload pairingPayload() 产出的载荷
 * @param {{preferTailnet?: boolean}} [options] 优先挑 tailnet 那条（`pair --tailnet --compact`）
 * @returns {object} 新对象，不改入参
 */
function compactPayload(payload, options = {}) {
  if (!payload || typeof payload !== 'object') return payload;
  const clone = JSON.parse(JSON.stringify(payload));
  const chosen = (options.preferTailnet ? tailnetUrl(clone) : '') || firstUsable(clone);

  if (chosen) {
    if (chosen === clone.relayUrl) {
      delete clone.lanUrls;
    } else {
      clone.lanUrls = [chosen];
      delete clone.relayUrl;
    }
  }
  delete clone.relayUrls;
  delete clone.routes;
  delete clone.ipv6Candidates;
  delete clone.tcpUrl;
  delete clone.directUrl;
  delete clone.tailcat;
  delete clone.p2p;
  return clone;
}

module.exports = { compactPayload, tailnetUrl };
