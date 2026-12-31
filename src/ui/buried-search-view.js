// @ts-check
import { onLanguageChange, t as tr } from '../i18n/i18n.js'
import { SEARCH_DURATION } from '../sim/buried-search.js'
import { formatRange } from '../sim/lvs.js'
import { $, dialog$, input$ } from './dom.js'

/** @typedef {import('../sim/buried-search.js').FieldView} FieldView */
/** @typedef {import('../sim/lvs.js').LvsReading} LvsReading */
/** @typedef {ReturnType<typeof import('../sim/buried-search.js').createBuriedSearch>} SearchRound */

/** Format seconds as m:ss for the clock. @param {number} seconds */
function clockText(seconds) {
  const total = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const fieldButtons = /** @type {[string, FieldView][]} */ ([
  ['bsFieldOff', 'off'],
  ['bsField2d', '2d'],
  ['bsFieldIso', 'iso'],
  ['bsField3d', '3d'],
])

/**
 * @param {object} actions
 * @param {() => void} actions.mark
 * @param {() => void} actions.exit
 * @param {(sameSeed: boolean) => void} actions.retry
 * @param {() => void} actions.toggleSound
 * @param {(view: FieldView) => void} actions.selectField
 */
export function createBuriedSearchView(actions) {
  let hintTimer = 0
  let lastDownhill = null
  /** @type {SearchRound | null} */
  let round = null

  function syncSoundButton(soundOn) {
    $('bsSound').setAttribute('aria-checked', String(soundOn))
  }

  /** @param {boolean} show */
  function showHud(show) {
    $('buriedSearch').hidden = !show
    document.body.classList.toggle('buried-search', show)
  }

  /** Avalanche size for the next spawned scenario, from the HUD slider.
   *  Read at spawn time only — moving the slider mid-round does not alter
   *  the current round; it applies to the next "New scenario" spawn. */
  function currentSize() {
    const value = Number.parseFloat(input$('bsSize').value)
    return Number.isFinite(value) ? Math.min(4, Math.max(0.5, value)) : 3
  }

  function syncSizeOutput() {
    $('bsSizeVal').textContent = `${currentSize().toFixed(1)}×`
  }

  /**
   * @param {string} text
   * @param {number} [seconds]
   */
  function setHint(text, seconds = 0) {
    $('bsHint').textContent = text
    hintTimer = seconds
  }

  function updateFieldButtons() {
    const view = round?.field ?? 'off'
    $('bsFieldOff').setAttribute('aria-pressed', String(view === 'off'))
    $('bsField2d').setAttribute('aria-pressed', String(view === '2d'))
    $('bsFieldIso').setAttribute('aria-pressed', String(view === 'iso'))
    $('bsField3d').setAttribute('aria-pressed', String(view === '3d'))
    $('bsAssisted').hidden = !round?.assisted
  }

  function updateClock() {
    const remaining = round.remaining()
    $('bsClock').textContent = clockText(remaining)
    $('bsTimer').style.setProperty('--left', String(remaining / SEARCH_DURATION))
    $('bsTimer').classList.toggle('low', remaining <= 60)
  }

  /** @param {LvsReading} reading */
  function updateLcd(reading) {
    const arrow = $('bsArrow')
    const rangeEl = $('bsRange')
    if (!reading.active) {
      arrow.classList.add('off')
      if (rangeEl.textContent !== '--') rangeEl.textContent = '--'
      $('bsMode').textContent = tr('bs.noSignal')
      return
    }
    const text = formatRange(reading.range, reading.fine)
    if (rangeEl.textContent !== text) rangeEl.textContent = text
    $('bsMode').textContent = tr('bs.search')
    if (reading.arrow && !reading.fine) {
      arrow.classList.remove('off')
      const angle = Math.atan2(reading.arrow.x, reading.arrow.y)
      arrow.style.transform = `rotate(${angle}rad)`
    } else {
      arrow.classList.add('off')
      arrow.style.transform = ''
    }
  }

  function show(nextRound, soundOn) {
    round = nextRound
    showHud(true)
    setTab('search')
    updateFieldButtons()
    updateClock()
    syncSoundButton(soundOn)
    setHint(tr('bs.hint'), 6)
  }

  function closeResult() {
    dialog$('buriedDialog').close()
  }

  function hide() {
    round = null
    showHud(false)
    closeResult()
  }

  function showResult() {
    if (!round) return
    const found = round.phase === 'found'
    $('bsResultTitle').textContent = found ? tr('bs.found') : tr('bs.timeUp')
    const parts = [tr('bs.elapsed', { time: clockText(round.elapsed()) })]
    if (found && round.finalError !== null) {
      parts.push(tr('bs.markError', { m: round.finalError.toFixed(2) }))
    }
    $('bsResultInfo').textContent = parts.join(' · ')
    $('bsResultAssist').textContent = round.assisted ? tr('bs.assisted') : tr('bs.unassisted')
    dialog$('buriedDialog').showModal()
  }

  function tick(seconds, downhill) {
    // Kick turns are an ascent maneuver: mirror the normal kick button's
    // visibility when the ski mode changes mid-search.
    if (downhill !== lastDownhill) {
      lastDownhill = downhill
      $('bsKick').hidden = downhill
    }
    if (hintTimer > 0) {
      hintTimer -= seconds
      if (hintTimer <= 0) setHint('')
    }
  }

  // Phone window selector (compact layouts only — the tab bar stays hidden on
  // desktop, where all panels remain visible): switches the search HUD between
  // its Search and Field panels via data-bs-tab on #buriedSearch (see
  // mobile.css). The Search tab shows the LVS device and the countdown timer
  // together; the Field tab shows the field/scenario column. Every round starts
  // on the Search tab.
  /** @param {string} name 'search' | 'field' */
  function setTab(name) {
    $('buriedSearch').dataset.bsTab = name
    $('bsTabSearch').setAttribute('aria-pressed', String(name === 'search'))
    $('bsTabField').setAttribute('aria-pressed', String(name === 'field'))
  }

  const unbind = []
  function bind(id, handler) {
    const button = $(id)
    button.onclick = handler
    unbind.push(() => {
      if (button.onclick === handler) button.onclick = null
    })
  }
  bind('bsTabSearch', () => setTab('search'))
  bind('bsTabField', () => setTab('field'))
  bind('bsMark', actions.mark)
  bind('bsExit', actions.exit)
  bind('bsSound', actions.toggleSound)
  for (const [id, view] of fieldButtons) {
    bind(id, () => {
      actions.selectField(view)
      updateFieldButtons()
    })
  }
  bind('bsRetry', () => actions.retry(true))
  bind('bsNew', () => actions.retry(false))
  bind('bsReturn', actions.exit)
  bind('bsKick', () => $('kick').click())
  const dialog = dialog$('buriedDialog')
  const preventCancel = (e) => e.preventDefault()
  dialog.oncancel = preventCancel
  const size = input$('bsSize')
  size.addEventListener('input', syncSizeOutput)
  bind('bsNewScenario', () => {
    if (round) actions.retry(false)
  })
  syncSizeOutput()

  const offLanguageChange = onLanguageChange(() => {
    if (!round) return
    updateFieldButtons()
    updateClock()
  })

  return {
    show,
    hide,
    tick,
    currentSize,
    updateClock,
    updateLcd,
    syncSoundButton,
    showResult,
    closeResult,
    showMiss() {
      setHint(tr('bs.miss'), 2.5)
    },
    dispose() {
      offLanguageChange()
      for (const remove of unbind) remove()
      size.removeEventListener('input', syncSizeOutput)
      if (dialog.oncancel === preventCancel) dialog.oncancel = null
    },
  }
}
