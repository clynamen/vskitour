import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSkierSession } from '../src/sim/session.js'
import { dispatchTourShortcut, tourShortcutId } from '../src/ui/tour-shortcuts.js'

test('tour shortcut ids preserve the existing keyboard map', () => {
  const s = createSkierSession()
  const expected = {
    KeyK: 'kick',
    KeyV: 'release',
    KeyO: 'overlay',
    KeyL: 'risk',
    KeyP: 'play',
    KeyC: 'freeCamera',
    KeyH: 'view',
    KeyF: 'full',
    KeyR: 'reset',
    KeyM: 'manual',
    KeyX: 'descent',
  }
  for (const [code, id] of Object.entries(expected)) {
    assert.equal(tourShortcutId(code, s), id, code)
  }
  assert.equal(tourShortcutId('KeyZ', s), undefined)
})

test('tour shortcut ids follow live session mode and tour state', () => {
  const s = createSkierSession()
  s.setManualMode(true)
  assert.equal(tourShortcutId('KeyM', s), 'demo')
  s.setTour({ real: true })
  assert.equal(tourShortcutId('KeyM', s), 'autoFollow')
  s.update({ follower: {} })
  assert.equal(tourShortcutId('KeyM', s), 'manual')
  s.resetForModeSwitch(true)
  assert.equal(tourShortcutId('KeyX', s), 'ascent')
})

test('shortcut dispatch uses the injected click boundary and ignores unknown keys', () => {
  const s = createSkierSession()
  const clicks = []
  assert.equal(
    dispatchTourShortcut('KeyK', s, (id) => clicks.push(id)),
    true,
  )
  assert.equal(
    dispatchTourShortcut('KeyZ', s, (id) => clicks.push(id)),
    false,
  )
  assert.deepEqual(clicks, ['kick'])
})
