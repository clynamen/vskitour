// Studio room-sync and menu-binding ownership tests.
//
// The frame loop no longer synchronizes multiplayer rooms on Studio activity
// changes. The world controller owns room sync (syncMultiplayerWorld), and the
// Studio transitions that change room eligibility — inspection entry and exit,
// not the dev menu alone — reach it through the syncRoom callback that main.js
// injects via lazy-features.js. The menu bindings (menuButton/menuDismiss/
// menuDevelopment/devDismiss and the dev-menu scene buttons) are owned solely
// by lazy-features.js; loading studio.js must not reinstall them.
//
// These tests drive the real studio.js development() and the real
// lazy-features.js createLazyStudio wrapper (with the real game-mode
// coordinator) over an absorbing DOM stub; the rocks and huts previews are
// fully synchronous headless.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

async function flushUntil(condition, attempts = 100) {
  for (let i = 0; i < attempts && !condition(); i++) await flush()
  return condition()
}

function stubClassList() {
  const classes = new Set()
  return {
    add: (...names) => names.forEach((name) => classes.add(name)),
    remove: (...names) => names.forEach((name) => classes.delete(name)),
    contains: (name) => classes.has(name),
    toggle(name, force) {
      const want = force === undefined ? !classes.has(name) : force
      if (want) classes.add(name)
      else classes.delete(name)
      return want
    },
  }
}

function stubElement(id) {
  const el = {
    id,
    style: {},
    dataset: {},
    hidden: false,
    value: '',
    textContent: '',
    open: false,
    showCount: 0,
    closeCount: 0,
    onclick: null,
    selectedIndex: 0,
    offsetWidth: 100,
    clientWidth: 1200,
    clientHeight: 800,
    classList: stubClassList(),
    setAttribute() {},
    getAttribute: () => null,
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    add() {},
    replaceChildren() {},
    querySelectorAll: () => [],
    querySelector: (selector) => stubElement(`query:${selector}`),
    focus() {},
    getBoundingClientRect: () => ({
      top: 0,
      bottom: 100,
      left: 0,
      right: 100,
      width: 100,
      height: 100,
    }),
    getRootNode: () => ({ addEventListener() {}, removeEventListener() {} }),
    setPointerCapture() {},
    releasePointerCapture() {},
    showModal() {
      el.open = true
      el.showCount++
    },
    close() {
      if (!el.open) return
      el.open = false
      el.closeCount++
    },
  }
  return el
}

/** Install the absorbing DOM globals (restored via t.after) and return the element registry. */
function installGlobals(t) {
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    localStorage: globalThis.localStorage,
    Option: globalThis.Option,
    innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight,
  }
  const elements = new Map()
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, stubElement(id))
    return elements.get(id)
  }
  globalThis.document = {
    getElementById: el,
    createElement: (tag) =>
      tag === 'canvas'
        ? {
            width: 8,
            height: 512,
            style: {},
            getContext: () => ({
              createLinearGradient: () => ({ addColorStop() {} }),
              fillRect() {},
            }),
            getRootNode: () => ({ addEventListener() {}, removeEventListener() {} }),
            addEventListener() {},
            removeEventListener() {},
          }
        : stubElement(tag),
    documentElement: { lang: '' },
    body: stubElement('body'),
    addEventListener() {},
    querySelectorAll: () => [],
  }
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
  globalThis.Option = class Option {
    constructor(text, value) {
      this.text = text
      this.value = value
    }
  }
  globalThis.innerWidth = 1200
  globalThis.innerHeight = 800
  t.after(() => {
    for (const key of [
      'document',
      'window',
      'localStorage',
      'Option',
      'innerWidth',
      'innerHeight',
    ]) {
      if (previous[key] === undefined) delete globalThis[key]
      else globalThis[key] = previous[key]
    }
  })
  return { elements, el }
}

function studioDeps() {
  return {
    graphics: { domElement: stubElement('canvas'), present() {} },
    controls: { enabled: true },
    drive: { clear() {} },
    maps: {
      rockMaterial: new T.MeshStandardMaterial(),
      rockTexture: null,
      snowMaps: {},
      hutMaps: {},
    },
  }
}

test('Studio inspection entry and exit sync the room exactly once each', async (t) => {
  installGlobals(t)
  const { development } = await import('../src/ui/studio.js')
  const { graphics, controls, drive, maps } = studioDeps()
  const syncs = []
  const studio = development(
    graphics,
    controls,
    drive,
    maps,
    () => null,
    () => syncs.push('sync'),
  )
  assert.equal(syncs.length, 0)
  assert.equal(studio.active, false)

  studio.open('rocks')
  assert.equal(syncs.length, 1, 'entering an inspection syncs the room once')
  assert.equal(document.body.classList.contains('inspecting'), true)
  assert.equal(studio.active, true)

  studio.open('rocks')
  assert.equal(syncs.length, 1, 're-opening the same preview is a no-op')

  studio.open('huts')
  assert.equal(syncs.length, 1, 'switching previews while inspecting does not re-sync')

  document.getElementById('leaveStudio').onclick()
  assert.equal(syncs.length, 2, 'leaving the inspection syncs the room once')
  assert.equal(document.body.classList.contains('inspecting'), false)
  assert.equal(studio.active, false)

  // Re-entry after a full exit is a fresh transition.
  studio.open('rocks')
  assert.equal(syncs.length, 3)
})

test('lazy-features owns the menu bindings and routes the inspection room sync', async (t) => {
  const { el } = installGlobals(t)
  // A dev-menu scene button for the wrapper to wire.
  const sceneButton = stubElement('sceneButton')
  sceneButton.dataset.open = 'rocks'
  el('devMenu').querySelectorAll = (selector) => (selector === '[data-open]' ? [sceneButton] : [])

  const { createGameModes } = await import('../src/ui/game-modes.js')
  const { createLazyStudio } = await import('../src/ui/lazy-features.js')
  const syncs = []
  let wrapper = null
  const modes = createGameModes({
    session: { search: null, gameOver: false },
    loader: { waitingToStart: false },
    getTutorial: () => null,
    getStudio: () => wrapper,
    getFreeCam: () => null,
    getPathEditor: () => null,
    getBuriedSearch: () => null,
  })
  const { graphics, controls, drive, maps } = studioDeps()
  wrapper = createLazyStudio({
    graphics,
    controls,
    drive,
    snow: maps,
    getLastRelease: () => null,
    modes,
    syncWorld: () => syncs.push('sync'),
  })

  // The wrapper owns the menu bindings from the start.
  const menuButtonHandler = el('menuButton').onclick
  const menuDismissHandler = el('menuDismiss').onclick
  const devDismissHandler = el('devDismiss').onclick
  assert.ok(menuButtonHandler && menuDismissHandler && devDismissHandler)

  // Open the Development menu through the coordinator.
  el('menuDevelopment').onclick()
  await flush()
  assert.equal(el('devMenu').open, true)
  assert.equal(syncs.length, 0, 'the dev menu alone does not sync the room')

  // A scene button loads the REAL studio module through the wrapper and
  // enters the inspection.
  sceneButton.onclick()
  assert.equal(
    await flushUntil(() => document.body.classList.contains('inspecting')),
    true,
    'the inspection opens',
  )
  assert.equal(syncs.length, 1, 'inspection entry syncs the room once through the wrapper')
  assert.equal(el('devMenu').open, false, 'entering a scene closes the dev menu')

  // Loading studio.js must not have reinstalled the menu handlers.
  assert.equal(el('menuButton').onclick, menuButtonHandler, 'menuButton stays wrapper-owned')
  assert.equal(el('menuDismiss').onclick, menuDismissHandler, 'menuDismiss stays wrapper-owned')
  assert.equal(el('devDismiss').onclick, devDismissHandler, 'devDismiss stays wrapper-owned')

  // The wrapper-owned handlers still work.
  el('menuButton').onclick()
  assert.equal(el('menuDialog').open, true)
  el('menuDismiss').onclick()
  assert.equal(el('menuDialog').open, false)

  // Leaving the inspection restores the room exactly once.
  el('leaveStudio').onclick()
  assert.equal(syncs.length, 2)
  assert.equal(document.body.classList.contains('inspecting'), false)
  assert.equal(wrapper.active, false)
})
