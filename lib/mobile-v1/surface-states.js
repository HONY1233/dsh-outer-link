/**
 * Conservative Host-side derivation of the 13 closed `surfaceStates` keys.
 *
 * A key becomes `available` only when the composed Host exposes the service
 * that backs it; otherwise it stays `absent`. An explicit diagnostics override
 * from deployment config still wins (including `locked`). This module never
 * calls the network or starts a subscription.
 * @module dsh-mobile-v1/surface-states
 */
import { normalizePermissionPresets } from './permission-presets.js'

function serviceOf(ctx, name) {
  try {
    if (ctx === null || ctx === undefined || typeof ctx.get !== 'function') return null
    return ctx.get(name) ?? null
  } catch {
    return null
  }
}

function hasCatalog(ctx) {
  const service = serviceOf(ctx, 'permissionPresets')
  if (service === null || typeof service.catalog !== 'function') return false
  try {
    return normalizePermissionPresets(service.catalog()).available
  } catch {
    return false
  }
}

/**
 * Derive the 13-key surface map from the services actually composed on this Host.
 * @param {object} ctx - plugin context.
 * @returns {Record<string, 'available'|'absent'>} partial derivation (all 13 keys).
 */
export function deriveSurfaceStates(ctx) {
  const gateway = serviceOf(ctx, 'typertGateway')
  const proxy = serviceOf(ctx, 'apiProxy')
  const commands = gateway !== null || proxy?.commands !== undefined || serviceOf(ctx, 'commands') !== null
  const fileReferences = gateway !== null || proxy?.fileReferences !== undefined || serviceOf(ctx, 'fileReferences') !== null
  const settings = serviceOf(ctx, 'settings') !== null || proxy?.settings !== undefined
  return {
    commands: commands ? 'available' : 'absent',
    fileReferences: fileReferences ? 'available' : 'absent',
    askUser: serviceOf(ctx, 'userQuestions') !== null ? 'available' : 'absent',
    permissionPresets: hasCatalog(ctx) ? 'available' : 'absent',
    workspaceAttach: serviceOf(ctx, 'workspaceRegistry') !== null ? 'available' : 'absent',
    sessionTitle: serviceOf(ctx, 'sessionTitle') !== null ? 'available' : 'absent',
    feedback: serviceOf(ctx, 'messageFeedback') !== null || serviceOf(ctx, 'sessionFeedback') !== null
      ? 'available'
      : 'absent',
    goalsJobsTodosSkills: serviceOf(ctx, 'jobs') !== null
      || serviceOf(ctx, 'goals') !== null
      || serviceOf(ctx, 'skills') !== null
      || typeof proxy?.skills?.list === 'function'
      ? 'available'
      : 'absent',
    runtimePanels: serviceOf(ctx, 'lsp') !== null
      || serviceOf(ctx, 'subagents') !== null
      || serviceOf(ctx, 'workflowEngine') !== null
      || serviceOf(ctx, 'cordisInspect') !== null
      ? 'available'
      : 'absent',
    settingsSubsurfaces: settings ? 'available' : 'absent',
    nativeNotifications: 'absent',
    clipboardTheme: 'absent',
    privilegedSurfaces: 'absent',
  }
}
