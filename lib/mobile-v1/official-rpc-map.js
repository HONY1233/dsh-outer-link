/**
 * Official upstream RPC method universe (M1-02).
 *
 * Pinned to `deepseek-ai/deepseek-harness` commit
 * `a2981207b059fcc701806b31c0c141aa3e241374` (2026-08-11), file
 * `packages/host/apiproxy/src/api/rpc-map.ts` (53 unary methods).
 * `respond`, `events.mux` and `events.host` are carrier/streams, not map keys.
 * This file records the method baseline only; wiring each method remains the
 * caller's responsibility and no handler is fabricated here.
 * @module dsh-mobile-v1/official-rpc-map
 */

/** Source pin for the 53-method baseline. */
export const OFFICIAL_RPC_MAP_SOURCE = Object.freeze({
  repository: 'deepseek-ai/deepseek-harness',
  commit: 'a2981207b059fcc701806b31c0c141aa3e241374',
  path: 'packages/host/apiproxy/src/api/rpc-map.ts',
  date: '2026-08-11',
})

/** Method groups in upstream `RpcMethodMap` order. */
export const OFFICIAL_RPC_METHOD_GROUPS = Object.freeze({
  session: Object.freeze(['session.list', 'session.search', 'session.create', 'session.history', 'session.models', 'session.selectModel', 'session.rename', 'session.fork', 'session.prompt', 'session.attachment', 'session.updateQueue', 'session.cancel']),
  subagent: Object.freeze(['subagent.list', 'subagent.history', 'subagent.prompt', 'subagent.interrupt']),
  host: Object.freeze(['host.describe', 'host.pickDirectory', 'host.listDirectory', 'host.createDirectory', 'host.openPath']),
  workspace: Object.freeze(['workspace.list', 'workspace.create', 'workspace.rename', 'workspace.delete', 'workspace.insertSessionBefore', 'workspace.archiveSession']),
  command: Object.freeze(['command.list', 'command.execute']),
  skill: Object.freeze(['skill.list']),
  agentPreset: Object.freeze(['agentPreset.list', 'agentPreset.select', 'agentPreset.read', 'agentPreset.copy', 'agentPreset.openDocument', 'agentPreset.remove']),
  goal: Object.freeze(['goal.create', 'goal.edit', 'goal.pause', 'goal.resume', 'goal.complete', 'goal.clear']),
  settings: Object.freeze(['settings.describe', 'settings.openDocument', 'settings.update', 'settings.replace', 'settings.mutate']),
  credentials: Object.freeze(['credentials.describe', 'credentials.set', 'credentials.unset']),
  llm: Object.freeze(['llm.providers', 'llm.models', 'llm.discoverModels']),
})

/** Flat list of all 53 official unary method keys. */
export const OFFICIAL_RPC_METHODS = Object.freeze(Object.values(OFFICIAL_RPC_METHOD_GROUPS).flat())

/** Membership set for the official method universe. */
export const OFFICIAL_RPC_METHOD_SET = new Set(OFFICIAL_RPC_METHODS)
