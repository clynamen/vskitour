// @ts-check
// Startup-only menu and dialog wiring, kept out of the runtime composition root.

import { $ } from './dom.js'
import { initLegalAndTelemetryUI } from './legal-ui.js'
import { createMapSelect } from './map-select.js'

/**
 * Bind menus that are needed during application startup.
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} telemetry
 * @param {ReturnType<typeof import('./perf-harness.js').createPerfHarness>} perf
 * @param {ReturnType<typeof import('./world-controller.js').createWorldController>} world
 * @returns {ReturnType<typeof createMapSelect>} the map picker used by the loading screen
 */
export function bindStartupMenus(telemetry, perf, world) {
  const devMenu = /** @type {HTMLDialogElement} */ ($('devMenu'))
  devMenu.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return
    const btn = e.target.closest('[data-open]')
    if (btn instanceof HTMLElement) telemetry.track('dev_scene', { scene: btn.dataset.open })
  })
  $('perfToggle').onclick = () => {
    perf.setActive(!perf.active)
    $('perfToggle').setAttribute('aria-pressed', String(perf.active))
    devMenu.close()
  }

  initLegalAndTelemetryUI(telemetry)

  // Start Tour shows a map picker with snapshot icons before entering the world.
  const mapSelect = createMapSelect({
    onSelect: (id) => {
      if (id === 'random') {
        world.newPeak()
      } else {
        const realMap = /** @type {HTMLSelectElement} */ ($('realMap'))
        realMap.value = id
        world.selectReal(false)
      }
    },
  })

  return mapSelect
}
