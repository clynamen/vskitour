import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSoundPreference } from '../src/ui/sound-preference.js'

test('sound preference factories isolate values and subscriptions', () => {
  const first = createSoundPreference({ initial: true })
  const second = createSoundPreference({ initial: true })
  const seen = []
  const off = first.onSoundChange((value) => seen.push(value))
  first.setSoundEnabled(false)
  assert.equal(first.soundEnabled(), false)
  assert.equal(second.soundEnabled(), true)
  assert.deepEqual(seen, [false])
  off()
  first.setSoundEnabled(true)
  assert.deepEqual(seen, [false])
})

test('sound preference injects persistence and tolerates unavailable storage', () => {
  const values = new Map([['vskitour.sound', 'off']])
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }
  const preference = createSoundPreference({ storage })
  assert.equal(preference.soundEnabled(), false)
  preference.setSoundEnabled(true)
  assert.equal(values.get('vskitour.sound'), 'on')

  const unavailable = createSoundPreference({
    storage: {
      getItem() {
        throw new Error('unavailable')
      },
      setItem() {
        throw new Error('unavailable')
      },
    },
  })
  assert.equal(unavailable.soundEnabled(), true)
  assert.doesNotThrow(() => unavailable.setSoundEnabled(false))
  assert.equal(unavailable.soundEnabled(), false)
})
