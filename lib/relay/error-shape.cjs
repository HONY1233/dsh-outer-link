// 2026-12-10：新增。把各通道五花八门的错误收成同一个形状 `{code, message, retryable}`。
'use strict';

/**
 * 通道错误形状的统一。
 *
 * 现状：每条线路的 `status().error` 有的是一句中文（「缺少 Cloudflare 隧道 token」），有的带
 * 错误码（`cf_token_missing`），有的是 fs / net 抛出来的 `Error`。面板只能靠一张「中文原文 →
 * 文案键」的映射表硬认，认不出就显示原文；外文界面看到的是中文。
 *
 * 这里**不改老字段**：`error` 原样保留（App 与老面板都在读），另加一格 `errorInfo`，
 * 形状固定、带错误码与「值不值得重试」。
 *
 * `retryable` 的判据刻意保守：认得出是确定性错误的（缺 token、域名被占、平台不支持……）
 * 才判 false，其余一律 true —— 把可重试的说成不可重试，用户就再也不点了。
 */

/** 确定性错误码：重试一百次也是同一个结果。 */
const NON_RETRYABLE_CODES = new Set([
  'cf_token_missing',
  'cf_account_missing',
  'cf_zone_missing',
  'cf_tunnel_token_missing',
  'cf_host_invalid',
  'cf_port_invalid',
  'cf_dns_conflict',
  'cf_auth_failed',
  'cf_not_configured',
  'cf_creds_missing',
  'frp-unavailable',
  'frp-ini-unsupported',
  'cloudflare-unavailable',
  'cloudflare-named-unavailable',
  'zeronews-unavailable',
  'bad-request',
]);

/** 明确「过一会儿再试可能就好了」的码。 */
const RETRYABLE_CODES = new Set([
  'cf_timeout',
  'cf_unreachable',
  'cf_rate_limit',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
]);

/** 中文原文里出现这些词时，基本可以断定是确定性错误。 */
const NON_RETRYABLE_TEXT = /配额|被拒|无权|未配置|缺少|不支持|不在名单|已被占用/;

/** 按错误码判「值不值得重试」；认不出的码按可重试处理。 */
function retryableOfCode(code) {
  const key = typeof code === 'string' ? code : '';
  if (NON_RETRYABLE_CODES.has(key)) return false;
  if (RETRYABLE_CODES.has(key)) return true;
  return true;
}

/**
 * 把一个乱七八糟的错误收成 `{code, message, retryable}`；没有错误时回 null。
 *
 * @param {unknown} input string / Error / `{code,message,retryable?}` / 空值
 * @returns {null | {code: string, message: string, retryable: boolean}}
 */
function errorInfoOf(input) {
  if (input === null || input === undefined || input === '') return null;
  if (typeof input === 'string') {
    const message = input.trim();
    if (!message) return null;
    // 只有一句话时码是 unknown：面板按原文兜底，外文界面收成通用失败。
    return { code: 'unknown', message, retryable: !NON_RETRYABLE_TEXT.test(message) };
  }
  if (typeof input === 'object') {
    const shape = input;
    const rawCode = typeof shape.code === 'string' && shape.code ? shape.code : '';
    const rawMessage = typeof shape.message === 'string' && shape.message ? shape.message : '';
    if (!rawCode && !rawMessage) return null;
    const code = rawCode || 'unknown';
    return {
      code,
      message: rawMessage || code,
      retryable: typeof shape.retryable === 'boolean' ? shape.retryable : retryableOfCode(code),
    };
  }
  const text = String(input).trim();
  return text ? { code: 'unknown', message: text, retryable: true } : null;
}

/**
 * 给一份通道状态补上 `errorInfo`（老字段一个字不动）。
 * 状态不是对象（null / 老宿主没有这一格）时原样返回。
 */
function withErrorInfo(status) {
  if (!status || typeof status !== 'object' || Array.isArray(status)) return status;
  return { ...status, errorInfo: errorInfoOf(status.error) };
}

module.exports = { errorInfoOf, withErrorInfo, NON_RETRYABLE_CODES, RETRYABLE_CODES };
