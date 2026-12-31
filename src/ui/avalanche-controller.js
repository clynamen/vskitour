// @ts-check
// Avalanche trigger, remote peer slide replay, skier catch/release, fall impact
// reporting, snow-volume HUD, and burial dialog controller.
import * as T from 'three'
import { t as tr } from '../i18n/i18n.js'
import { startFall } from '../sim/avalanche-sim.js'
import { fallLine } from '../sim/descent.js'
import { sanitizeFx } from '../sim/multiplayer-fx.js'
import { $, dialog$, output$, select$ } from './dom.js'

/** @typedef {import('../sim/session.js').ImpactContact} ImpactContact */
/** @typedef {import('../sim/session.js').TourTerrain} TourTerrain */
/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */
/** @typedef {import('./facade-types.js').SlideFXFacade} SlideFXFacade */
/** @typedef {import('./facade-types.js').StrideFacade} StrideFacade */
/** @typedef {import('./facade-types.js').EffectsFacade} EffectsFacade */
/** @typedef {import('./facade-types.js').FeetFacade} FeetFacade */

/** @param {number} v */
function volumeText(v) {
  return `${v < 1 ? v.toFixed(2) : v.toFixed(1)} m³`
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} deps.session
 * @param {SnowFacade} deps.snow terrain/renderer facade
 * @param {SlideFXFacade} deps.slideFX avalanche render facade
 * @param {StrideFacade} deps.stride skier rig
 * @param {EffectsFacade} deps.effects
 * @param {FeetFacade} deps.feet skier feet position (Three.Vector3)
 * @param {{matches: boolean}} deps.compact
 * @param {import('./controls.js').DriveController} deps.drive
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} deps.telemetry
 * @param {ReturnType<typeof import('./multiplayer.js').createMultiplayer>} deps.multiplayer
 * @param {ReturnType<typeof import('./risk-ui.js').createRiskUI>} deps.riskUI
 * @param {ReturnType<typeof import('./skier-controller.js').createSkierController>} deps.skier
 * @param {ReturnType<typeof import('./hud-panel.js').createHudPanel>} deps.hud
 * @param {() => ReturnType<typeof import('./lazy-features.js').createLazyTutorial> | null} deps.getTutorial
 * @param {(next: TourTerrain | null) => void} deps.startWorld
 */
export function createAvalancheController({
  session: s,
  snow,
  slideFX,
  stride,
  effects,
  feet,
  compact,
  drive,
  telemetry,
  multiplayer,
  riskUI,
  skier,
  hud,
  getTutorial,
  startWorld,
}) {
  /**
   * @param {number} x
   * @param {number} z
   * @param {number} inward inward speed (m/s)
   */
  function fallContact(x, z, inward) {
    // Part of the velocity lost against a tree or boulder drives the tumble.
    const hit = s.caught?.impact
    const speed = hit ? Math.hypot(inward, 0.4 * hit.kickX, 0.4 * hit.kickZ) : inward
    s.update({ impactContact: { x, z, speed, kind: 'Fall' } })
  }

  /** @param {ImpactContact} contact */
  function reportImpact(contact) {
    const result = riskUI.sampleImpact(contact)
    if (!result) return
    const badge = $('impactNote')
    badge.textContent =
      contact.kind +
      ' · ' +
      contact.speed.toFixed(1) +
      ' m/s · ' +
      result.label +
      tr('status.releaseChance') +
      (result.automatic ? '' : tr('status.autoOff'))
    badge.hidden = false
    s.update({ impactTimer: 3 })
  }

  /**
   * @param {any} event fall start state from startFall (render-owned)
   * @param {any} [impact] obstacle impact motion, when the fall began on a hit
   */
  function catchSkier(event, impact) {
    if (impact) s.update({ impactContact: null })
    skier.finishJump()
    if (s.follower) {
      skier.stopFollowing()
    }
    skier.cancelKick()
    s.update({ pivot: null, slip: null, caught: startFall(event) })
    s.updateCaught({
      yaw: event.yaw || 0,
      pitch: (s.degrees * Math.PI) / 180,
      side: s.downhill ? Math.sign(s.run.angle) || 1 : Math.sign(s.face) || 1,
      distance: 0,
      impact,
    })
    const heading = (s.run.yaw || 0) + s.run.angle
    const speed = s.downhill ? s.run.speed : 0
    const sweep = 2 + event.strength * 4
    s.updateCaught({
      body: stride.ragdoll(
        impact || {
          kickX: speed * Math.sin(heading) - sweep * Math.sin(s.caught.yaw),
          kickZ: speed * Math.cos(heading) - sweep * Math.cos(s.caught.yaw),
          spin: s.caught.side * sweep * 0.45,
        },
        impact ? fallContact : null,
        snow,
      ),
    })
    effects.reset(false)
    drive.clear()
    if (s.downhill) {
      s.updateRun({ speed: 0, stroke: 0 })
      s.clearRunPresentation()
      s.update({ stopped: s.manual })
      $('speed').textContent = '0'
    }
    hud.lockMovement(true)
    if (!impact) {
      telemetry.track('avalanche_caught', { name: event.name, dist: Math.round(event.dist) })
    }
    $('event').textContent = tr('status.caught', { name: event.name, dist: Math.round(event.dist) })
  }

  function releaseSkier() {
    if (!s.caught) return
    s.update({ caught: null })
    effects.reset(s.downhill)
    hud.updatePanel()
    hud.lockMovement(false)
  }

  function updateSnowReport() {
    const depth = `${snow.ledger.thickness(feet.x - snow.offset.x, feet.z - snow.offset.y).toFixed(2)} m`
    if (output$('snowDepth').value !== depth) output$('snowDepth').value = depth
    const piste = !!s.tour && s.terrainSlope?.pisteYaw !== undefined
    if ($('onPiste').hidden === piste) $('onPiste').hidden = !piste
    const view = $('snowReport')
    view.hidden = !s.slideReport || s.gameOver || performance.now() > s.reportUntil
    if (view.hidden) return
    const { stats, coverage } = s.slideReport
    for (const key of ['released', 'entrained', 'moving', 'deposited']) {
      const label = volumeText(stats[key])
      if ($(key).textContent !== label) $(key).textContent = label
    }
    $('coverage').hidden = !coverage
    if (coverage) {
      const label =
        (s.reportUntil === Infinity ? tr('snow.covered') : tr('snow.coveredRest')) +
        ' · ' +
        Math.round(coverage.fraction * 100) +
        '%'
      if ($('coverage').textContent !== label) $('coverage').textContent = label
      $('coverage').style.setProperty('--level', `${coverage.fraction * 100}%`)
    }
  }

  function clearEvent() {
    $('impactNote').hidden = true
    s.update({ impactTimer: 0, slideReport: null, slideFocus: null })
    releaseSkier()
    slideFX.stop()
    $('event').hidden = true
    $('release').style.removeProperty('--elapsed')
    s.update({ notice: 0 })
  }

  function endRun() {
    const tutorial = getTutorial()
    if (tutorial?.active) {
      tutorial.onBurial(s.slideReport.coverage)
      clearEvent()
      return
    }
    s.setGameOver(true)
    if (document.body.classList.contains('scenic') && !compact.matches) $('view').click()
    drive.clear()
    const { stats, name, coverage } = s.slideReport
    $('burialInfo').textContent = tr('burial.deposited', { name, vol: volumeText(stats.deposited) })
    $('burialDepth').textContent = tr('burial.depth', { cm: Math.round(coverage.clearance * 100) })
    telemetry.track('burial', {
      name,
      deposited: Number(stats.deposited.toFixed(1)),
      clearance_cm: Math.round(coverage.clearance * 100),
    })
    telemetry.flush()
    dialog$('burialDialog').showModal()
  }

  // Avalanches released by other players: replay the same seeded slide so
  // every client sees the release, and announce it in the event line.
  /**
   * @param {any} fx remote effect message
   * @param {any} r remote peer roster entry
   */
  function remoteFx(fx, r) {
    if (!fx || fx.k !== 'slide' || !s.tour || s.tour.tutorial) return
    const origin = new T.Vector3(fx.x + snow.offset.x, 0, fx.z + snow.offset.y)
    const slide = slideFX.trigger(fx.deg, origin, fx.yaw, {
      scenario: fx.scenario,
      kind: fx.kind,
      terrain: true,
      wind: fx.wind || riskUI.wind,
      seed: fx.seed,
    })
    if (!slide) return
    // Same catch/burial bookkeeping as a local release, so the slide can
    // catch and bury the local skier exactly like a local one.
    s.update({
      slideFocus: { x: fx.x, z: fx.z },
      slideReport: { stats: slide.stats, name: slide.name },
      reportUntil: Infinity,
      notice: 2.5,
    })
    $('event').textContent = tr('status.multiSlide', {
      name: r?.name || '?',
      dist: Math.round(slide.dist),
    })
    $('event').hidden = false
  }

  /**
   * @param {string} kind slide kind ('slab' | 'loose')
   * @param {boolean} [manualTrigger] user-triggered release
   * @param {any} [assessment] risk assessment when auto-released
   * @param {any} [remote] remote-trigger target when replaying a peer slide
   * @param {ImpactContact | null} [contact] fall/landing impact that caused it
   */
  function triggerSlide(
    kind,
    manualTrigger = true,
    assessment = null,
    remote = null,
    contact = null,
  ) {
    // Let an existing fall continue until the new slide actually reaches it.
    if (!contact) clearEvent()
    const isRemote = !!remote?.target
    const releaseAngle = isRemote ? remote.target.angle : contact ? assessment.angle : s.degrees
    const origin = isRemote
      ? new T.Vector3(remote.target.x + snow.offset.x, 0, remote.target.z + snow.offset.y)
      : contact
        ? new T.Vector3(contact.x, 0, contact.z)
        : feet
    const yaw = isRemote
      ? fallLine(remote.target.slope)
      : s.tour
        ? fallLine(assessment?.slope ?? s.terrainSlope)
        : 0
    const wind = riskUI.wind
    const scenario = riskUI.scenario
    const fx = sanitizeFx({
      k: 'slide',
      deg: releaseAngle,
      x: origin.x - snow.offset.x,
      z: origin.z - snow.offset.y,
      yaw,
      kind,
      scenario,
      seed: Math.floor(Math.random() * 4294967296),
      wind: [wind?.[0] ?? 0, wind?.[1] ?? 0],
    })
    if (!fx) return
    const canonicalOrigin = new T.Vector3(fx.x + snow.offset.x, 0, fx.z + snow.offset.y)
    const options = {
      scenario: fx.scenario,
      kind: fx.kind,
      terrain: !!s.tour,
      wind: fx.wind,
      seed: fx.seed,
    }
    const slide = slideFX.trigger(fx.deg, canonicalOrigin, fx.yaw, options)
    if (slide) {
      s.update({
        slideFocus: isRemote ? { x: remote.target.x, z: remote.target.z } : null,
      })
      telemetry.track('avalanche', {
        kind: slide.kind,
        manual: manualTrigger,
        remote: isRemote,
        scenario,
        degrees: Math.round(releaseAngle),
        runout: Math.round(slide.dist),
      })
      // Snapshot before the first parcel cuts the bed. The inspector owns its
      // own ledger, simulation clock and scene, independent of the paused game.
      s.update({
        lastRelease: {
          tour: s.tour,
          degrees: fx.deg,
          feet: canonicalOrigin.clone(),
          offset: snow.offset.clone(),
          yaw: fx.yaw,
          options,
          bed: new Map(snow.ledger.bed),
          path: [],
        },
      })
      // Reset playback without replacing either mode's saved preference.
      hud.setPlayback(1)
      s.update({
        slideReport: { stats: slide.stats, name: slide.name },
        reportUntil: Infinity,
      })
      if (!s.running) $('play').click()
      // Share every release with other players, automatic ones included:
      // the same seed replays the slide on their clients. Remote replays
      // call slideFX directly (not triggerSlide), so there is no echo loop.
      if (!s.tour?.tutorial) {
        multiplayer.sendFx(fx)
      }
    }
    s.update({ notice: slide ? 0 : 1.9 })
    const cause = assessment ?? riskUI.sampleRiskAtSkis()
    const reason =
      slide && cause.dominant ? ` · ${Math.round(releaseAngle)}° ${cause.dominant}` : ''
    const prefix =
      (contact ? `${contact.kind} · ` : '') +
      (isRemote ? tr('status.remoteTrigger', { dist: Math.round(remote.target.dist) }) : '')
    $('event').textContent = slide
      ? prefix + slide.name + ' · ' + Math.round(slide.dist) + tr('status.runout') + reason
      : tr('status.tooShallow')
    $('event').hidden = false
  }

  dialog$('burialDialog').oncancel = (e) => e.preventDefault()
  $('retry').onclick = () => {
    dialog$('burialDialog').close()
    s.setGameOver(false)
    startWorld(s.tour)
  }
  $('release').onclick = () => triggerSlide(select$('releaseKind').value)

  return {
    fallContact,
    reportImpact,
    catchSkier,
    releaseSkier,
    updateSnowReport,
    endRun,
    clearEvent,
    remoteFx,
    triggerSlide,
  }
}
