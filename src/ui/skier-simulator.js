// @ts-check
// Per-substep gameplay simulation: resolves input, dispatches the active
// skier kinematic state, updates tracks, and steps avalanche/surface interaction.
import * as T from 'three'
import { t as tr } from '../i18n/i18n.js'
import { burial, intersectsSlide } from '../sim/avalanche-sim.js'
import { contactPitch, projectGlide, skiLine } from '../sim/descent.js'
import { sampleKick } from '../sim/kickturn.js'
import { GRADE_PENALTY, motion, SPRINT_MULTIPLIER, STRIDE_SPEED } from '../sim/slope.js'
import { $ } from './dom.js'

/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */
/** @typedef {import('./facade-types.js').SlideFXFacade} SlideFXFacade */
/** @typedef {import('./facade-types.js').StrideFacade} StrideFacade */
/** @typedef {import('./facade-types.js').EffectsFacade} EffectsFacade */
/** @typedef {import('./facade-types.js').FeetFacade} FeetFacade */
/** @typedef {import('./facade-types.js').SkierFacade} SkierFacade */
/** @typedef {import('./facade-types.js').RiskUIFacade} RiskUIFacade */
/** @typedef {import('./facade-types.js').AvalanchesFacade} AvalanchesFacade */
/** @typedef {import('./facade-types.js').WorldFacade} WorldFacade */
/** @typedef {import('./facade-types.js').CollisionsFacade} CollisionsFacade */
/** @typedef {import('./facade-types.js').TutorialFacade} TutorialFacade */
/** @typedef {import('./facade-types.js').PerfFacade} PerfFacade */

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} deps.session
 * @param {SnowFacade} deps.snow terrain/renderer facade
 * @param {SlideFXFacade} deps.slideFX
 * @param {StrideFacade} deps.stride skier rig
 * @param {EffectsFacade} deps.effects
 * @param {FeetFacade} deps.feet
 * @param {{matches: boolean}} deps.compact
 * @param {import('./controls.js').DriveController} deps.drive
 * @param {SkierFacade} deps.skier maneuver controller
 * @param {ReturnType<typeof import('./hud-panel.js').createHudPanel>} deps.hud HUD panel — assigned before the simulator is created and dereferenced unconditionally
 * @param {RiskUIFacade} deps.riskUI
 * @param {AvalanchesFacade} deps.avalanches
 * @param {WorldFacade} deps.world
 * @param {CollisionsFacade} deps.collisions
 * @param {TutorialFacade} deps.tutorial lazy tutorial wrapper
 * @param {PerfFacade} deps.perf performance harness
 */
export function createSkierSimulator({
  session: s,
  snow,
  slideFX,
  stride,
  effects,
  feet,
  compact,
  drive,
  skier,
  hud,
  riskUI,
  avalanches,
  world,
  collisions,
  tutorial,
  perf,
}) {
  function resolveInput(skate) {
    const rawInput = drive.read(skate && !s.caught && !s.transition)
    const synthetic = tutorial.demoDrive || perf.drive
    return synthetic && !rawInput.forward && !rawInput.steer && !rawInput.brake
      ? { ...synthetic }
      : rawInput
  }

  function stepCaught(dt) {
    const { impact, wall, pitch, yaw } = s.caught
    let recovery = 1
    let speed = 0
    if (impact) {
      const { dx, dz } = s.advanceImpact(dt)
      snow.glide(dx, dz)
      speed = impact.speed
    }
    const pose = s.advanceFall(dt)
    if (!impact) {
      recovery = pose.recover
      const metres = dt ? s.caught.distance : 0
      const lateral = dt ? s.caught.lateral || 0 : 0
      if (dt) s.updateCaught({ distance: 0, lateral: 0 })
      const shift = metres * Math.cos(pitch)
      snow.glide(
        shift * Math.sin(yaw) + lateral * Math.cos(yaw),
        shift * Math.cos(yaw) - lateral * Math.sin(yaw),
      )
      hud.travel(metres, -metres * Math.sin(pitch))
      speed = dt ? metres / dt : 0
    }
    const contact = wall && {
      ...wall,
      crossing: impact.crossing,
      x: wall.x + snow.offset.x,
      z: wall.z + snow.offset.y,
    }
    const slope = s.tour ? s.terrainSlope : { dx: 0, dz: -Math.tan(pitch) }
    if (contact?.base !== undefined) {
      contact.base =
        wall.lift + s.tour.sample(wall.x, wall.z) - s.tour.sample(-snow.offset.x, -snow.offset.y)
    }
    feet.copy(
      s.caught.body(dt, slope, pose.recover, contact, impact && { vx: impact.x, vz: impact.z }),
    )
    if (s.downhill && dt) $('speed').textContent = String(Math.round(3.6 * speed))
    if (pose.recover > 0) hud.note(tr('status.gettingUp'))
    else if (impact) {
      hud.note(
        speed > 0.2
          ? tr('status.slidingAfter')
          : tr('status.stoppedBy', { obstacle: s.caught.obstacle.toLowerCase() }),
      )
    } else hud.note(tr('status.sweptDownhill'))
    if (pose.recover === 1) avalanches.releaseSkier()
    return recovery
  }

  function stepFlight(flight, dt) {
    const { dx, dz, impact } = flight
    snow.glide(dx, dz)
    if (s.downhill) {
      s.updateRun({ stroke: 0, edge: 0 })
      // No descend step runs during flight; clear the derived presentation
      // fields so neither the local frame nor the wire carries a stale stroke.
      s.clearRunPresentation()
      const yaw = s.run.yaw ?? skiLine(s.tour ? s.terrainSlope : null)
      const pitch = contactPitch(s.degrees, s.tour ? s.terrainSlope : null, yaw)
      const across = dx * Math.cos(yaw) - dz * Math.sin(yaw)
      const down = dx * Math.sin(yaw) + dz * Math.cos(yaw)
      const frame = { ...s.run, pitch, yaw, dz: down / Math.cos(pitch), pressure: 0 }
      feet.copy(stride(0, { ...s.state, run: frame, jump: s.jump }))
      effects.advance(frame, dt, across, true, impact)
    } else {
      if (s.tour) skier.tourStride()
      feet.copy(stride(s.t, { ...s.state, pace: 0, jump: s.jump }))
    }
    const gain = -dz * Math.tan((s.degrees * Math.PI) / 180)
    hud.travel(Math.hypot(dx, dz, gain), gain)
    if (impact > 0) {
      s.update({ impactContact: { x: feet.x, z: feet.z, speed: impact, kind: 'Landing' } })
      return Math.min(1, impact / 4)
    }
    return 0
  }

  function stepDownhill(input, skate, oldZ, dt) {
    if (s.manual) {
      if (input.forward || input.steer) s.setStopped(false)
      if (input.brake && s.run.speed === 0) s.setStopped(true)
      if (s.stopped) input.brake = true
      hud.note(
        s.stopped
          ? skate
            ? compact.matches
              ? tr('status.tapSkate')
              : tr('status.wToSkate')
            : compact.matches
              ? tr('status.stoppedHoldTuck')
              : tr('status.stoppedWStart')
          : input.brake
            ? tr('status.braking')
            : skate && (input.forward || s.run.stroke)
              ? tr('status.skating')
              : input.steer
                ? input.steer > 0
                  ? tr('status.turningLeft')
                  : tr('status.turningRight')
                : input.forward
                  ? tr('status.tucking')
                  : tr('status.coasting'),
      )
    }
    const atBase = s.tour && !s.tour.real && !s.tour.tutorial && oldZ <= 0
    if (atBase) {
      s.updateRun({ speed: 0 })
      hud.note(compact.matches ? tr('status.valleyTap') : tr('status.valleyX'))
    }
    const oldLag = s.run.lag
    const frame = s.stepDescent(atBase ? 0 : dt, input, s.tour ? s.terrainSlope : null)
    if (s.tour) {
      s.updateRun({ lag: 0 })
      frame.lag = 0
    }
    if (s.manual && input.brake && s.run.speed === 0) s.setStopped(true)
    hud.travel(Math.hypot(frame.dx, frame.dz), -frame.dz * Math.sin(frame.pitch))
    const dx = frame.dx - (frame.lag - oldLag)
    feet.copy(stride(0, { ...s.state, run: frame, jump: s.jump }))
    const glide = projectGlide(dx, frame.dz, frame.pitch, frame.yaw)
    snow.glide(glide.x, glide.z)
    effects.advance(frame, dt, dx)
    const speed = Math.round(frame.speed * 3.6).toString()
    if ($('speed').textContent !== speed) $('speed').textContent = speed
    return frame.pressure
  }

  function stepKickTurn(dt) {
    if (s.running) s.updateTurn({ elapsed: s.turn.elapsed + dt })
    const pose = sampleKick(s.turn)
    // Hold the stride component on the entry heading before mid-turn and the
    // exit heading after it, so the pose blend at both boundaries starts from
    // exactly the adjacent walking frame instead of popping to a new slope
    // frame. Mid-turn the component is fully blended out, so the switch at
    // half time is invisible.
    const direction = pose.time < 0.5 ? s.face : s.turn.exit
    const strideState = { ...skier.motionState(s.degrees, direction), terrainYaw: s.turn.yaw }
    s.updateTurn({ viewYaw: s.turn.yaw + pose.yaw })
    const stepPace = pose.time < 0.5 ? s.turn.entryPace : s.manual ? 0 : 1
    feet.copy(stride(s.t, { ...strideState, turn: pose, pace: stepPace }))
    const gain = pose.shift - s.turn.shift
    hud.travel(gain * Math.hypot(1, pose.grade), gain * pose.grade)
    snow.glide(-gain * Math.sin(s.turn.yaw), -gain * Math.cos(s.turn.yaw))
    s.updateTurn({ shift: pose.shift })
    // pose.phase is a kick.phase.* translation key (verified against
    // i18n-en.js); the cast only satisfies tr()'s TranslationKey parameter.
    const phaseText = tr(/** @type {import('../i18n/i18n.js').TranslationKey} */ (pose.phase))
    if ($('status').textContent !== phaseText) $('status').textContent = phaseText
    $('kick').style.setProperty('--elapsed', `${pose.progress * 100}%`)
    if (pose.done) {
      s.setPace(s.manual ? 0 : 1)
      skier.setDirection(s.turn.exit)
    }
  }

  function stepSlip(dt) {
    const previous = s.slip
    s.advanceSlip(dt)
    const slide = (time) => 1.35 * T.MathUtils.smoothstep(time, 0.12, 1.42)
    const lost = slide(s.slip) - slide(previous)
    hud.travel(lost * Math.hypot(1, s.state.grade), -lost * s.state.grade)
    snow.move(-lost, (-s.slipYaw * 2) / Math.PI)
    if (!previous) {
      const relative = s.manual ? s.face + (s.slipYaw * 2) / Math.PI : 0
      stride(s.t, { ...motion(s.degrees, relative), terrainYaw: s.slipYaw, pace: 0 })
      s.update({
        slipBody: stride.ragdoll(
          {
            kickX: -2.5 * Math.sin(s.slipYaw),
            kickZ: -2.5 * Math.cos(s.slipYaw),
            spin: s.face,
          },
          avalanches.fallContact,
          snow,
        ),
      })
    }
    const slope = s.tour ? s.terrainSlope : { dx: 0, dz: -s.state.grade }
    feet.copy(s.slipBody(dt, slope, T.MathUtils.smoothstep(s.slip, 1.42, 2.38)))
    if (s.slip >= 2.4) skier.setDirection(s.heading)
  }

  function stepAscent(dt) {
    if (!s.manual && (s.transition || (s.tour && s.arrived))) s.setPace(0)
    if (s.tour) skier.tourStride()
    if (!s.manual && !s.transition && !(s.tour && s.arrived)) {
      s.setPace(T.MathUtils.damp(s.pace, 1, 7, dt))
    }
    const sprint = drive.sprinting() && s.pace > 0 && !s.pivot ? SPRINT_MULTIPLIER : 1
    const advance = (dt * s.pace * sprint * STRIDE_SPEED) / (1 + GRADE_PENALTY * s.state.grade)
    // A negative pace (step back) runs the stride cycle in reverse and moves
    // the world backwards; the rig takes the magnitude so ski, boot and pole
    // lifts keep their direction.
    s.advancePhase(advance)
    feet.copy(stride(s.t, { ...s.state, pace: Math.abs(s.pace), pivot: s.pivot, jump: s.jump }))
    const step = (advance * 2 * s.state.reach) / Math.PI
    snow.move(step, s.face)
    hud.travel(Math.abs(step) * Math.hypot(1, s.state.rise), step * s.state.rise)
  }

  function updateTracks(dt, oldX, oldZ, turnAtStart, flight, pressure) {
    if (dt <= 0) return
    const moving = Math.hypot(snow.offset.x - oldX, snow.offset.y - oldZ) > 1e-7
    // Planted skis keep marking snow through step turns and kick turns. A
    // finished kick turn replants under the exit bearing, so break the sweep
    // rather than bridging the stance pop onto the first stride frame.
    if ((turnAtStart && !s.turn) || s.jump?.height > 0) snow.tracks.interrupt()
    else if (
      !s.caught &&
      !s.transition &&
      s.slip === null &&
      (moving || s.turn || s.pivot || flight?.impact)
    ) {
      stride.trace(
        snow.tracks,
        snow.offset,
        pressure,
        snow.height,
        snow.change(0, 0) - snow.cover(0, 0),
      )
    } else snow.tracks.interrupt()
  }

  function stepAvalancheAndSurface(
    elapsed,
    dt,
    isLastSubstep,
    oldX,
    oldZ,
    gliding,
    flight,
    recovery,
  ) {
    riskUI.sampleSnow(!flight && !s.impactContact && s.slip === null && !s.caught)
    if (s.impactContact && dt > 0) avalanches.reportImpact(s.impactContact)
    // An automatic release above can reset s.playback to 1 partway through the step.
    const event = slideFX.advance(elapsed * s.playback, isLastSubstep)
    if (event && isLastSubstep && dt > 0) {
      s.recordReleasePath({ age: event.age, x: snow.offset.x, z: snow.offset.y })
    }
    snow.moveRocks(dt, slideFX.flow)
    if (!s.search && (!s.caught || s.caught.impact) && event && intersectsSlide(event, feet)) {
      avalanches.catchSkier(event)
    }
    if (s.caught && !s.caught.obstacle) s.carryCaught(event)
    const support = snow.change(0, 0) - (1 - recovery) * snow.cover(0, 0)
    stride.support(support)
    if ((gliding || flight?.impact) && !s.caught && s.slip === null) stride.settle(snow.height)
    if (!s.downhill && dt > 0 && !s.caught) {
      const dx = snow.offset.x - oldX
      const dz = snow.offset.y - oldZ
      const walking = gliding && s.slip === null && Math.hypot(dx, dz) > 1e-7
      if (walking || flight?.impact) stride.contacts(snow.contact, snow.height)
      effects.climb(snow.contact, snow.height, dt, dx, dz, walking, s.t, flight?.impact)
    }
    feet.y += support
    if (event) slideFX.focusSkier(feet, s.caught)
    if (s.slideReport && s.reportUntil === Infinity) {
      if (s.caught && !s.caught.obstacle && (isLastSubstep || !event)) {
        const cover = burial(stride.probes(), snow.height, snow.cover)
        s.updateSlideReport({ coverage: cover })
        if (!event && cover.upperFull) avalanches.endRun()
      }
      if (!event) s.update({ reportUntil: performance.now() + 4500 })
    }
    if (!event) {
      s.update({ notice: Math.max(0, s.notice - dt) })
      if (!s.caught && !s.notice && !$('event').hidden) {
        $('event').hidden = true
        $('release').style.removeProperty('--elapsed')
      }
    }
    return event
  }

  function step(realDt, isLastSubstep) {
    // An automatic release can change playback partway through this frame.
    const elapsed = s.running && !s.transition ? realDt : 0
    const dt = elapsed * s.playback
    if (!s.search) world.advanceParty(dt)
    s.update({ stepLength: 0, impactContact: null })
    if (s.impactTimer > 0) {
      s.update({ impactTimer: s.impactTimer - elapsed })
      if (s.impactTimer <= 0) $('impactNote').hidden = true
    }
    const oldX = snow.offset.x
    const oldZ = snow.offset.y
    const turnAtStart = s.turn
    let recovery = 1
    let pressure = 0
    if (s.slip !== null || s.caught || s.turn) skier.finishJump()
    const previousHeight = s.jump?.height ?? 0
    const flight =
      s.jump &&
      s.advanceJump(dt, drive.jumpHeld(), skier.jumpVelocity, (x, z) =>
        snow.height(x + (s.downhill ? s.run.lag : 0), z),
      )
    if (s.jump?.phase === 'done') skier.finishJump()
    const gliding = !s.turn && !s.caught && !s.transition && s.slip === null && !flight
    const skate = s.downhill && hud.skatingTerrain()
    const input = resolveInput(skate)
    if (s.tour && !s.caught && !s.turn && s.slip === null && !flight) {
      if (!s.manual && !s.downhill && !s.arrived) {
        const heading = s.tour.guide(-oldX, -oldZ)
        s.update({ face: heading, heading })
        hud.note(tr('status.followingRidge'))
      }
      s.update({ state: motion(s.degrees, s.face) })
    }
    if (gliding && s.manual && s.running && !s.downhill) skier.driveAscent(input, dt, realDt)
    if (s.slip !== null) skier.finishJump()

    if (s.caught) recovery = stepCaught(dt)
    else if (flight) pressure = stepFlight(flight, dt)
    else if (s.downhill) pressure = stepDownhill(input, skate, oldZ, dt)
    else if (s.turn) stepKickTurn(dt)
    else if (s.slip !== null) stepSlip(dt)
    else stepAscent(dt)

    if (s.tour) collisions.followTour(oldX, oldZ, dt, Math.min(previousHeight, s.jump?.height ?? 0))
    skier.syncJumpUI()
    updateTracks(dt, oldX, oldZ, turnAtStart, flight, pressure)
    if (s.transition) {
      hud.note(s.downhill ? tr('status.preparingDescend') : tr('status.preparingClimb'))
    }
    return stepAvalancheAndSurface(
      elapsed,
      dt,
      isLastSubstep,
      oldX,
      oldZ,
      gliding,
      flight,
      recovery,
    )
  }

  return { step }
}
