/**
 * 路由判定用的路径提取。
 *
 * 必须**同时剥 `?` 和 `#`**：只剥 `?` 时 `#/authAdminUnlock` 会被当成正常路径放过去
 * （dsh-bridge issue #115 的同类绕过）。fragment 不会发给服务器，所以判定必须看原始
 * URL 里有没有敏感片段，而不是只看剥干净的 pathname —— 见 auth.js。
 *
 * 实现是单次线性扫描，不用正则：避免 ReDoS，也避免 `[^?#]*` 这类回溯陷阱。
 */

const QUESTION = 63; // '?'
const HASH = 35; // '#'
const SLASH = 47; // '/'

/**
 * 取用于路由判定的 pathname：截断到第一个 `?` 或第一个 `#`（谁先到谁截）。
 * @param {string} rawUrl  例如 '/x/y?z=1#frag'
 * @returns {string}       例如 '/x/y'
 */
export function pathnameForRouting(rawUrl) {
  const s = rawUrl == null ? '/' : String(rawUrl);
  let end = s.length;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === QUESTION || c === HASH) {
      end = i;
      break;
    }
  }
  // 空串退化成 '/'，让路由判定永远拿到一个合法路径
  return end === 0 ? '/' : s.slice(0, end);
}

/**
 * 线性去尾斜杠。`/a///` → `/a`，`/` → `/`，`''` → `''`。
 * 不用正则（`/\/+$/` 在长串上会回溯）。
 */
export function stripTrailingSlashesLinear(path) {
  const s = path == null ? '' : String(path);
  let end = s.length;
  while (end > 1 && s.charCodeAt(end - 1) === SLASH) end -= 1;
  return s.slice(0, end);
}

/** pathname + 去尾斜杠，一次拿到判定用的规范路径。 */
export function normalizeRoute(rawUrl) {
  return stripTrailingSlashesLinear(pathnameForRouting(rawUrl));
}

/**
 * 判定请求目标是否"不该出现在源服务器"的形式：
 *
 * - absolute-form（`http://evil/dsh-outer-link/v1/pair`）：正常浏览器走过代理时
 *   可能发，但直连本插件时只可能是伪造；它会让 `pathnameForRouting` 拿到整串，
 *   使 API 前缀判定失效并把请求转发给上游。
 * - 网络-path reference（`//host/x`）：同样带 host，绕过前缀判定。
 * - 含 `..` 段：可能穿出 API 前缀。
 *
 * @param {string} rawUrl
 * @returns {string|null} 命中原因；null = 正常
 */
export function unsafeRequestTarget(rawUrl) {
  const s = rawUrl == null ? '/' : String(rawUrl);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return 'absolute-form';
  if (s.startsWith('//')) return 'network-path';
  const path = pathnameForRouting(s);
  if (/(^|\/)\.\.(\/|$)/.test(path)) return 'dot-dot-segment';
  return null;
}
