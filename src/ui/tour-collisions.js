// @ts-check
// Tour surface boundary clamping, swept tree/rock obstacle collisions,
// impact fall/rebound resolution, hit-tree wobble, range-gated branch push
// springs and branch-snow FX.
import * as T from 'three'
import { t as tr } from '../i18n/i18n.js'
import { branchPushes, crownProfile, treeImpact, treeShake } from '../render/real.js'
import { rockContact } from '../render/rocks.js'
import { fallLine, impactMotion } from '../sim/descent.js'
import { halfWidth, mapLength } from '../sim/mountain.js'
import { $ } from './dom.js'

// Branch push contact model (docs/design/rendering.md): the skier body
// spans feet to ~1.8 m head; the canopy envelope comes from crownProfile, the
// same table fir() builds the crown from, so detection matches the visuals.
const SKIER_HEAD = 1.8
const SKIER_MID = 0.9
const SKIER_RADIUS = 0.35
// Branch tips droop up to DROOP (normalized tree height) below their whorl and
// reach TIPREACH beyond the whorl radius — measured against fir() vertices,
// the true canopy envelope at ski height is 1.4–4.4 m wide while a
// single-height model at mid-body misses it entirely on most trees (whorl
// attachments sit above ski height; drooping tips hang down into it).
const DROOP = 0.2
const TIPREACH = 1.25
// Broad-phase max crown fraction: crownR(base) * TIPREACH over all variants.
const MAX_CROWN = 0.23
// Highest target bend in local units (matches MAX_BEND in push.js).
const MAX_TARGET = 0.12
// Target bend at which a fresh brush also sheds a little branch snow.
const SHED_TARGET = 0.06

// Canopy contact radius in world metres over the skier's feet-to-head band.
// Whorl attachments start at profile.base, but drooping tips hang DROOP below
// their whorl and reach TIPREACH beyond the whorl radius, so the canopy at ski
// height is widest at the lowest whorl inside (or drooping into) the band.
// Returns 0 when no branches reach the band (above the treetop, or entirely
// below the drooping tips). Measured against fir() vertices, this tracks the
// true visual envelope within ~10% across tree sizes and variants.
export function canopyReach(profile, tFeet, tHead, spread) {
  if (tFeet > 1 || tHead + DROOP < profile.base) return 0
  const tWide = Math.min(1, Math.max(tFeet, profile.base))
  return (0.005 + profile.radius * Math.pow(1 - tWide, profile.fade)) * spread * TIPREACH
}

export function clampTourOffset(tour, pos) {
  if (tour.real) {
    pos.x = T.MathUtils.clamp(pos.x, tour.ox - tour.size, tour.ox)
    pos.y = T.MathUtils.clamp(pos.y, tour.oz - tour.size, tour.oz)
  } else if (tour.tutorial) {
    pos.x = T.MathUtils.clamp(pos.x, -100, 100)
    pos.y = T.MathUtils.clamp(pos.y, -36, 164)
  } else {
    // Keep the whole mapped area visitable: these bounds match the minimap
    // window (minimap.js drawMap: x within halfWidth+8, z in [-mapLength-8, 8]).
    pos.x = T.MathUtils.clamp(pos.x, -(halfWidth + 8), halfWidth + 8)
    pos.y = T.MathUtils.clamp(pos.y, -8, mapLength + 8)
  }
}

export function createTourCollisions({
  session: s,
  weather,
  snow,
  effects,
  telemetry,
  skier,
  hud,
  avalanches,
  world,
}) {
  const shaker = treeShake()
  const pushes = branchPushes()
  // Last skier map position for the per-frame brush sweep; null resets it.
  let brushX = null,
    brushZ = null

  // Range-gated branch push detection: a cheap broad-phase (trunk distance
  // to the travel segment vs. the activation radius) runs for every nearby
  // fir, and only survivors get the canopy narrow-phase. Contacts are
  // re-marked every frame, so the spring physics only ever runs for trees
  // near the player; everything farther away costs a few float ops.
  function detectBrushes(dt) {
    pushes.beginFrame()
    const firs = snow.nearbyFirs
    if (!firs?.length || !s.tour?.real || s.caught || s.gameOver) {
      brushX = null
      return
    }
    const pos = snow.offset
    const x = -pos.x,
      z = -pos.y
    // Sweep from the previous frame; reset on teleports and world changes.
    if (brushX === null || Math.hypot(x - brushX, z - brushZ) > 2) {
      brushX = x
      brushZ = z
    }
    const oldX = brushX,
      oldZ = brushZ
    brushX = x
    brushZ = z
    const dx = x - oldX,
      dz = z - oldZ
    const stepSq = dx * dx + dz * dz
    const step = Math.sqrt(stepSq)
    const speed = dt > 0 ? step / dt : 0
    const groundY = s.tour.sample(x, z)
    for (const tree of firs) {
      if (tree.variant === 3) continue // dead snags carry no crown to push
      const e = tree.matrix.elements
      const tx = e[12],
        tz = e[14]
      // Broad-phase: squared distance from the trunk to the travel segment.
      let px = oldX,
        pz = oldZ
      if (stepSq > 1e-9) {
        const u = ((tx - oldX) * dx + (tz - oldZ) * dz) / stepSq
        const seg = u < 0 ? 0 : u > 1 ? 1 : u
        px = oldX + dx * seg
        pz = oldZ + dz * seg
      }
      const ox = tx - px,
        oz = tz - pz
      const distSq = ox * ox + oz * oz
      const reach = MAX_CROWN * tree.spread + SKIER_RADIUS + step + 0.25
      if (distSq > reach * reach) continue
      // Narrow-phase: canopy envelope over the skier's whole feet-to-head
      // band (see canopyReach), not a single height.
      const profile = crownProfile[tree.variant]
      const tFeet = (groundY - e[13]) / tree.h
      const tHead = (groundY + SKIER_HEAD - e[13]) / tree.h
      const crown = canopyReach(profile, tFeet, tHead, tree.spread)
      if (crown === 0) continue
      const contact = crown + SKIER_RADIUS
      if (distSq > contact * contact) continue
      const penetration = contact - Math.sqrt(distSq)
      // Shove direction: away from the skier, through the trunk. The target
      // bend scales with penetration and speed, in local (pre-scale) units.
      const target = Math.min(MAX_TARGET, (penetration + speed * 0.12) / tree.spread)
      // Center the shader's bend band on the skier's mid-body.
      const tMid = Math.min(1, Math.max(0, (groundY + SKIER_MID - e[13]) / tree.h))
      const fresh = pushes.touch(tree, ox, oz, tMid, target)
      // A brisk first brush sheds a little branch snow at half power;
      // continued contact does not re-trigger it.
      if (fresh && target >= SHED_TARGET && tree.loads?.length)
        weather.burst(tree.matrix, tree.loads, 0.5)
    }
  }

  function advanceEffects(seconds) {
    shaker.advance(seconds)
    detectBrushes(seconds)
    pushes.advance(seconds)
  }

  function shakeHitTree(obstacleBody, nx, nz, speed) {
    // Shake the hit fir and dump its branch snow. nearbyFirs holds the
    // close (LOD 0) trees with their world matrices and snow load points.
    let best = null
    let bestD = 36
    for (const f of snow.nearbyFirs || []) {
      const e = f.matrix.elements
      const d = (e[12] - obstacleBody.x) ** 2 + (e[14] - obstacleBody.z) ** 2
      if (d < bestD) {
        bestD = d
        best = f
      }
    }
    if (!best) return
    const power = speed >= 3 ? 1 : 0.45
    shaker.hit(best, nx, nz, power)
    weather.burst(best.matrix, best.loads, power)
  }

  function resolveObstacleHit(collision, oldX, oldZ, dt) {
    const pos = snow.offset
    const obstacle = collision.stone ? 'Rock' : 'Tree'
    const obstacleBody = collision.stone || collision.tree
    // The map scrolls opposite to the skier. Preserve the full step before clipping.
    const stepX = oldX - pos.x
    const stepZ = oldZ - pos.y
    const fraction = Math.max(0, collision.t - 0.001)
    pos.set(oldX + (pos.x - oldX) * fraction, oldZ + (pos.y - oldZ) * fraction)
    const nx = -pos.x - obstacleBody.x
    const nz = -pos.y - obstacleBody.z
    const wall = collision.stone
      ? rockContact(obstacleBody, -pos.x, -pos.y, s.terrainSlope)
      : {
          x: obstacleBody.x,
          z: obstacleBody.z,
          height: 5,
          radius: Math.max(0.06, Math.hypot(nx, nz) - 0.26),
        }
    if (s.caught?.impact && dt) {
      s.updateCaught({ wall })
      const m = s.caught.impact
      const bounce = impactMotion(m.x, m.z, nx, nz)
      s.updateImpact({
        x: bounce.x,
        z: bounce.z,
        speed: bounce.speed,
        crossing: false,
      })
    }
    if (s.caught || !dt) return

    skier.stopFollowing()
    const speed = s.downhill ? s.run.speed : 0
    s.updateRun({ speed: 0, stroke: 0 })
    s.update({ pace: 0, stopped: true })
    effects.reset(s.downhill)
    if (obstacle === 'Tree') shakeHitTree(obstacleBody, nx, nz, speed)
    if (s.downhill) $('speed').textContent = '0'

    const obstacleLabel = obstacle === 'Rock' ? tr('status.rock') : tr('status.tree')
    if (treeImpact(speed) === 'fall') {
      const impact = impactMotion(stepX / dt, stepZ / dt, nx, nz, collision.stone ? wall : null)
      avalanches.catchSkier({ front: 0, strength: 0, yaw: fallLine(s.terrainSlope) }, impact)
      s.updateCaught({ obstacle, wall })
      telemetry.track('impact', {
        obstacle,
        speed_kmh: Math.round(speed * 3.6),
        fell: true,
        crossing: !!impact.crossing,
      })
      $('event').textContent = tr('status.impact', {
        obstacle: obstacleLabel,
        speed: Math.round(speed * 3.6),
      })
      $('event').hidden = false
    } else {
      telemetry.track('impact', {
        obstacle,
        speed_kmh: Math.round(speed * 3.6),
        fell: false,
      })
      hud.note(tr('status.ahead', { obstacle: obstacleLabel }))
    }
  }

  function followTour(oldX, oldZ, dt, clearance = 0) {
    const pos = snow.offset
    clampTourOffset(s.tour, pos)
    const tree = s.tour.real && s.tour.hit(-oldX, -oldZ, -pos.x, -pos.y)
    const rock = snow.rockHit(
      -oldX,
      -oldZ,
      -pos.x,
      -pos.y,
      null,
      s.caught?.impact?.crossing ? s.caught.wall : null,
      clearance,
    )
    const collision = rock && (!tree || rock.t < tree.t) ? rock : tree
    if (collision) resolveObstacleHit(collision, oldX, oldZ, dt)
    const gain = s.tour.sample(-pos.x, -pos.y) - s.tour.sample(-oldX, -oldZ)
    hud.travel(Math.hypot(pos.x - oldX, pos.y - oldZ, gain), gain, true)
    snow.follow()
    world.readSurface()
  }

  return {
    followTour,
    advanceEffects,
  }
}
