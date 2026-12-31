// @ts-check
// Skier maneuver controller: jumps, kick turns, ascent steering/step turns,
// direction buttons, Real Tour Auto follow, and slope-relative motion helpers.
import * as T from 'three'
import { t as tr } from '../i18n/i18n.js'
import { autoFollow } from '../sim/auto-follow.js'
import { contactPitch, fallLine, projectGlide, skiLine } from '../sim/descent.js'
import { beginJump } from '../sim/jump.js'
import { beginKick } from '../sim/kickturn.js'
import {
  GRADE_PENALTY,
  limit,
  motion,
  skiPitch,
  SPRINT_MULTIPLIER,
  stepTurn,
  STRIDE_SPEED,
} from '../sim/slope.js'
import { $, button$ } from './dom.js'

/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */

export function uphillBearingFor(tour, terrainSlope) {
  return tour ? (-fallLine(terrainSlope) * 2) / Math.PI : 0
}

export function terrainMotionState(deg, heading, tour, terrainSlope) {
  const m = motion(deg, heading)
  if (tour) {
    const { dx, dz } = terrainSlope
    const a = (heading * Math.PI) / 2
    m.rise = dx * Math.sin(a) - dz * Math.cos(a)
    m.bank = -dx * Math.cos(a) - dz * Math.sin(a)
  }
  return m
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} deps.session
 * @param {SnowFacade} deps.snow terrain/renderer facade
 * @param {import('./controls.js').DriveController} deps.drive
 * @param {{matches: boolean}} deps.compact
 * @param {() => boolean} deps.canStartJump live policy: may a jump start right now
 * @param {() => ReturnType<typeof import('./hud-panel.js').createHudPanel>} deps.getHud late-bound HUD panel — assigned before any call and dereferenced unconditionally
 */
export function createSkierController({ session: s, snow, drive, compact, canStartJump, getHud }) {
  const buttons = [button$('left'), button$('up'), button$('right')]

  function uphillBearing() {
    return uphillBearingFor(s.tour, s.terrainSlope)
  }

  function motionState(deg, heading) {
    return terrainMotionState(deg, heading, s.tour, s.terrainSlope)
  }

  function tourStride() {
    s.update({ state: motionState(s.degrees, s.face) })
  }

  function finishJump() {
    if (!s.jump) return
    s.update({ jump: null })
    $('jump').style.removeProperty('--charge')
    $('jump').querySelector('span').textContent = tr('drive.jump')
    snow.tracks.interrupt()
    if (!s.manual) getHud().updatePanel()
  }

  function startJump() {
    if (s.jump || !s.canInteract || !canStartJump()) return false
    stopFollowing()
    s.update({ pivot: null })
    $('impactNote').hidden = true
    s.update({ jump: beginJump() })
    if (!s.running) $('play').click()
    return true
  }

  function jumpVelocity() {
    if (s.downhill) {
      const dx = s.run.speed * Math.sin(s.run.angle)
      const dz = s.run.speed * Math.cos(s.run.angle)
      const yaw = s.run.yaw ?? skiLine(s.tour ? s.terrainSlope : null)
      return projectGlide(dx, dz, contactPitch(s.degrees, s.tour ? s.terrainSlope : null, yaw), yaw)
    }
    const speed =
      (s.pace * (drive.sprinting() ? SPRINT_MULTIPLIER : 1) * STRIDE_SPEED * 2 * s.state.reach) /
      (Math.PI * (1 + GRADE_PENALTY * s.state.grade))
    const a = (s.face * Math.PI) / 2
    return { x: speed * Math.sin(a), z: -speed * Math.cos(a) }
  }

  function syncJumpUI() {
    if (s.jump) {
      const charging = s.jump.phase === 'charge'
      const label = $('jump').querySelector('span')
      const action = charging
        ? tr('drive.crouch')
        : s.jump.height > 0
          ? tr('drive.inAir')
          : tr('drive.landed')
      if (label.textContent !== action) label.textContent = action
      if (charging) {
        $('jump').style.setProperty('--charge', `${Math.max(0, 2 * s.jump.flex - 1) * 100}%`)
      } else $('jump').style.removeProperty('--charge')
      if (s.jump.height > 0) {
        getHud().note(tr('status.airborne', { height: s.jump.height.toFixed(1) }))
      }
    }
    const disabled = !!(
      s.caught ||
      s.turn ||
      s.transition ||
      s.slip !== null ||
      (s.jump && s.jump.phase !== 'charge')
    )
    if (button$('jump').disabled !== disabled) button$('jump').disabled = disabled
  }

  function cancelKick() {
    s.update({ pivot: null, turn: null })
    // Direction changes and cancelled turns reorient the skis instantly.
    snow.tracks.interrupt()
    $('kick').style.removeProperty('--elapsed')
    button$('kick').disabled = false
    for (const b of buttons) b.disabled = false
  }

  function kick(automatic = false) {
    if (s.downhill || !s.canInteract || s.jump) return
    if (!automatic) stopFollowing()
    const next = beginKick(s.face, Math.tan((s.degrees * Math.PI) / 180), uphillBearing())
    // A bearing directly along the slope is its own reflection.
    if (Math.abs(next.sweep) < 1e-8) return
    // The tour autopilot would overwrite the new bearing on the next frame.
    if (s.tour && !s.manual) getHud().controlMode(true)
    drive.releaseSteering()
    next.entryPace = s.pace
    s.update({ slipDelay: 0, pivot: null, turn: next })
    // The entry stance pops from the stride pose; start a fresh groove.
    snow.tracks.interrupt()
    if (!s.running) $('play').click()
    button$('kick').disabled = true
    for (const b of buttons) b.disabled = true
  }

  function setDirection(next) {
    cancelKick()
    s.setDirection(next)
    getHud().updatePanel()
  }

  // Real tours use the player movement and distance rules in both modes.
  // Only the source of the ascent commands changes.
  function stopFollowing() {
    if (!s.follower) return
    s.update({ follower: null, pivot: null, pace: 0 })
    $('autoFollow').setAttribute('aria-pressed', String(false))
    $('manual').setAttribute('aria-pressed', String(true))
    const hud = getHud()
    if (!s.turn) hud.note(tr('status.manual'))
    hud.updateForward()
  }

  function driveAscent(input, dt, realDt) {
    const hud = getHud()
    const uphill = uphillBearing()
    // Give the player time to release the turn button when the meter lights up.
    // Turning back toward a level traverse stays at full speed.
    const pitch = skiPitch(s.degrees, s.face, uphill)
    const approaching =
      input.steer &&
      !input.forward &&
      s.degrees >= limit &&
      pitch >= limit * 0.75 &&
      skiPitch(s.degrees, s.face - input.steer * 0.001, uphill) > pitch
    const cmd = s.follower
      ? s.follower.command(-snow.offset.x, -snow.offset.y, s.face, s.pivot, s.degrees, uphill, dt)
      : stepTurn(s.pivot, input, s.degrees, s.face, realDt, uphill, approaching)
    if (cmd.action === 'kick') return kick(true)
    if (cmd.action === 'finish' || cmd.action === 'blocked') {
      stopFollowing()
      if (cmd.action === 'blocked') {
        $('event').textContent = tr('status.pathBlocked')
        $('event').hidden = false
        s.update({ notice: 5 })
      }
      return
    }
    // A step turn replants the skis under the body; don't bridge the pop.
    if (cmd.step && !s.pivot) snow.tracks.interrupt()
    s.update({ pivot: cmd.step })
    // Allow the second key of a diagonal command to arrive before slipping.
    if (cmd.action !== 'slip') {
      s.update({ slipDelay: 0, slipped: false })
    } else if (!s.slipped) {
      s.update({ slipDelay: s.slipDelay + realDt })
      if (input.steer || s.slipDelay >= 0.15) {
        s.forceSlip(uphill)
        drive.clear()
        hud.updatePanel()
      }
    }
    const walking = cmd.action === 'walk'
    const backing = cmd.action === 'back'
    // A negative pace reverses the stride cycle so the skier steps back along
    // the current bearing; the rig receives its magnitude in stepAscent.
    s.setHeading(
      cmd.heading,
      walking || backing ? T.MathUtils.damp(s.pace, backing ? -1 : 1, 11, dt) : 0,
    )
    if (s.slip !== null) return
    const bearing = Math.round(s.face * 90 + 360) % 360
    const fast = walking && drive.sprinting()
    hud.note(
      s.follower
        ? s.pivot
          ? tr('status.turningNext')
          : cmd.detour
            ? tr('status.traversingRejoin')
            : tr('status.followingGpx')
        : cmd.action === 'slip'
          ? compact.matches
            ? tr('status.steepForwardTurn')
            : tr('status.steepWAD')
          : backing
            ? tr('status.steppingBack')
            : s.pivot
              ? tr('status.stepping', {
                  side: s.pivot.side > 0 ? tr('aside.right') : tr('aside.left'),
                  bearing,
                })
              : fast
                ? tr('status.sprinting', { bearing })
                : walking && input.steer
                  ? tr('status.climbingDiag', {
                      side: input.steer > 0 ? tr('aside.left') : tr('aside.right'),
                    })
                  : tr('status.heading', {
                      bearing,
                      moving: walking
                        ? tr('status.movingForward')
                        : compact.matches
                          ? tr('status.holdForward')
                          : tr('status.wToMove'),
                    }),
    )
  }

  // --- Maneuver button bindings ---

  $('kick').onclick = () => kick()

  buttons.forEach((b, i) => {
    b.onclick = () => {
      if (s.jump) return
      if (i === 1 && s.degrees >= limit) {
        if (s.slip !== null) return
        if (!s.running) $('play').click()
        s.update({ slip: 0, slipYaw: 0 })
        getHud().updatePanel()
      } else if (s.heading && i - 1 === -s.heading && s.slip === null) kick()
      else setDirection(i - 1)
    }
  })

  $('autoFollow').onclick = () => {
    if (
      !s.tour?.real ||
      s.downhill ||
      s.caught ||
      s.slip !== null ||
      s.gameOver ||
      s.follower ||
      s.jump
    ) {
      return
    }
    drive.clear()
    s.update({
      pivot: null,
      slipDelay: 0,
      follower: autoFollow(s.tour, -snow.offset.x, -snow.offset.y, snow.rockHit),
    })
    $('autoFollow').setAttribute('aria-pressed', String(true))
    $('manual').setAttribute('aria-pressed', String(false))
    getHud().updateForward()
    if (!s.running) $('play').click()
  }

  return {
    uphillBearing,
    motionState,
    tourStride,
    finishJump,
    startJump,
    jumpVelocity,
    syncJumpUI,
    cancelKick,
    kick,
    setDirection,
    stopFollowing,
    driveAscent,
  }
}
