/**
 * Locale fallback chain (supplement §4.4, M3-08).
 *
 * Locale selection is deterministic and dependency-free: an `Accept-Language`
 * header (or explicit preference list) is reduced to BCP-47 tags in q-order,
 * then each tag is widened from most specific to least specific
 * (`zh-Hant-TW` → `zh-Hant` → `zh`). The first supported tag wins; otherwise
 * the configured default is used. Matching is case-insensitive and tolerant of
 * `_` separators, and malformed weights are ignored rather than throwing.
 * @module dsh-mobile-v1/locale
 */

/** Default locale used when no requested tag has a supported match. */
export const DEFAULT_LOCALE = 'en'

function normalizeTag(tag) {
  if (typeof tag !== 'string') return ''
  const cleaned = tag.trim().replaceAll('_', '-').replace(/\s+/g, '')
  if (cleaned === '' || cleaned === '*') return ''
  if (!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(cleaned)) return ''
  return cleaned.toLowerCase()
}

/**
 * Expand one tag into progressively less specific fallback candidates.
 * @param {string} tag - locale tag such as `zh-Hant-TW` or `en_US`.
 * @returns {string[]} lower-case candidates from specific to broad.
 */
export function localeFallbackChain(tag) {
  const normalized = normalizeTag(tag)
  if (normalized === '') return []
  const parts = normalized.split('-')
  const chain = []
  for (let end = parts.length; end >= 1; end -= 1) {
    chain.push(parts.slice(0, end).join('-'))
  }
  return chain
}

/**
 * Parse an `Accept-Language` header into ordered locale tags.
 * Supports q-values 0..1 and preserves header order on equal weights; `q=0`
 * and malformed entries are dropped.
 * @param {string} [header] - raw header value.
 * @returns {string[]} ordered tags.
 */
export function parseAcceptLanguage(header) {
  if (typeof header !== 'string' || header.trim() === '') return []
  const entries = []
  header.split(',').forEach((part, index) => {
    const segments = part.split(';').map((item) => item.trim())
    const tag = normalizeTag(segments[0])
    if (tag === '') return
    let quality = 1
    for (const segment of segments.slice(1)) {
      const match = /^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/i.exec(segment)
      if (match !== null) quality = Number(match[1])
    }
    if (!Number.isFinite(quality) || quality <= 0) return
    entries.push({ tag, quality, index })
  })
  entries.sort((left, right) => (right.quality - left.quality) || (left.index - right.index))
  const seen = new Set()
  const ordered = []
  for (const entry of entries) {
    if (seen.has(entry.tag)) continue
    seen.add(entry.tag)
    ordered.push(entry.tag)
  }
  return ordered
}

/**
 * Resolve a requested preference (single tag, Accept-Language header, or list)
 * against supported locales.
 * @param {string|string[]} [preferred] - requested tags/header.
 * @param {{ supported?: string[], defaultLocale?: string }} [options] - supported set and default.
 * @returns {string} matched supported tag (original spelling), or default.
 */
export function resolveLocale(preferred, options = {}) {
  const supportedList = Array.isArray(options.supported)
    ? options.supported.filter((item) => typeof item === 'string' && normalizeTag(item) !== '')
    : []
  const defaultLocale = typeof options.defaultLocale === 'string' && options.defaultLocale !== ''
    ? options.defaultLocale
    : DEFAULT_LOCALE
  const supported = supportedList.length > 0 ? supportedList : [defaultLocale]
  const byNormalized = new Map()
  for (const item of supported) {
    const normalized = normalizeTag(item)
    if (normalized !== '' && !byNormalized.has(normalized)) byNormalized.set(normalized, item)
  }
  const defaultMatch = byNormalized.get(normalizeTag(defaultLocale)) ?? supported[0]
  const rawPreferred = Array.isArray(preferred) ? preferred : (typeof preferred === 'string' ? [preferred] : [])
  const requested = rawPreferred.flatMap((item) => parseAcceptLanguage(item))
  for (const tag of requested) {
    const normalized = normalizeTag(tag)
    if (normalized === '') continue
    for (const candidate of localeFallbackChain(normalized)) {
      const match = byNormalized.get(candidate)
      if (match !== undefined) return match
    }
  }
  return defaultMatch
}

/**
 * Resolve an `Accept-Language` header directly.
 * @param {string|undefined} header - request header.
 * @param {{ supported?: string[], defaultLocale?: string }} [options] - supported set and default.
 * @returns {string} matched supported tag.
 */
export function resolveAcceptLanguage(header, options = {}) {
  return resolveLocale(parseAcceptLanguage(header), options)
}
