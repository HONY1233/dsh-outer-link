/**
 * Canonical unified v1 feature vocabulary and dispositions (M1-04).
 *
 * The vocabulary preserves every capability name already published in the
 * v1 contract (`contract/openapi.yaml`) — no new capability names are invented.
 * Entries not implemented by the unified v1 routes stay out of the default
 * enabled list and remain explicitly mapped below for staged migration.
 * @module dsh-mobile-v1/features
 */

/** All 28 published v1 feature names (closed vocabulary, no additions). */
export const V1_FEATURES = Object.freeze([
  'sessions', 'prompt', 'cancel', 'approvals', 'questions', 'tools', 'stream', 'queue',
  'attachments', 'workspaces', 'models', 'search', 'terminal', 'files', 'push', 'create',
  'rename', 'stats', 'git', 'plugins', 'pluginContent', 'sessionLifecycle', 'agentPresets',
  'pluginGroups', 'connectionSummary', 'sessionRepair', 'rehandshake', 'p2p',
])

/** Membership set for validating configured feature names. */
export const V1_FEATURE_SET = new Set(V1_FEATURES)

/**
 * Features enabled by default on the unified v1 host. This is the implemented
 * subset of V1_FEATURES; `p2p` is appended dynamically when `rtc.enabled` is
 * true (matching the legacy host's capability output).
 */
export const DEFAULT_V1_FEATURES = Object.freeze([
  'sessions', 'stream', 'prompt', 'cancel', 'approvals', 'questions', 'tools',
  'create', 'rename', 'search', 'models', 'workspaces', 'files', 'attachments',
  'stats', 'git', 'terminal', 'plugins', 'pluginContent', 'sessionLifecycle',
  'agentPresets', 'connectionSummary', 'rehandshake',
])

/**
 * Per-feature disposition and unified v1 mapping. Status:
 * - `active`: implemented and enabled by default.
 * - `dynamic`: enabled by runtime condition (p2p when RTC is enabled).
 * - `mapped`: compatibility name whose behavior rides another active feature.
 * - `staged`: name reserved for a later phase; not default-enabled yet.
 */
export const V1_FEATURE_DISPOSITIONS = Object.freeze({
  sessions: { status: 'active', endpoints: ['GET /sessions', 'GET /sessions/{id}', 'PATCH/DELETE /sessions/{id}'] },
  prompt: { status: 'active', endpoints: ['POST /sessions/{id}/prompt', 'GET /file-references', 'GET /session-references'] },
  cancel: { status: 'active', endpoints: ['POST /sessions/{id}/cancel', 'POST /sessions/{id}/stop'] },
  approvals: { status: 'active', endpoints: ['POST /approvals/{rpcId}'] },
  questions: { status: 'active', endpoints: ['POST /questions/{rpcId}'] },
  tools: { status: 'active', endpoints: ['GET /commands', 'GET /skills', 'POST /session/goal', 'POST /lsp/query', 'GET/POST /cordis/inspect', '/schedule/*', '/feedback/*', 'GET /permission-presets'] },
  stream: { status: 'active', endpoints: ['GET /stream', 'GET /sessions/{id}/stream'] },
  queue: { status: 'staged', phase: 'M3/M5', target: '会话队列写动作按目标协议补齐' },
  attachments: { status: 'active', endpoints: ['POST /sessions/{id}/upload', 'POST /sessions/{id}/attachment', 'POST /sessions/{id}/attach-workspace'] },
  workspaces: { status: 'active', endpoints: ['GET /workspaces', 'POST /workspaces/{id}/attach'] },
  models: { status: 'active', endpoints: ['GET /sessions/{id}/models', 'POST /sessions/{id}/model', 'GET /privileged/providers', 'GET /privileged/providers/configurable', 'GET /privileged/models/discover'] },
  search: { status: 'active', endpoints: ['GET /sessions/search'] },
  terminal: { status: 'active', endpoints: ['/sessions/{id}/terminals*'] },
  files: { status: 'active', endpoints: ['POST /files/chunks', 'GET/DELETE /files/chunks/{id}', 'POST /files/complete', 'GET /workspaces/{id}/tree|preview|files|file'] },
  push: { status: 'staged', phase: 'M3', target: '通知/推送面按 M3 迁移' },
  create: { status: 'active', endpoints: ['POST /sessions'] },
  rename: { status: 'active', endpoints: ['POST /sessions/{id}/rename'] },
  stats: { status: 'active', endpoints: ['GET /sessions/{id}/stats'] },
  git: { status: 'active', endpoints: ['GET /workspaces/{id}/git', 'GET /workspaces/{id}/git/diff', 'GET /workspaces/{id}/git/log'] },
  plugins: { status: 'active', endpoints: ['GET /plugins', 'POST /plugins/{id}/enabled'] },
  pluginContent: { status: 'active', endpoints: ['GET /sessions/{id}/plugin-content', '/sessions/{id}/plugin-content/jobs/{jobId}/output|stop', 'GET /sessions/{id}/plugin-content/files'] },
  sessionLifecycle: { status: 'active', endpoints: ['POST /sessions/{id}/pin', 'POST /sessions/{id}/archive'] },
  agentPresets: { status: 'active', endpoints: ['GET /privileged/presets/read', 'POST /privileged/presets/copy', 'POST /privileged/presets/open-document', 'POST /privileged/presets/remove'] },
  pluginGroups: { status: 'staged', phase: 'M5', target: '插件分组/包开关在 /plugins 投影中补齐' },
  connectionSummary: { status: 'active', endpoints: ['GET /connection'] },
  sessionRepair: { status: 'mapped', targetFeature: 'stream', endpoints: ['GET /stream', 'GET /sessions/{id}/stream'], note: 'stale-cursor 与缺口修复走统一 stream' },
  rehandshake: { status: 'active', endpoints: ['POST /connection/rehandshake'] },
  p2p: { status: 'dynamic', condition: 'rtc.enabled', endpoints: ['/rtc/ws'] },
})

/**
 * Advertised feature list for one normalized config: configured features plus
 * `p2p` when RTC is enabled. Does not mutate the config array.
 * @param {{ features?: string[], rtc?: { enabled?: boolean } }} config - normalized config.
 * @returns {string[]} advertised features.
 */
export function advertisedFeatures(config) {
  // `p2p` is runtime-derived, never statically advertised: an explicit `p2p`
  // entry in config cannot make capabilities claim RTC when it is disabled.
  const features = (Array.isArray(config?.features) ? config.features : []).filter((name) => name !== 'p2p')
  if (config?.rtc?.enabled === true) features.push('p2p')
  return features
}
