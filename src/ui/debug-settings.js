// @ts-check
// Debug settings panel (Menu → Settings → Debug).
// Wires UI controls to the graphics runtime’s debug state for live visual testing.
// Session-only: states are not persisted across reloads.
import { debugDefaults } from '../sim/debug-state.js'
import { $, input$ } from './dom.js'

/**
 * @param {object} deps
 * @param {ReturnType<typeof import("../sim/debug-state.js").createDebugState>} deps.debugState
 * @param {() => any} deps.getStride late-bound skier rig (render facade)
 * @param {() => any} deps.getEffects late-bound powder facade (render facade)
 */
export function createDebugSettings({ debugState, getStride, getEffects }) {
  const skiColorBtn = $('debugSkiColor')
  const allColorBtn = $('debugAllColor')
  const visibleBtn = $('debugVisible')
  const skiSinkSlider = input$('debugSkiSink')
  const skiSinkValue = $('debugSkiSinkValue')
  const powderBtn = $('debugPowder')
  const shadowsBtn = $('debugShadows')
  const resetBtn = $('debugReset')

  if (!skiColorBtn || !skiSinkSlider || !powderBtn || !shadowsBtn || !resetBtn) return

  // --- Ski debug color toggle ---
  function applySkiColor() {
    const on = skiColorBtn.getAttribute('aria-checked') === 'true'
    debugState.skiDebugColor = on
    getStride()?.setDebugColor(on)
  }
  skiColorBtn.addEventListener('click', () => {
    skiColorBtn.setAttribute(
      'aria-checked',
      String(skiColorBtn.getAttribute('aria-checked') !== 'true'),
    )
    applySkiColor()
  })

  // --- All-parts debug color toggle ---
  function applyAllColor() {
    if (!allColorBtn) return
    const on = allColorBtn.getAttribute('aria-checked') === 'true'
    debugState.allDebugColor = on
    getStride()?.setAllDebugColor(on)
  }
  allColorBtn?.addEventListener('click', () => {
    allColorBtn.setAttribute(
      'aria-checked',
      String(allColorBtn.getAttribute('aria-checked') !== 'true'),
    )
    applyAllColor()
  })

  // --- Skier visibility toggle ---
  function applyVisible() {
    if (!visibleBtn) return
    const on = visibleBtn.getAttribute('aria-checked') === 'true'
    debugState.skierVisible = on
    getStride()?.setVisible(on)
  }
  visibleBtn?.addEventListener('click', () => {
    visibleBtn.setAttribute(
      'aria-checked',
      String(visibleBtn.getAttribute('aria-checked') !== 'true'),
    )
    applyVisible()
  })

  // --- Ski sink slider ---
  function applySkiSink() {
    const value = Number.parseFloat(skiSinkSlider.value)
    debugState.skiSink = value
    if (skiSinkValue) skiSinkValue.textContent = value.toFixed(3)
  }
  skiSinkSlider.addEventListener('input', applySkiSink)

  // --- Powder toggle ---
  function applyPowder() {
    const on = powderBtn.getAttribute('aria-checked') === 'true'
    debugState.powderEnabled = on
    if (!on) getEffects()?.reset(false)
  }
  powderBtn.addEventListener('click', () => {
    powderBtn.setAttribute(
      'aria-checked',
      String(powderBtn.getAttribute('aria-checked') !== 'true'),
    )
    applyPowder()
  })

  // --- Skier shadows toggle ---
  function applyShadows() {
    const on = shadowsBtn.getAttribute('aria-checked') === 'true'
    debugState.skierShadows = on
    getStride()?.setShadows(on)
  }
  shadowsBtn.addEventListener('click', () => {
    shadowsBtn.setAttribute(
      'aria-checked',
      String(shadowsBtn.getAttribute('aria-checked') !== 'true'),
    )
    applyShadows()
  })

  // --- Reset button ---
  resetBtn.addEventListener('click', () => {
    Object.assign(debugState, debugDefaults)
    skiColorBtn.setAttribute('aria-checked', 'false')
    allColorBtn?.setAttribute('aria-checked', 'false')
    visibleBtn?.setAttribute('aria-checked', 'true')
    skiSinkSlider.value = '0.028'
    if (skiSinkValue) skiSinkValue.textContent = '0.028'
    powderBtn.setAttribute('aria-checked', 'true')
    shadowsBtn.setAttribute('aria-checked', 'true')
    applySkiColor()
    applyAllColor()
    applyVisible()
    applySkiSink()
    applyPowder()
    applyShadows()
  })

  // Apply initial state from debugState (in case of HMR or re-creation).
  skiColorBtn.setAttribute('aria-checked', String(debugState.skiDebugColor))
  allColorBtn?.setAttribute('aria-checked', String(debugState.allDebugColor))
  visibleBtn?.setAttribute('aria-checked', String(debugState.skierVisible))
  skiSinkSlider.value = String(debugState.skiSink)
  if (skiSinkValue) skiSinkValue.textContent = debugState.skiSink.toFixed(3)
  powderBtn.setAttribute('aria-checked', String(debugState.powderEnabled))
  shadowsBtn.setAttribute('aria-checked', String(debugState.skierShadows))
}
