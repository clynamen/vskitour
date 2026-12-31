#!/usr/bin/env node
/**
 * Record a trailer of all VSkitour game phases.
 *
 * Strategy:
 * 1. Launch system Chrome with remote debugging (via `open` command)
 * 2. Connect Playwright via CDP to the running Chrome
 * 3. Start ffmpeg screen recording
 * 4. Drive through all game phases
 * 5. Stop ffmpeg
 *
 * Run with: node source/record-trailer.mjs [output-path]
 */
import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { spawn, execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const BASE_URL = 'http://127.0.0.1:5173/'
const OUTPUT = resolve(process.argv[2] || './vskitour-trailer.mp4')
const CDP_PORT = 9222
const LOG_FILE = '/tmp/trailer-status.log'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`
  console.log(line)
  try {
    writeFileSync(LOG_FILE, line + '\n', { flag: 'a' })
  } catch {}
}

async function main() {
  log('=== Trailer recording started ===')

  // ─── Step 1: Verify CDP is ready (Chrome launched separately via `open`) ──
  log('Checking CDP connection...')
  let cdpReady = false
  for (let i = 0; i < 15; i++) {
    await sleep(1000)
    try {
      const resp = await fetch(`http://localhost:${CDP_PORT}/json/version`)
      if (resp.ok) {
        cdpReady = true
        log('CDP is ready')
        break
      }
    } catch {}
  }
  if (!cdpReady) {
    log('ERROR: CDP not reachable. Launch Chrome first with:')
    log(
      `  open -n "<Chrome.app>" --args --remote-debugging-port=${CDP_PORT} --user-data-dir=/tmp/chrome-trailer-profile`,
    )
    process.exit(1)
  }

  // ─── Bring Chrome to foreground and keep it there ───────────────────────
  // Use spawn (async) instead of execSync to avoid blocking the event loop
  const bringChromeToFront = () => {
    try {
      const p = spawn(
        'osascript',
        ['-e', 'tell application "Google Chrome for Testing" to activate'],
        { stdio: 'ignore' },
      )
      p.on('error', () => {})
      p.unref()
    } catch {}
  }

  log('Bringing Chrome to foreground...')
  bringChromeToFront()
  await sleep(2000)

  // Keep Chrome focused every 5 seconds during recording (async, non-blocking)
  const focusInterval = setInterval(bringChromeToFront, 5000)

  // ─── Step 2: Start ffmpeg screen recording ─────────────────────────────
  log('Starting ffmpeg screen recording...')
  const ffmpegProc = spawn(
    'ffmpeg',
    [
      '-y',
      '-f',
      'avfoundation',
      '-i',
      '1:none',
      '-framerate',
      '30',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '23',
      OUTPUT,
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  )
  ffmpegProc.stdout.on('data', () => {})
  ffmpegProc.stderr.on('data', () => {})
  ffmpegProc.on('error', (e) => log(`[ffmpeg error] ${e.message}`))
  await sleep(3000)
  log('ffmpeg recording started')

  // ─── Step 3: Connect Playwright via CDP ────────────────────────────────
  log('Connecting Playwright via CDP...')
  const browser = await chromium.connectOverCDP(`http://localhost:${CDP_PORT}`)
  const contexts = browser.contexts()
  const context = contexts.length > 0 ? contexts[0] : await browser.newContext()
  const page =
    contexts.length > 0 && contexts[0].pages().length > 0
      ? contexts[0].pages()[0]
      : await context.newPage()

  // Set viewport size
  await page.setViewportSize({ width: 1920, height: 1080 }).catch(() => {})

  page.on('pageerror', (err) => log(`[pageerror] ${err.message}`))
  log('Connected to browser')

  async function closeDialogs() {
    await page.keyboard.press('Escape').catch(() => {})
    await sleep(200)
    for (const sel of [
      '#menuDismiss',
      '#devDismiss',
      '#mapSelectDismiss',
      '#tutExit',
      '#leaveStudio',
      '#pathExit',
      '#bsExit',
    ]) {
      const el = await page.$(sel)
      if (el) {
        const visible = await el.isVisible().catch(() => false)
        if (visible) await el.click().catch(() => {})
      }
    }
    await sleep(200)
  }

  async function safeClick(selector, timeout = 5000) {
    const el = await page.$(selector)
    if (!el) return false
    const visible = await el.isVisible().catch(() => false)
    if (!visible) return false
    const dialogOpen = await page.evaluate(() => {
      const d = document.querySelector('dialog[open]')
      return d ? d.id : null
    })
    if (dialogOpen) {
      const insideDialog = await page.evaluate((sel) => {
        const el = document.querySelector(sel)
        const d = document.querySelector('dialog[open]')
        return el && d && d.contains(el)
      }, selector)
      if (!insideDialog) await closeDialogs()
    }
    await el.click({ timeout }).catch((e) => {
      log(`[warn] safeClick(${selector}): ${e.message.split('\n')[0]}`)
    })
    return true
  }

  try {
    log('Navigating to ' + BASE_URL)
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })

    // Phase 1: Loading screen
    log('PHASE 1: Loading screen')
    await sleep(4000)
    const ackBox = await page.$('#loadAckBox')
    if (ackBox) {
      const checked = await ackBox.isChecked()
      if (!checked) await ackBox.check()
    }
    await page
      .waitForFunction(
        () => {
          const btn = document.getElementById('loadStartTour')
          return btn && !btn.disabled
        },
        { timeout: 60000 },
      )
      .catch(() => log('[warn] Start button still disabled'))
    await sleep(1500)

    // Phase 2: Map selection
    log('PHASE 2: Map selection dialog')
    await safeClick('#loadStartTour')
    await sleep(3000)

    // Phase 3: Generated mountain demo
    log('PHASE 3: Generated mountain - Demo ascent')
    await safeClick('[data-map-id="random"]')
    await sleep(5000)

    // Phase 4: Manual ascent
    log('PHASE 4: Manual ascent - steering')
    await safeClick('#manual')
    await sleep(500)
    await page.keyboard.down('KeyW')
    await page.keyboard.down('KeyA')
    await sleep(2500)
    await page.keyboard.up('KeyA')
    await page.keyboard.down('KeyD')
    await sleep(2500)
    await page.keyboard.up('KeyD')
    await page.keyboard.up('KeyW')
    await sleep(500)

    // Phase 5: Kick turn
    log('PHASE 5: Kick turn')
    await page.keyboard.down('KeyW')
    await sleep(300)
    await page.keyboard.press('KeyK')
    await sleep(2000)
    await page.keyboard.up('KeyW')
    await sleep(500)

    // Phase 6: Downhill
    log('PHASE 6: Downhill mode')
    await page.keyboard.press('KeyX')
    await sleep(1000)
    await page.keyboard.down('KeyW')
    await sleep(2000)
    await page.keyboard.down('KeyA')
    await sleep(1500)
    await page.keyboard.up('KeyA')
    await page.keyboard.down('KeyD')
    await sleep(1500)
    await page.keyboard.up('KeyD')
    await page.keyboard.up('KeyW')
    await sleep(500)

    // Phase 7: Avalanche
    log('PHASE 7: Manual avalanche trigger')
    await page.keyboard.press('KeyV')
    await sleep(5000)

    // Phase 8: Slope overlay
    log('PHASE 8: Slope overlay')
    await page.keyboard.press('KeyO')
    await sleep(2500)
    await page.keyboard.press('KeyO')
    await sleep(500)

    // Phase 9: Risk overlay
    log('PHASE 9: Avalanche likelihood overlay')
    await page.keyboard.press('KeyL')
    await sleep(2500)
    await page.keyboard.press('KeyL')
    await sleep(500)

    // Phase 10: Free camera
    log('PHASE 10: Free camera')
    await page.keyboard.press('KeyC')
    await sleep(1000)
    await page.keyboard.down('KeyW')
    await page.keyboard.down('ShiftLeft')
    await sleep(2000)
    await page.keyboard.up('ShiftLeft')
    await page.keyboard.up('KeyW')
    await page.keyboard.down('KeyE')
    await sleep(1500)
    await page.keyboard.up('KeyE')
    await sleep(1000)
    await page.keyboard.press('Escape')
    await sleep(1000)

    // Phase 11: Real Tour
    log('PHASE 11: Real Tour map (Sudelfeld)')
    await safeClick('#menuButton')
    await sleep(1000)
    await safeClick('#realMode')
    await sleep(8000)

    log('PHASE 11b: Switch to Piramide Vincent')
    await safeClick('#menuButton')
    await sleep(1000)
    const mapRowVisible = await page.isVisible('#menuMapRow').catch(() => false)
    if (mapRowVisible) {
      await page
        .selectOption('#realMap', 'vincent')
        .catch((e) => log(`[warn] vincent: ${e.message.split('\n')[0]}`))
      await sleep(8000)
    } else {
      await closeDialogs()
    }

    log('PHASE 11c: Auto follow + GPX route')
    await closeDialogs()
    await page.keyboard.press('KeyM')
    await sleep(3000)
    await safeClick('#menuButton')
    await sleep(800)
    await safeClick('#route')
    await closeDialogs()
    await sleep(4000)

    // Phase 12: Tutorial
    log('PHASE 12: Tutorial - Learning mode')
    await closeDialogs()
    await safeClick('#tutorialBtn')
    await sleep(3000)
    for (let i = 0; i < 4; i++) {
      const nextBtn = await page.$('#tutNext, #labNext')
      if (nextBtn) {
        const visible = await nextBtn.isVisible().catch(() => false)
        if (visible) await nextBtn.click().catch(() => {})
        await sleep(2500)
      }
    }
    await closeDialogs()
    await sleep(2000)

    // Phase 13: Dev Studio
    log('PHASE 13: Dev Studio - Trees')
    await safeClick('#menuButton')
    await sleep(800)
    await safeClick('#menuDevelopment')
    await sleep(1500)
    await safeClick('[data-open="trees"]')
    await sleep(3000)

    log('PHASE 13b: Dev Studio - Character')
    await closeDialogs()
    await safeClick('#menuButton')
    await sleep(800)
    await safeClick('#menuDevelopment')
    await sleep(1000)
    await safeClick('[data-open="character"]')
    await sleep(3000)

    log('PHASE 13c: Dev Studio - Avalanches lab')
    await closeDialogs()
    await safeClick('#menuButton')
    await sleep(800)
    await safeClick('#menuDevelopment')
    await sleep(1000)
    await safeClick('[data-open="avalanches"]')
    await sleep(2000)
    await safeClick('#labPlay')
    await sleep(4000)

    log('PHASE 13d: Dev Studio - Rock impact lab')
    await closeDialogs()
    await safeClick('#menuButton')
    await sleep(800)
    await safeClick('#menuDevelopment')
    await sleep(1000)
    await safeClick('[data-open="impact"]')
    await sleep(2000)
    await safeClick('#hitPlay')
    await sleep(3000)
    await closeDialogs()
    await sleep(2000)

    // Phase 14: Draw Path
    log('PHASE 14: Draw Path')
    await safeClick('#menuButton')
    await sleep(800)
    await safeClick('#openPath')
    await sleep(4000)
    const canvas = await page.$('canvas')
    if (canvas) {
      const box = await canvas.boundingBox()
      if (box) {
        await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.6)
        await sleep(800)
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4)
        await sleep(800)
        await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.3)
        await sleep(2000)
      }
    }
    await closeDialogs()
    await sleep(2000)

    // Phase 15: Buried Search
    log('PHASE 15: Buried Search')
    await safeClick('#menuButton')
    await sleep(800)
    await safeClick('#openBuriedSearch')
    await sleep(4000)
    await page.keyboard.down('KeyW')
    await sleep(2000)
    await page.keyboard.up('KeyW')
    await page.keyboard.down('KeyA')
    await sleep(1500)
    await page.keyboard.up('KeyA')
    await sleep(2000)
    await safeClick('#bsField2d')
    await sleep(2000)
    await closeDialogs()
    await sleep(2000)

    // Phase 16: Closing
    log('PHASE 16: Closing - generated tour')
    await safeClick('#menuButton')
    await sleep(800)
    await safeClick('#tourMode')
    await sleep(1000)
    await closeDialogs()
    await sleep(3000)
    await page.mouse.move(960, 540)
    await page.mouse.down()
    await page.mouse.move(1200, 500, { steps: 20 })
    await page.mouse.up()
    await sleep(4000)

    log('PHASE DONE')
  } catch (err) {
    log(`[error] ${err.message}`)
  } finally {
    clearInterval(focusInterval)
    // Disconnect Playwright (don't close the browser)
    await browser.close().catch(() => {})

    log('Stopping ffmpeg...')
    try {
      ffmpegProc.stdin.write('q')
    } catch {}
    await sleep(3000)
    try {
      ffmpegProc.kill('SIGINT')
    } catch {}
    await sleep(2000)

    // Close Chrome
    log('Closing Chrome...')
    try {
      execSync('pkill -f "remote-debugging-port=9222" 2>/dev/null || true')
    } catch {}

    log(`=== Trailer saved to: ${OUTPUT} ===`)
    log('DONE')
  }
}

main().catch((err) => {
  log(`FATAL: ${err.message}`)
  process.exit(1)
})
