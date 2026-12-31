// @ts-check
import { t as tr } from '../i18n/i18n.js'
import { currentViewYaw } from '../sim/slope.js'
import { $ } from './dom.js'

/**
 * @param {object} app
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} app.session
 * @param {{updateMatrixWorld: () => void}} app.camera
 * @param {ReturnType<typeof import('../render/terrain.js').landscape>} app.snow
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} app.telemetry
 * @param {ReturnType<typeof import('./hud-panel.js').createHudPanel>} app.hud
 * @param {MediaQueryList} app.compact
 * @param {typeof import('./minimap.js').locate} app.locate
 */
export function createArrivalTracker({
  session: s,
  camera,
  snow,
  telemetry,
  hud,
  compact,
  locate,
}) {
  return function updateArrival(event) {
    camera.updateMatrixWorld()
    // Minimap arrow bearing (radians clockwise from north) of the skier's
    // facing, so the arrow rotates with in-place steering and sweeps through
    // kick turns. Downhill and slides keep the travel-direction arrow, which
    // already matches the ski direction there.
    const bearing = s.turn
      ? -currentViewYaw(s) // minimap bearing negates the canonical view yaw
      : s.downhill || s.caught || s.slip !== null
        ? null
        : (s.face * Math.PI) / 2
    const arrived = locate(
      s.tour,
      -snow.offset.x,
      -snow.offset.y,
      s.tour.sample(-snow.offset.x, -snow.offset.y),
      camera,
      bearing,
    )
    s.update({ arrived })
    if (s.arrived && !s.arrivedTracked) {
      s.update({ arrivedTracked: true })
      telemetry.track('goal_reached', {
        world: s.worldTag,
        distance: Number(s.distance.toFixed(1)),
        vertical: Number(s.vertical.toFixed(1)),
      })
      telemetry.flush()
    }
    if (event) $('peakMarker').hidden = true
    if (s.arrived && !s.downhill && !s.caught) {
      hud.note(
        (s.tour.real ? tr('status.gpxFinish') : tr('status.summit')) +
          (compact.matches ? tr('status.reachedTap') : tr('status.reachedX')),
      )
    }
  }
}
