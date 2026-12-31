// Browser smoke tests for the deferred app-shell behaviors that headless Node
// tests cannot cover: native dialog close semantics, lazy-import races, focus
// handling, animation-loop uniqueness and the compact touch layout.
//
// Runs the REAL app shell (index.html + local assets) in system Chrome, like
// test/browser/graphics.mjs: every request is routed to a local static file
// from source/manifest.mjs collectStaticFiles — no network, no production
// globals or screenshot hooks. Test-side instrumentation is limited to
// addInitScript environment patches: telemetry opt-out (localStorage), no
// WebSocket (multiplayer stays offline), an rAF schedule counter (loop
// uniqueness) and an armable fixed Math.random value (deterministic Buried
// Search scenario seed; disarmed immediately after entry).
//
// Run explicitly (never picked up by `npm test`, whose glob is test/*.test.js):
//   node --test test/browser/modes.mjs        # this suite alone
//   npm run pre_publish                       # all browser suites (slow)
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { collectStaticFiles } from '../../source/manifest.mjs'

const ORIGIN = 'http://localhost'
// Buried Search seed whose scenario starts ~7 m from the burial site (the
// minimum), so the smoke test can walk there and mark a hit in reasonable
// time. Verified with src/sim/buried-scenario.js: createBuriedScenario(1484,
// { size: 3 }) puts the start 7.01 m from the target, facing it. The seed is
// drawn as 1000 + floor(Math.random() * 9000) in src/ui/buried-search.js.
const SEARCH_SEED = 1484
const SEED_RANDOM_VALUE = (SEARCH_SEED - 1000 + 0.5) / 9000

const { allFiles } = await collectStaticFiles(process.cwd())
const files = new Set(allFiles)
const html = await readFile('index.html', 'utf8')

function launchOptions() {
  return {
    // Headed Chrome on the real GPU. Software rendering (--use-angle=swiftshader,
    // as in graphics.mjs's offscreen pixel comparisons) is far too slow for
    // full-app runs: game time dilates with the frame rate and waits stall.
    // A visible browser window opens while this suite runs.
    headless: false,
    ...(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : { channel: 'chrome' }),
  }
}

/**
 * Open a page that serves the real app shell entirely from local files.
 * Returns the page, the collected pageerror/console errors, and controls to
 * hold/release a module response for lazy-import race tests.
 */
async function newAppPage(browser, contextOptions = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...contextOptions })
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(`pageerror: ${e.message}`)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console: ${msg.text()}`)
    }
  })
  await page.addInitScript(() => {
    // Keep telemetry offline: the app reads this key at boot and on Start.
    try {
      localStorage.setItem('vskitour.telemetryOptOut', '1')
    } catch {}
    // No multiplayer sockets: openSocket() guards on typeof WebSocket.
    try {
      delete window.WebSocket
    } catch {}
    // Count rAF schedules: exactly one app loop means one schedule per frame
    // (three's setAnimationLoop re-requests through window.requestAnimationFrame).
    const origRaf = window.requestAnimationFrame.bind(window)
    window.__rafScheduled = 0
    window.requestAnimationFrame = (cb) => {
      window.__rafScheduled++
      return origRaf(cb)
    }
    // Armable fixed Math.random value for deterministic scenario seeds.
    const origRandom = Math.random.bind(Math)
    window.__randomValue = null
    window.__armRandom = (v) => {
      window.__randomValue = v
    }
    Math.random = () => (window.__randomValue === null ? origRandom() : window.__randomValue)
  })
  const gates = new Map()
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    const file = url.pathname.slice(1)
    if (url.origin !== ORIGIN) return route.abort()
    if (!file || file === 'index.html')
      return route.fulfill({ contentType: 'text/html', body: html })
    if (!files.has(file)) return route.abort()
    if (gates.has(file)) await gates.get(file)
    return route.fulfill({ path: file })
  })
  return {
    page,
    errors,
    holdModule(file) {
      const { promise, resolve } = Promise.withResolvers()
      gates.set(file, promise)
      return () => {
        gates.delete(file)
        resolve()
      }
    },
  }
}

/**
 * Wait for a page condition with INTERVAL polling. The default rAF polling
 * stalls forever when the app's animation loop dies (three re-requests the
 * next frame inside the callback, so one throwing frame stops all frames).
 */
function waitFor(page, fn, arg, timeout) {
  return page.waitForFunction(fn, arg, { polling: 250, timeout })
}

/**
 * Drive the loading screen: wait for boot to finish (the acknowledgement
 * row unhides), acknowledge, and click a mode button.
 */
async function acknowledge(page, modeButtonId) {
  await page.goto(ORIGIN)
  await waitFor(
    page,
    () => {
      const ack = document.getElementById('loadAckBox')
      return ack && !ack.closest('label').hidden
    },
    null,
    180000,
  )
  await page.check('#loadAckBox')
  await waitFor(page, (id) => !document.getElementById(id).disabled, modeButtonId, 30000)
}

/** Minimap locator dot position; changes whenever the simulation moves the skier. */
function locatorStyle(page) {
  return page.evaluate(() => document.getElementById('locator').getAttribute('style'))
}

/** Defensive cleanup between subtests: dismiss any dialog a failed step left open. */
function closeOpenDialogs(page) {
  return page.evaluate(() => {
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
  })
}

/** Hold W briefly and assert the skier actually moved (simulation is live). */
async function assertSimulationAdvances(page) {
  const before = await locatorStyle(page)
  await page.keyboard.down('w')
  await page.waitForTimeout(2500)
  await page.keyboard.up('w')
  const after = await locatorStyle(page)
  assert.notEqual(after, before, 'skier did not move while W was held')
}

/**
 * Measure rAF schedules per animation frame over a window. With exactly one
 * app loop plus this probe's own chain the ratio is ~2; a duplicate loop
 * pushes it to ~3, a stopped loop drops it to ~1.
 */
function measureRaf(page, ms = 2000) {
  return page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const start = window.__rafScheduled
        const t0 = performance.now()
        let frames = 0
        const step = () => {
          frames++
          if (performance.now() - t0 >= ms) {
            resolve({ frames, scheduled: window.__rafScheduled - start })
          } else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
    ms,
  )
}

test('desktop app shell smoke tests', { timeout: 900000 }, async (t) => {
  const browser = await chromium.launch(launchOptions())
  t.after(() => browser.close())
  // Moderate viewport keeps the software-free GPU frames cheap and stays above
  // the compact-layout breakpoint (760px), so the desktop layout applies.
  const app = await newAppPage(browser, { viewport: { width: 960, height: 600 } })
  const { page, errors } = app

  await acknowledge(page, 'loadStartTour')
  await t.test('Enter and Space activate the focused startup mode', async () => {
    // Observe the browser-generated click before it dismisses the loading screen.
    for (const id of ['loadLearning', 'loadBuriedSearch', 'loadDrawPath', 'loadStartTour']) {
      for (const key of ['Enter', 'Space']) {
        await page.focus('#' + id)
        await page.evaluate(() => {
          window.__startupClick = null
          document.addEventListener(
            'click',
            (event) => {
              event.stopImmediatePropagation()
              window.__startupClick = event.target.id
            },
            { capture: true, once: true },
          )
        })
        await page.keyboard.press(key)
        assert.equal(await page.evaluate(() => window.__startupClick), id, key + ' on ' + id)
      }
    }
  })
  await page.click('#loadStartTour')
  // Start Tour opens the map picker over the already-booted world; dismiss it.
  await page.waitForSelector('#mapSelectDialog[open]', { timeout: 30000 })
  await page.click('#mapSelectDismiss')

  await t.test('gameplay simulation runs after the startup acknowledgement', async () => {
    const mark = errors.length
    await assertSimulationAdvances(page)
    assert.deepEqual(errors.slice(mark), [])
  })

  await t.test('free camera: C enters, Escape exits with focus restored, and repeats', async () => {
    const mark = errors.length
    const state = () =>
      page.evaluate(() => ({
        exploring: document.body.classList.contains('exploring'),
        barHidden: document.getElementById('cameraBar').hidden,
        focus: document.activeElement?.id ?? '',
      }))
    await page.keyboard.press('c')
    await waitFor(page, () => document.body.classList.contains('exploring'), null, 10000)
    let s = await state()
    assert.equal(s.barHidden, false, 'camera bar should be visible while exploring')
    assert.equal(s.focus, 'exitCamera', 'focus should move to the exit button on entry')
    await page.keyboard.press('Escape')
    await waitFor(page, () => !document.body.classList.contains('exploring'), null, 10000)
    s = await state()
    assert.equal(s.barHidden, true, 'camera bar should hide on exit')
    assert.equal(s.focus, 'freeCamera', 'focus should return to the menu button on exit')
    // Repeating via C works after an Escape exit.
    await page.keyboard.press('c')
    await waitFor(page, () => document.body.classList.contains('exploring'), null, 10000)
    await page.keyboard.press('Escape')
    await waitFor(page, () => !document.body.classList.contains('exploring'), null, 10000)
    s = await state()
    assert.equal(s.focus, 'freeCamera')
    assert.deepEqual(errors.slice(mark), [])
  })

  await t.test('a dismissed Studio preview cannot open when its import finishes', async () => {
    const release = app.holdModule('src/ui/studio.js')
    try {
      for (const dismissal of ['button', 'escape']) {
        await page.click('#menuButton')
        await page.click('#menuDevelopment')
        await page.click('#devMenu [data-open="impact"]')
        if (dismissal === 'button') await page.click('#devDismiss')
        else await page.keyboard.press('Escape')
        await page.waitForSelector('#devMenu', { state: 'hidden' })
      }
    } finally {
      release()
    }
    await page.evaluate(() => import('/src/ui/studio.js'))
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))
    assert.equal(await page.isVisible('#studio'), false)
    await assertSimulationAdvances(page)
  })

  await t.test(
    'Development Studio: open/close keeps exactly one animation loop and gameplay resumes',
    { timeout: 240000 },
    async () => {
      const mark = errors.length
      await closeOpenDialogs(page)
      await page.click('#menuButton')
      await page.waitForSelector('#menuDialog[open]', { timeout: 10000 })
      await page.click('#menuDevelopment')
      await page.waitForSelector('#devMenu[open]', { timeout: 10000 })
      // Scene buttons inside the collapsed "Graphics view" details are not
      // clickable; the impact lab button is a direct child of the dev menu.
      await page.click('#devMenu [data-open="impact"]')
      await waitFor(page, () => !document.getElementById('studio').hidden, null, 120000)
      assert.ok(
        await page.evaluate(() => document.body.classList.contains('inspecting')),
        'studio inspection should mark the body',
      )
      await page.click('#leaveStudio')
      await waitFor(page, () => document.getElementById('studio').hidden, null, 10000)
      // Let the first gameplay frames after the resume settle, then measure.
      await page.waitForTimeout(500)
      const { frames, scheduled } = await measureRaf(page, 3000)
      assert.ok(frames >= 10, `too few frames measured: ${frames}`)
      const ratio = scheduled / frames
      assert.ok(
        ratio > 1.4 && ratio < 2.6,
        `expected exactly one app rAF loop (+ this probe), got ${scheduled} schedules over ${frames} frames`,
      )
      await assertSimulationAdvances(page)
      assert.deepEqual(errors.slice(mark), [])
    },
  )

  await t.test(
    'Draw Path: closing during the lazy import does not start the editor',
    { timeout: 240000 },
    async () => {
      const mark = errors.length
      await closeOpenDialogs(page)
      const dialogState = () =>
        page.evaluate(() => ({
          open: document.getElementById('pathDialog').open,
          // start() runs forecast() synchronously, which fills the hint and
          // later the status; both stay empty while the editor never started.
          hint: document.getElementById('pathHint').textContent,
          status: document.getElementById('pathStatus').textContent,
        }))
      // Hold the path-editor.js response so the import is still pending when
      // the dialog is dismissed; the close event fires in a later task.
      const releasePathEditor = app.holdModule('src/ui/path-editor.js')
      await page.click('#menuButton')
      await page.waitForSelector('#menuDialog[open]', { timeout: 10000 })
      await page.click('#openPath')
      await waitFor(page, () => document.getElementById('pathDialog').open, null, 10000)
      await page.click('#pathExit')
      await waitFor(page, () => !document.getElementById('pathDialog').open, null, 10000)
      releasePathEditor()
      // Wait until the module has truly loaded and the entry chain has run.
      await page.evaluate(() => import('/src/ui/path-editor.js'))
      await page.waitForTimeout(800)
      const stale = await dialogState()
      assert.equal(stale.open, false)
      assert.equal(stale.hint, '', 'a stale completion must not start the editor')
      assert.equal(stale.status, '', 'editor status must stay untouched')
      // Reopen now that the module is cached: the editor starts this time.
      // start() fills the hint synchronously; forecast() then fills the status.
      await page.click('#menuButton')
      await page.waitForSelector('#menuDialog[open]', { timeout: 10000 })
      await page.click('#openPath')
      await waitFor(page, () => document.getElementById('pathDialog').open, null, 10000)
      await waitFor(page, () => document.getElementById('pathHint').textContent !== '', null, 10000)
      await waitFor(
        page,
        () => document.getElementById('pathStatus').textContent !== '',
        null,
        60000,
      )
      await page.click('#pathExit')
      await waitFor(page, () => !document.getElementById('pathDialog').open, null, 10000)
      assert.deepEqual(errors.slice(mark), [])
    },
  )

  await t.test(
    'Buried Search: result dialog prevents Escape and stays modal until Return',
    { timeout: 480000 },
    async () => {
      const mark = errors.length
      await closeOpenDialogs(page)
      // Force the deterministic scenario seed while entering (disarmed right
      // after the HUD appears, so only the seed draw is affected).
      await page.evaluate((v) => window.__armRandom(v), SEED_RANDOM_VALUE)
      await page.click('#menuButton')
      await page.waitForSelector('#menuDialog[open]', { timeout: 10000 })
      await page.click('#openBuriedSearch')
      await waitFor(page, () => !document.getElementById('buriedSearch').hidden, null, 60000)
      await page.evaluate(() => window.__armRandom(null))
      assert.ok(
        await page.evaluate(() => document.body.classList.contains('buried-search')),
        'search HUD should be active',
      )
      // Walk the fall line toward the transmitter (the start faces it) and
      // mark continuously through the real HUD button until the round is found.
      await page.keyboard.down('w')
      await page.evaluate(() => {
        window.__markTimer = setInterval(() => document.getElementById('bsMark').click(), 250)
      })
      let opened = false
      let minRange = Infinity
      const deadline = Date.now() + 360000
      while (Date.now() < deadline) {
        await page.waitForTimeout(1000)
        const s = await page.evaluate(() => ({
          open: document.getElementById('buriedDialog').open,
          range: document.getElementById('bsRange').textContent,
        }))
        const r = Number.parseFloat(s.range)
        if (Number.isFinite(r)) minRange = Math.min(minRange, r)
        if (s.open) {
          opened = true
          break
        }
      }
      await page.evaluate(() => clearInterval(window.__markTimer))
      await page.keyboard.up('w')
      assert.ok(opened, `result dialog never opened (closest receiver reading: ${minRange})`)
      // Native close semantics: Escape fires cancel, which the controller
      // prevents — the dialog stays open and modal.
      await page.keyboard.press('Escape')
      await page.waitForTimeout(400)
      assert.equal(
        await page.evaluate(() => document.getElementById('buriedDialog').open),
        true,
        'Escape must not close the result dialog',
      )
      // Only an explicit choice dismisses it; Return restores the tour.
      await page.click('#bsReturn')
      await waitFor(
        page,
        () =>
          !document.getElementById('buriedDialog').open &&
          document.getElementById('buriedSearch').hidden,
        null,
        10000,
      )
      assert.ok(
        !(await page.evaluate(() => document.body.classList.contains('buried-search'))),
        'search HUD should be gone after Return',
      )
      assert.deepEqual(errors.slice(mark), [])
    },
  )

  assert.deepEqual(errors, [])
})

test('compact phone layout smoke tests', { timeout: 420000 }, async (t) => {
  const browser = await chromium.launch(launchOptions())
  t.after(() => browser.close())
  const app = await newAppPage(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const { page, errors } = app

  // Enter Buried Search straight from the loading screen on a phone viewport.
  await acknowledge(page, 'loadBuriedSearch')
  await page.click('#loadBuriedSearch')
  await waitFor(page, () => !document.getElementById('buriedSearch').hidden, null, 60000)

  await t.test(
    'phone layout is active and the Search/Field tab selector switches panels',
    async () => {
      const mark = errors.length
      assert.ok(await page.evaluate(() => document.body.classList.contains('phone')))
      assert.ok(await page.evaluate(() => document.body.classList.contains('buried-search')))
      // The tab bar is display:none on desktop; the compact layout shows it.
      const tabsDisplay = await page.evaluate(
        () => getComputedStyle(document.getElementById('bsTabs')).display,
      )
      assert.notEqual(tabsDisplay, 'none', 'tab selector should be visible on phones')
      const tabState = () =>
        page.evaluate(() => ({
          tab: document.getElementById('buriedSearch').dataset.bsTab,
          search: document.getElementById('bsTabSearch').getAttribute('aria-pressed'),
          field: document.getElementById('bsTabField').getAttribute('aria-pressed'),
        }))
      assert.deepEqual(await tabState(), { tab: 'search', search: 'true', field: 'false' })
      await page.tap('#bsTabField')
      assert.deepEqual(await tabState(), { tab: 'field', search: 'false', field: 'true' })
      await page.tap('#bsTabSearch')
      assert.deepEqual(await tabState(), { tab: 'search', search: 'true', field: 'false' })
      assert.deepEqual(errors.slice(mark), [])
    },
  )

  await t.test('movement pad is present on the compact layout', async () => {
    const mark = errors.length
    const pad = await page.evaluate(() =>
      [...document.querySelectorAll('#pad [data-drive]')].map((b) => ({
        drive: b.dataset.drive,
        text: b.textContent,
        width: b.getBoundingClientRect().width,
        height: b.getBoundingClientRect().height,
      })),
    )
    assert.deepEqual(
      pad.map((b) => b.drive),
      ['forward', 'left', 'brake', 'right'],
    )
    // Phone layout relabels the pad with arrows instead of WASD letters.
    assert.deepEqual(
      pad.map((b) => b.text),
      ['↑', '‹', '■', '›'],
    )
    for (const b of pad)
      assert.ok(b.width > 0 && b.height > 0, `pad button ${b.drive} should be visible`)
    assert.deepEqual(errors.slice(mark), [])
  })

  // Leave the search cleanly through the HUD exit button.
  await page.tap('#bsExit')
  await waitFor(page, () => document.getElementById('buriedSearch').hidden, null, 10000)
  assert.deepEqual(errors, [])
})
