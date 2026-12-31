// @ts-check
import { t as tr } from '../i18n/i18n.js'
import { loadMap, maps } from '../render/real.js'
import { nextFrame } from './loading.js'

/** @typedef {import('../sim/session.js').TourTerrain} TourTerrain */

// Map downloads are shared with Studio. Supersede the selection without
// aborting the shared fetch or letting stale callbacks change the HUD.
export function createWorldSelection({
  session,
  loader,
  applyWorld,
  selector,
  realModeEl,
  mapStatusEl,
  load = loadMap,
}) {
  let pending = null

  function cancelSelection() {
    pending = null
    realModeEl.disabled = false
    mapStatusEl.hidden = true
  }

  /**
   * @param {TourTerrain | null} next
   * @param {{ syncRoom?: boolean }} [options] forwarded to applyWorld (a search
   *   restore passes `syncRoom: false` and rejoins the room itself, once)
   */
  function startWorld(next, options) {
    cancelSelection()
    if (next?.real) selector.value = next.id
    applyWorld(next, options)
  }

  async function selectReal(boot = false) {
    const map = maps.find((m) => m.id === selector.value)
    const request = Symbol()
    pending = request
    mapStatusEl.hidden = false
    if (!map) {
      pending = null
      realModeEl.disabled = false
      mapStatusEl.textContent = tr('status.mapUnavailable')
      return
    }
    mapStatusEl.textContent = tr('status.loadingTerrain')
    realModeEl.disabled = true
    try {
      const loaded = await load(map, (p) => {
        if (pending !== request) return
        if (boot) {
          if (p.stage === 'download') {
            loader.setLoad(
              35 + p.fraction * 46,
              tr('status.downloading', { name: map.short || 'real' }),
            )
          } else if (p.stage === 'terrain') loader.setLoad(76, tr('load.status.processing'))
          else if (p.stage === 'horizon') loader.setLoad(81, tr('load.status.horizon'))
        } else {
          mapStatusEl.textContent = tr('status.loadingTerrainPct', {
            pct: Math.round(p.fraction * 100),
          })
        }
      })
      if (pending !== request) return
      if (boot) {
        loader.setLoad(85, tr('load.status.mountains'))
        await nextFrame()
        if (pending !== request) return
      }
      applyWorld(loaded)
      if (boot) loader.setLoad(93, tr('load.status.tutorial'))
      mapStatusEl.hidden = true
    } catch (error) {
      if (pending !== request) return
      console.error(error)
      if (session.tour?.real) selector.value = session.tour.id
      mapStatusEl.textContent = tr('status.mapUnavailable')
    } finally {
      if (pending === request) {
        pending = null
        realModeEl.disabled = false
      }
    }
  }

  return { startWorld, selectReal, cancelSelection }
}
