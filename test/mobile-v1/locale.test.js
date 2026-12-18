import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_LOCALE,
  localeFallbackChain,
  parseAcceptLanguage,
  resolveAcceptLanguage,
  resolveLocale,
} from '../../lib/mobile-v1/locale.js'

test('locale fallback chain widens script and region tags', () => {
  assert.equal(DEFAULT_LOCALE, 'en')
  assert.deepEqual(localeFallbackChain('zh-Hant-TW'), ['zh-hant-tw', 'zh-hant', 'zh'])
  assert.deepEqual(localeFallbackChain('en_US'), ['en-us', 'en'])
  assert.deepEqual(localeFallbackChain('*'), [])
  assert.deepEqual(localeFallbackChain('not a locale'), [])
})

test('Accept-Language parsing orders q-values, preserves ties and drops q=0', () => {
  assert.deepEqual(parseAcceptLanguage('zh-Hant-TW;q=0.5, en-US;q=0.9, zh;q=0.9, fr;q=0'), ['en-us', 'zh', 'zh-hant-tw'])
  assert.deepEqual(parseAcceptLanguage(''), [])
  assert.deepEqual(parseAcceptLanguage('bad<>;q=1, de;q=0.7'), ['de'])
  assert.deepEqual(parseAcceptLanguage('en;q=bogus'), ['en'])
})

test('resolveLocale matches exact, widened then default tags', () => {
  const supported = ['zh-Hans', 'zh-Hant', 'en', 'ja']
  assert.equal(resolveLocale('zh-Hant-TW', { supported }), 'zh-Hant')
  assert.equal(resolveLocale('zh-Hans-CN', { supported, defaultLocale: 'en' }), 'zh-Hans')
  assert.equal(resolveLocale('fr-CA', { supported, defaultLocale: 'en' }), 'en')
  assert.equal(resolveLocale(['fr;q=1', 'ja-JP;q=0.2'], { supported, defaultLocale: 'en' }), 'ja')
  assert.equal(resolveAcceptLanguage('en-US,zh;q=0.5', { supported, defaultLocale: 'zh-Hans' }), 'en')
  assert.equal(resolveLocale(undefined, { supported: ['zh-CN', 'en'], defaultLocale: 'zh-CN' }), 'zh-CN')
  assert.equal(resolveLocale('de', { supported: [] }), DEFAULT_LOCALE)
})
