/**
 * Shape guard for the Host model catalog.
 *
 * The catalog is produced by another process and its shape moves with the
 * Harness version. Semantics copied from the v1 gateway: pick fields
 * explicitly, truncate the free text, drop groups that cannot be rendered.
 * @module dsh-mobile-gateway/model-catalog
 */

const TEXT_MAX = 512
const DESCRIPTION_MAX = 200
const FAILURE_MAX = 512
const GROUPS_MAX = 128
const MODELS_PER_GROUP_MAX = 256
const EFFORTS_MAX = 64

/**
 * @param {unknown} value - raw Host value.
 * @param {number} max - maximum length.
 * @returns {string} the string, or an empty string when it is not one.
 */
function text(value, max = TEXT_MAX) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

/**
 * @param {unknown} value - raw model selection.
 * @returns {Record<string, string>} the fields the client may echo back.
 */
function selection(value) {
  if (value === null || typeof value !== 'object') return {}
  const result = {}
  for (const key of ['provider', 'model', 'reasoningEffort']) {
    const part = text(value[key], key === 'model' ? 512 : 256)
    if (part !== '') result[key] = part
  }
  return result
}

/**
 * Normalize one model entry.
 * @param {unknown} model - raw model.
 * @returns {object|null} renderable model, or null.
 */
function modelOf(model) {
  if (model === null || typeof model !== 'object') return null
  const id = text(model.id)
  const name = text(model.name)
  if (id === '' || name === '') return null
  const reasoning = model.reasoning
  const efforts = Array.isArray(reasoning?.efforts)
    ? reasoning.efforts
      .filter((effort) => effort !== null && typeof effort === 'object' && text(effort.id) !== '' && text(effort.name) !== '')
      .slice(0, EFFORTS_MAX)
      .map((effort) => ({
        id: text(effort.id, 256),
        name: text(effort.name),
        ...(text(effort.description) === '' ? {} : { description: text(effort.description, DESCRIPTION_MAX) }),
      }))
    : []
  return {
    id,
    name,
    ...(text(model.description) === '' ? {} : { description: text(model.description, DESCRIPTION_MAX) }),
    ...(efforts.length === 0
      ? {}
      : {
        reasoning: {
          efforts,
          ...(text(reasoning.defaultEffort) === '' ? {} : { defaultEffort: text(reasoning.defaultEffort, 256) }),
        },
      }),
  }
}

/**
 * Project the Host model catalog onto the contract's shape.
 * @param {unknown} value - `session.models` value.
 * @returns {object} the contract fields; unknown input yields an empty catalog.
 */
export function sanitizeModels(value) {
  if (value === null || typeof value !== 'object') return {}
  const result = {}
  const current = selection(value.current)
  if (current.provider !== undefined && current.model !== undefined) result.current = current
  const defaultModel = selection(value.defaultModel)
  if (defaultModel.provider !== undefined && defaultModel.model !== undefined) result.defaultModel = defaultModel
  if (typeof value.routable === 'boolean') result.routable = value.routable
  if (Array.isArray(value.groups)) {
    result.groups = value.groups
      .filter((group) => group !== null && typeof group === 'object' && text(group.id) !== '' && text(group.name) !== '' && Array.isArray(group.models))
      .slice(0, GROUPS_MAX)
      .map((group) => ({
        id: text(group.id, 256),
        name: text(group.name),
        models: group.models
          .map(modelOf)
          .filter((model) => model !== null)
          .slice(0, MODELS_PER_GROUP_MAX),
      }))
  }
  if (Array.isArray(value.failures)) {
    result.failures = value.failures
      .filter((failure) => failure !== null && typeof failure === 'object')
      .slice(0, 64)
      .map((failure) => ({
        ...(text(failure.id) === '' ? {} : { id: text(failure.id, 256) }),
        ...(text(failure.name) === '' ? {} : { name: text(failure.name) }),
        ...(text(failure.message) === '' ? {} : { message: text(failure.message, FAILURE_MAX) }),
      }))
  }
  return result
}

/** Largest accepted search query, matching the Host schema's code-unit bound. */
export const SEARCH_QUERY_MAX = 500

/**
 * Sanitize a content query the same way the desktop sidebar does: drop NULs,
 * trim, and truncate without splitting a surrogate pair.
 * @param {unknown} value - raw query string.
 * @returns {string} the query, possibly empty.
 */
export function sanitizeSearchQuery(value) {
  const cleaned = String(value ?? '').replace(/\0/g, '').trim()
  if (cleaned.length <= SEARCH_QUERY_MAX) return cleaned
  let end = SEARCH_QUERY_MAX
  const last = cleaned.charCodeAt(end - 1)
  const next = cleaned.charCodeAt(end)
  if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end -= 1
  return cleaned.slice(0, end)
}
