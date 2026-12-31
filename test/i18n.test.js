import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getLanguage, loadedLanguages, onLanguageChange, setLanguage, t } from '../src/i18n/i18n.js'
import { createI18n } from '../src/i18n/core.js'

test('i18n loads only the active locale initially and lazy-loads others on switch', async () => {
  assert.equal(getLanguage(), 'en')
  assert.deepEqual(loadedLanguages(), ['en'])
  const enDrawPath = t('load.drawPath')
  assert.ok(enDrawPath && enDrawPath !== 'load.drawPath')

  const seen = []
  const off = onLanguageChange((lang) => seen.push(lang))
  try {
    await setLanguage('de')
    assert.equal(getLanguage(), 'de')
    assert.deepEqual(seen, ['de'])
    assert.ok(loadedLanguages().includes('de'))
    assert.ok(!loadedLanguages().includes('it'))
    assert.notEqual(t('load.drawPath'), enDrawPath)

    await setLanguage('it')
    assert.equal(getLanguage(), 'it')
    assert.deepEqual(seen, ['de', 'it'])
    assert.ok(loadedLanguages().includes('it'))

    await setLanguage('xx')
    assert.equal(getLanguage(), 'it')
  } finally {
    off()
    await setLanguage('en')
  }
})

test('i18n factories isolate language state and subscribers from the default store', async () => {
  const defaultLanguage = getLanguage()
  const first = createI18n()
  const second = createI18n()
  const seen = []
  const off = first.onLanguageChange((lang) => seen.push(lang))
  try {
    await first.initLanguage('de')
    assert.equal(first.getLanguage(), 'de')
    assert.equal(second.getLanguage(), 'en')
    assert.deepEqual(second.loadedLanguages(), [])
    assert.equal(getLanguage(), defaultLanguage)

    await first.setLanguage('it')
    assert.deepEqual(seen, ['it'])
    off()
    await first.setLanguage('en')
    assert.deepEqual(seen, ['it'])
    assert.equal(second.getLanguage(), 'en')
    assert.equal(getLanguage(), defaultLanguage)
  } finally {
    off()
  }
})
