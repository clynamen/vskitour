// @ts-check
// Startup loading screen progress, error display, and Start-button gating.
import { t as tr } from '../i18n/i18n.js'
import { $, button$, input$ } from './dom.js'

/** @returns {Promise<void>} */
export const nextFrame = () =>
  new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (!done) {
        done = true
        resolve()
      }
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(finish)
    setTimeout(finish, 60)
  })

const MODE_BUTTONS = [
  { id: 'loadStartTour', mode: 'tour' },
  { id: 'loadLearning', mode: 'learning' },
  { id: 'loadBuriedSearch', mode: 'buriedSearch' },
  { id: 'loadDrawPath', mode: 'drawPath' },
]

export function createLoader() {
  let loadProgress = 5
  let waitingToStart = !!$('loading')
  let loadReady = false
  /** @type {((mode: string) => void) | null} */
  let modeHandler = null
  let modesBound = false
  const ackBox = input$('loadAckBox')

  // PWA install: beforeinstallprompt fires once the manifest and service
  // worker make the app installable. The service worker registers on window
  // load, while createLoader() runs during module evaluation, so this
  // listener is always in place before the event can fire. The button stays
  // hidden unless an install is actually offered, and hides again once the
  // prompt is consumed, the app is installed, or it runs standalone (iOS
  // Safari never fires the event, so the button simply never appears there).
  const installBtn = button$('loadInstall')
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    /** @type {any} */ (navigator).standalone === true // iOS Safari extension, not in the DOM lib
  let deferredInstall = null
  if (installBtn && !standalone) {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault()
      // Non-standard PWA event (not in the DOM lib); kept as any so prompt()
      // and userChoice stay reachable. Fires only in Chromium browsers.
      deferredInstall = /** @type {any} */ (e)
      installBtn.hidden = false
    })
    installBtn.addEventListener('click', async () => {
      if (!deferredInstall) return
      const prompt = deferredInstall
      deferredInstall = null
      installBtn.hidden = true
      prompt.prompt()
      await prompt.userChoice
    })
    window.addEventListener('appinstalled', () => {
      deferredInstall = null
      installBtn.hidden = true
    })
  }

  function syncStartButtons() {
    const needsAck = !!ackBox && !ackBox.checked
    for (const { id } of MODE_BUTTONS) {
      const btn = button$(id)
      if (!btn) continue
      btn.disabled = !loadReady || needsAck
    }
  }
  ackBox?.addEventListener('change', syncStartButtons)

  /**
   * @param {number} pct
   * @param {string} [status]
   */
  function setLoad(pct, status) {
    loadProgress = Math.max(loadProgress, Math.min(100, pct))
    const fill = $('loadFill'),
      label = $('loadStatus'),
      num = $('loadPct'),
      track = $('loadTrack')
    if (fill) fill.style.width = loadProgress.toFixed(1) + '%'
    if (track) track.setAttribute('aria-valuenow', String(Math.round(loadProgress)))
    if (num) num.textContent = Math.round(loadProgress) + '%'
    if (status && label) label.textContent = status
  }

  /** @param {any} err */
  function showLoadError(err) {
    if (window.__showLoadError) window.__showLoadError(err)
  }

  /** @param {any} e */
  const onBootError = (e) => showLoadError(e.error || e.reason || e.message)
  window.addEventListener('error', onBootError)
  window.addEventListener('unhandledrejection', onBootError)

  function dismissLoad() {
    if (!waitingToStart) return
    waitingToStart = false
    window.__stopLoadNotices?.()
    const el = $('loading')
    if (el) {
      el.classList.add('done')
      el.addEventListener('transitionend', () => el.remove(), { once: true })
      setTimeout(() => el.remove(), 700)
    }
  }

  /** @param {(mode: string) => void} [onMode] */
  function finishLoad(onMode) {
    window.removeEventListener('error', onBootError)
    window.removeEventListener('unhandledrejection', onBootError)
    setLoad(100, tr('load.status.ready'))
    loadReady = true
    // The acknowledgement and telemetry checkboxes appear only now that
    // loading has finished (they start hidden in index.html).
    for (const box of [ackBox, input$('loadTelemetryBox')]) {
      const label = /** @type {HTMLElement | null} */ (box?.closest?.('label'))
      if (label) label.hidden = false
    }
    modeHandler = onMode
    const firstBtn = button$(MODE_BUTTONS[0].id)
    if (!firstBtn) {
      dismissLoad()
      onMode?.('tour')
      return
    }
    syncStartButtons()
    if (!firstBtn.disabled && document.activeElement !== $('playerName')) firstBtn.focus?.()
    if (!modesBound) {
      modesBound = true
      for (const { id, mode } of MODE_BUTTONS) {
        const btn = button$(id)
        if (!btn) continue
        btn.addEventListener('click', () => {
          if (btn.disabled) return
          dismissLoad()
          modeHandler?.(mode)
        })
      }
    }
  }

  return {
    setLoad,
    showLoadError,
    dismissLoad,
    finishLoad,
    get waitingToStart() {
      return waitingToStart
    },
  }
}
