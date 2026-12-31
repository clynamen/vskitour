import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {
  motion,
  select,
  limit,
  climbInput,
  simulationSteps,
  skiPitch,
  stepTurn,
} from '../src/sim/slope.js'
import {
  newRun,
  descend,
  projectGlide,
  wrapAngle,
  impactMotion,
  slideBody,
} from '../src/sim/descent.js'
import { beginJump, advanceJump } from '../src/sim/jump.js'
import { impactChance } from '../src/sim/likelihood.js'
import { hitRock } from '../src/render/rocks.js'
import {
  beginKick,
  detectSkiCrossing,
  kickDuration,
  sampleKick,
  skiClearance,
} from '../src/sim/kickturn.js'
import { detectRigSkiCrossing } from '../src/render/ski-crossing.js'
import { readInput } from '../src/ui/controls.js'
import { mountainTour, mapLength as north } from '../src/sim/mountain.js'
import { tourer } from '../src/render/skier.js'

test('steep slopes only allow perpendicular travel', () => {
  for (let d = 0; d <= 45; d++) {
    for (const dir of [-1, 0, 1]) {
      const chosen = select(d, dir, 0)
      const { bank, rise, grade } = motion(d, chosen)
      assert.equal(chosen, d >= limit && !dir ? 1 : dir)
      assert.ok(Math.abs(Math.hypot(bank, rise) - grade) < 1e-8)
      if (d >= limit) assert.equal(rise, 0)
    }
  }
  assert.equal(select(limit, 0, -1), -1)
})
test('stride shortens as pitch increases and flips elevation between traverses', () => {
  assert.ok(motion(26, 0).reach < motion(12, 0).reach)
  assert.equal(motion(38, -1).bank, -motion(38, 1).bank)
})

test('a jump conserves flight momentum, pauses and lands once at the terrain contact', () => {
  function hop(dt, holdFor, ground) {
    const jump = beginJump()
    let z = 0,
      peak = 0,
      launches = 0
    const hits = []
    const velocity = () => {
      launches++
      return { x: 0, z: 8 }
    }
    const height = (_, dz) => ground(z + dz)
    for (let i = 0; i < 3 / dt && jump.phase !== 'done'; i++) {
      // Hold for holdFor seconds, then release: the launch happens on release.
      const step = advanceJump(jump, dt, jump.age < holdFor, velocity, height)
      if (!step) continue
      z += step.dz
      peak = Math.max(peak, jump.height)
      if (step.impact) hits.push(step.impact)
      else {
        const frozen = { ...jump }
        assert.deepEqual(advanceJump(jump, 0, false, velocity, height), { dx: 0, dz: 0, impact: 0 })
        assert.deepEqual(jump, frozen)
      }
    }
    assert.equal(jump.phase, 'done')
    assert.equal(jump.height, 0)
    assert.equal(jump.flex, 0)
    assert.equal(launches, 1)
    assert.equal(hits.length, 1)
    return { peak, z, speed: hits[0] }
  }
  for (const dt of [1 / 120, 1 / 60, 0.04]) {
    const tap = hop(dt, 0, () => 0),
      high = hop(dt, 0.6, () => 0)
    assert.ok(high.peak > tap.peak * 3)
    assert.ok(Math.abs(tap.z - (8 * 2 * 2.2) / 9.81) < 0.0001)
    assert.ok(Math.abs(tap.speed - 2.2) < 0.0001)
    assert.ok(Math.abs(high.speed - 4.1) < 0.0001)
    const bank = hop(dt, 0.6, (z) => -0.75 * z)
    assert.ok(Math.abs(bank.speed - high.speed / 1.25) < 0.0001)
    const drop = hop(dt, 0.6, (z) => (z < 2 ? 0 : -0.5))
    assert.ok(drop.z > high.z && drop.speed > high.speed)
  }
})

test('a held jump charges without launching until released', () => {
  const jump = beginJump()
  const velocity = () => ({ x: 0, z: 8 })
  const height = () => 0
  // Two full seconds of holding: never launches, stays in full crouch.
  for (let i = 0; i < 120; i++)
    assert.equal(advanceJump(jump, 1 / 60, true, velocity, height), undefined)
  assert.equal(jump.phase, 'charge')
  assert.ok(jump.flex > 0.9)
  // The release launches with the full charge.
  const step = advanceJump(jump, 1 / 60, false, velocity, height)
  assert.equal(jump.phase, 'air')
  assert.ok(step && step.dz > 0)
})

test('fall and landing chances scale with impact, including remote-only and saturated terrain', () => {
  for (const [p, r] of [
    [0.06, 0],
    [0, 0.08],
    [0.06, 0.08],
  ]) {
    const soft = impactChance(p, r, 1.5),
      hard = impactChance(p, r, 3)
    assert.ok(Math.abs(soft.total - (1 - (1 - p) * (1 - r))) < 1e-12)
    assert.equal(hard.total, 2 * soft.total)
    assert.equal(hard.local, 2 * soft.local)
    assert.equal(impactChance(p, r, 0).total, 0)
    const capped = impactChance(p, r, 100)
    assert.equal(capped.total, 1)
    assert.ok(Math.abs(capped.local - soft.local / soft.total) < 1e-12)
  }
  assert.deepEqual(impactChance(0, 0, 20), { total: 0, local: 0 })
})

test('jump clearance skips a low rock but retains the next obstacle', () => {
  const low = { x: 0, z: 1, h: 0.5, radius: 0.4, width: 1 }
  const high = { ...low, z: 3, h: 1.6 }
  const first = (clearance) => hitRock([low, high], 0, 0, 0, 4, null, null, clearance)?.stone
  assert.equal(first(0), low)
  assert.equal(first(0.6), high)
  assert.equal(first(2), undefined)
})
function sample(pitch, style, hz = 60) {
  const run = newRun()
  let turns = 0,
    dist = 0,
    last = 0,
    low = Infinity,
    high = 0
  for (let i = 0; i < 30 * hz; i++) {
    const f = descend(run, pitch, style, 1 / hz)
    assert.ok(f.dz >= 0 && Number.isFinite(f.dx))
    if (i > 10 * hz) {
      if (f.angle * last < 0) turns++
      dist += Math.hypot(f.dx, f.dz)
      low = Math.min(low, f.speed)
      high = Math.max(high, f.speed)
    }
    last = f.angle
  }
  return { turns, dist, low, high }
}
test('steep auto descents link more turns, short turns check speed', () => {
  const steep = sample(40, 'auto')
  assert.ok(steep.turns > sample(12, 'auto').turns)
  assert.ok(steep.high > steep.low + 1)
  assert.ok(sample(40, 'short').dist < steep.dist)
  assert.ok(sample(40, 'wide').dist > steep.dist)
  assert.ok(Math.abs(sample(40, 'auto', 30).dist - steep.dist) < 0.2)
})
test('pause holds the turn and flat terrain has no gravity drive', () => {
  assert.equal(sample(0, 'auto').dist, 0)
  const run = newRun()
  descend(run, 38, 'auto', 2)
  const before = { ...run }
  descend(run, 38, 'auto', 0)
  assert.deepEqual(run, before)
})

test('diagonal kick turns initiate in a wide stance and finish in at most 4 steps without crossing', () => {
  for (const deg of [25, 36, 42])
    for (const side of [-1, 1])
      for (const diag of [75, 65, 105]) {
        const grade = Math.tan((deg * Math.PI) / 180)
        const turn = beginKick((side * diag) / 90, grade, 0)
        assert.equal(turn.needsLevel, true)
        assert.equal(
          turn.steps,
          3,
          `expected 3 steps for standard diagonal deg=${deg} diag=${diag}`,
        )
        const dur = kickDuration(turn)
        let leveledOuter = false,
          maxSep = 0,
          lifts = 0
        const prevAir = { [-1]: false, [1]: false }
        for (let i = 0; i <= 400; i++) {
          turn.elapsed = (i / 400) * dur
          const pose = sampleKick(turn)
          const l = pose.leg(-1),
            r = pose.leg(1),
            c = skiClearance(pose)
          for (const s of [-1, 1]) {
            const air = pose.leg(s).lift > 0
            if (air && !prevAir[s]) lifts++
            prevAir[s] = air
          }
          maxSep = Math.max(maxSep, Math.hypot(l.x - r.x, l.z - r.z))
          if (c.bothOnSnow) {
            assert.equal(
              c.crossedOnSnow,
              false,
              `crossed at deg=${deg} diag=${diag} t=${pose.time}`,
            )
            assert.ok(
              c.dist2D >= 0.11,
              `tight clearance ${c.dist2D} at deg=${deg} diag=${diag} t=${pose.time}`,
            )
          }
          if (
            (Math.abs(l.skiYaw + (side * Math.PI) / 2) < 1e-6 ||
              Math.abs(r.skiYaw + (side * Math.PI) / 2) < 1e-6) &&
            pose.time < 0.3
          ) {
            leveledOuter = true
          }
        }
        assert.equal(
          lifts,
          3,
          `expected 3 total ski lifts at deg=${deg} diag=${diag}, got ${lifts}`,
        )
        assert.ok(
          maxSep > 0.3,
          `expected wider stance initiation (>30 cm), got ${(maxSep * 100).toFixed(1)} cm`,
        )
        assert.equal(
          leveledOuter,
          true,
          `expected perpendicular initiation at deg=${deg} diag=${diag}`,
        )
        turn.elapsed = dur
        const end = sampleKick(turn)
        assert.ok(
          Math.abs(end.leg(-1).skiYaw - (side * diag * Math.PI) / 180) < 1e-9 ||
            Math.abs(Math.sin(end.leg(-1).skiYaw + (turn.exit * Math.PI) / 2)) < 1e-9,
        )
      }
  assert.equal(beginKick(1, Math.tan((36 * Math.PI) / 180), 0).needsLevel, false)
  assert.equal(beginKick(1, Math.tan((36 * Math.PI) / 180), 0).steps, 2)
  assert.ok(beginKick(45 / 90, Math.tan((36 * Math.PI) / 180), 0).steps <= 4)
})
test('debug ski-crossing detector catches overlaps and verifies zero 3D crossings across slopes, angles, and mid-stride starts', async () => {
  // 1. Verify the debug detector itself flags an intentional X-crossing.
  const crossedPose = {
    grade: Math.tan((36 * Math.PI) / 180),
    phase: 'synthetic',
    time: 0.5,
    leg: (s) => ({ skiYaw: s * 0.4, x: 0, z: 0, height: 0, kick: 0, lift: 0 }),
  }
  const hit = detectSkiCrossing(crossedPose)
  assert.equal(hit.crossed, true)
  assert.ok(hit.dist3D < 0.01)

  const leftObj = new T.Object3D(),
    rightObj = new T.Object3D()
  leftObj.rotation.y = 0.4
  rightObj.rotation.y = -0.4
  assert.equal(detectRigSkiCrossing(leftObj, rightObj).crossed, true)

  // 2. Sweep slopes (15°-45°), both sides, and steep/shallow/downhill angles
  // checking both pose-level and live Three.js rig 3D ski geometry.
  const scene = new T.Scene()
  const stride = await tourer(
    scene,
    new GLTFLoader().parseAsync(readFileSync('assets/tourer.glb').buffer, ''),
  )
  for (const deg of [15, 25, 36, 40, 42, 45]) {
    const grade = Math.tan((deg * Math.PI) / 180)
    for (const side of [-1, 1]) {
      for (const diag of [20, 30, 45, 55, 65, 75, 85, 90, 105, 115, 120, 135, 150]) {
        const turn = beginKick((side * diag) / 90, grade, 0)
        assert.ok(turn.steps <= 4, `too many steps (${turn.steps}) at deg=${deg} diag=${diag}`)
        const dur = kickDuration(turn)
        for (let i = 0; i <= 120; i++) {
          turn.elapsed = (dur * i) / 120
          const pose = sampleKick(turn)
          const poseCheck = detectSkiCrossing(pose)
          assert.equal(
            poseCheck.crossed,
            false,
            `pose crossing ${poseCheck.summary} at deg=${deg} side=${side} diag=${diag} t=${pose.time.toFixed(3)} (${pose.phase})`,
          )
          const dir = pose.time < 0.5 ? turn.relative : -turn.relative
          stride(0, { ...motion(deg, dir), terrainYaw: turn.yaw, turn: pose, pace: 0 })
          const rigCheck = stride.skiCrossing()
          assert.equal(
            rigCheck.crossed,
            false,
            `rig crossing ${rigCheck.summary} at deg=${deg} side=${side} diag=${diag} t=${pose.time.toFixed(3)} (${pose.phase})`,
          )
        }
      }
    }
  }

  // 3. Also verify mid-stride walking entry (pace=1, nonzero stride phase) on 45° steep angles.
  const steepGrade = Math.tan((45 * Math.PI) / 180)
  for (const diag of [45, 65, 75, 90, 105, 120])
    for (const walkPhase of [0.8, 2.4]) {
      const turn = beginKick(diag / 90, steepGrade, 0)
      const dur = kickDuration(turn)
      for (let i = 0; i <= 80; i++) {
        turn.elapsed = (dur * i) / 80
        const pose = sampleKick(turn)
        const dir = pose.time < 0.5 ? turn.relative : -turn.relative
        stride(walkPhase, {
          ...motion(45, dir),
          terrainYaw: turn.yaw,
          turn: pose,
          pace: pose.time < 0.5 ? 1 : 0,
        })
        const rigCheck = stride.skiCrossing()
        assert.equal(
          rigCheck.crossed,
          false,
          `mid-stride crossing ${rigCheck.summary} at diag=${diag} phase=${walkPhase} t=${pose.time.toFixed(3)}`,
        )
      }
    }
})
test('skier pelvis stays upright and grounded during level and diagonal kick turns', async () => {
  const scene = new T.Scene()
  const stride = await tourer(
    scene,
    new GLTFLoader().parseAsync(readFileSync('assets/tourer.glb').buffer, ''),
  )
  const body = stride.root.children[0]
  for (const deg of [25, 36, 42])
    for (const diag of [90, 75, 65, 105]) {
      const grade = Math.tan((deg * Math.PI) / 180)
      const turn = beginKick(diag / 90, grade, 0)
      const dur = kickDuration(turn)
      let minY = Infinity,
        maxY = -Infinity
      for (let i = 0; i <= 80; i++) {
        turn.elapsed = (dur * i) / 80
        const pose = sampleKick(turn)
        const dir = pose.time < 0.5 ? turn.relative : -turn.relative
        stride(0, { ...motion(deg, dir), terrainYaw: turn.yaw, turn: pose, pace: 0 })
        const py = body.position.y
        minY = Math.min(minY, py)
        maxY = Math.max(maxY, py)
      }
      assert.ok(
        minY > 0.62,
        `pelvis dropped too low (${minY.toFixed(2)} m) at deg=${deg} diag=${diag}`,
      )
      assert.ok(
        maxY - minY < 0.28,
        `excessive vertical body dip (${(maxY - minY).toFixed(2)} m) at deg=${deg} diag=${diag}`,
      )
    }
})
test('kick turns reverse the skis one at a time and keep the weighted ski planted', () => {
  for (const grade of [0, 0.5, 1])
    for (const from of [-1, 1]) {
      const turn = beginKick(from, grade)
      const last = new Map()
      for (let i = 0; i <= 500; i++) {
        turn.elapsed = i * 0.01
        const pose = sampleKick(turn)
        const first = pose.leg(-from),
          second = pose.leg(from)
        assert.ok(first.height === 0 || second.height === 0)
        if (first.height > 0) assert.equal(second.skiYaw, (-from * Math.PI) / 2)
        if (second.height > 0) assert.equal(first.skiYaw, (from * Math.PI) / 2)
        for (const side of [-1, 1]) {
          const leg = pose.leg(side)
          if (leg.height > 0) {
            last.delete(side)
            continue
          }
          if (last.has(side)) assert.ok(Math.abs(last.get(side) - (leg.z - pose.shift)) < 1e-8)
          last.set(side, leg.z - pose.shift)
        }
      }
      const end = sampleKick(turn)
      assert.equal(end.done, true)
      assert.ok(Math.abs(end.yaw - (from * Math.PI) / 2) < 1e-8)
      assert.ok(end.shift > 0)
      assert.equal(end.blend, 0)
    }
})
test('kick mirrors a traverse across local uphill, even across the bearing wrap', () => {
  const rad = Math.PI / 2
  for (const heading of [-2, -1.92, -1, -0.38, 0, 0.7, 1, 1.8])
    for (const uphill of [-1.4, 0, 0.53]) {
      const turn = beginKick(heading, 0.8, uphill)
      const start = sampleKick(turn)
      turn.elapsed = 6
      const end = sampleKick(turn)
      const before = (heading - uphill) * rad,
        after = (turn.exit - uphill) * rad
      assert.ok(Math.abs(Math.cos(after) - Math.cos(before)) < 1e-10)
      assert.ok(Math.abs(Math.sin(after) + Math.sin(before)) < 1e-10)
      assert.ok(Math.abs(turn.sweep) <= Math.PI)
      assert.ok(Math.abs(Math.cos(start.yaw + turn.yaw + heading * rad) - 1) < 1e-10)
      assert.ok(Math.abs(Math.cos(end.yaw + turn.yaw + turn.exit * rad) - 1) < 1e-10)
      assert.ok(
        Math.abs(Math.cos((beginKick(turn.exit, 0.8, uphill).exit - heading) * rad) - 1) < 1e-10,
      )
      for (const side of [-1, 1]) {
        const foot = end.leg(side)
        assert.ok(Math.abs(foot.skiYaw - end.yaw) < 1e-10)
        assert.ok(Math.abs(foot.x - side * 0.122 * Math.cos(end.yaw)) < 1e-10)
        assert.ok(Math.abs(foot.z + side * 0.122 * Math.sin(end.yaw)) < 1e-10)
      }
    }
})
test('diagonal switchbacks keep climbing on W and maintain the planted foot', () => {
  for (const uphill of [-1.7, 0, 1.8])
    for (const side of [-1, 1]) {
      const heading = uphill + (side * 75) / 90
      const turn = beginKick(heading, 1, uphill)
      assert.ok(Math.abs(turn.sweep - (side * 150 * Math.PI) / 180) < 1e-9)
      const cmd = climbInput({ forward: true }, 45, turn.exit, 0.02, uphill)
      assert.equal(cmd.action, 'walk')
      assert.ok(
        Math.abs(Math.cos(((cmd.heading - uphill) * Math.PI) / 2) - Math.sin(Math.PI / 12)) < 1e-9,
      )
      const planted = new Map()
      for (let i = 0; i < 501; i++) {
        turn.elapsed = i * 0.01
        const pose = sampleKick(turn)
        for (const foot of [-1, 1]) {
          const leg = pose.leg(foot)
          if (leg.lift) {
            planted.delete(foot)
            continue
          }
          const pos = [leg.x, leg.z - pose.shift, leg.skiYaw]
          if (planted.has(foot))
            pos.forEach((v, j) => assert.ok(Math.abs(v - planted.get(foot)[j]) < 1e-9))
          planted.set(foot, pos)
        }
      }
    }
})
test('flat snow permits a half turn and an on-axis heading reflects onto itself', () => {
  for (const h of [-1.8, -0.4, 0, 1.2]) {
    assert.ok(Math.abs(Math.abs(beginKick(h, 0).exit - h) - 2) < 1e-9)
    assert.equal(beginKick(h, 0.45, h).sweep, 0)
    assert.ok(Math.abs(beginKick(h, 0.45, h + 2).sweep) < 1e-9)
  }
})

const keys = (...held) => readInput(held)
test('steering alone rotates in place, W retains the new bearing', () => {
  const left = climbInput(keys('left'), 20, 0, 0.25)
  assert.deepEqual(left, { heading: -0.25, action: 'rotate' })
  assert.deepEqual(climbInput(keys('forward'), 20, left.heading, 0.1), {
    heading: -0.25,
    action: 'walk',
  })
  assert.equal(climbInput(keys('right'), 20, left.heading, 0.25).heading, 0)
  assert.equal(climbInput(keys('left', 'right'), 40, 1, 0.1).action, 'stop')
  assert.deepEqual(climbInput(keys('brake'), 25, 0, 0.1), { heading: 0, action: 'back' })
  assert.equal(climbInput(keys('brake', 'forward'), 25, 0, 0.1).action, 'back')
  assert.equal(climbInput(keys(), 12, 0, 0.1).action, 'stop')
  // The brake command passes through step turns without planting a pivot.
  assert.deepEqual(stepTurn(null, keys('brake'), 20, 0.5, 0.1), {
    heading: 0.5,
    action: 'back',
    step: null,
  })
})
test('forward + steer bends the path continuously on either side of the slope', () => {
  const wrap = (h) => h - 4 * Math.floor((h + 2) / 4)
  for (const uphill of [-1.9, -0.3, 0, 0.9, 1.8])
    for (const side of ['left', 'right']) {
      const steer = side === 'left' ? 1 : -1
      let heading = uphill
      for (let i = 0; i < 60; i++) {
        const cmd = climbInput(keys(side, 'forward'), 20, heading, 1 / 60, uphill)
        assert.equal(cmd.action, 'walk')
        heading = cmd.heading
      }
      // One second of bending at 0.6 quarter-turns/s curves 0.6 quarter-turns,
      // in the steer direction, with no fixed target heading.
      const turned = wrap(heading - uphill)
      assert.ok(Math.abs(Math.abs(turned) - 0.6) < 1e-8)
      assert.equal(Math.sign(turned), -steer)
      // Releasing the steer keeps the new bearing and keeps walking.
      assert.deepEqual(climbInput(keys('forward'), 20, heading, 0.1, uphill), {
        heading,
        action: 'walk',
      })
      // Straight up a steep slope still slips.
      assert.equal(climbInput(keys('forward'), 40, uphill, 0.1, uphill).action, 'slip')
    }
})
test('bending too far uphill on steep snow slips at the critical ski pitch', () => {
  const uphill = 0,
    degrees = 40
  // From the safe diagonal, bending toward the fall line slips once the ski
  // pitch reaches the limit; bending away stays below it for a full second.
  let heading = uphill + 75 / 90,
    slipped = false
  for (let i = 0; i < 120 && !slipped; i++) {
    const cmd = climbInput(keys('left', 'forward'), degrees, heading, 1 / 60, uphill)
    heading = cmd.heading
    if (cmd.action === 'slip') slipped = true
    else assert.equal(cmd.action, 'walk')
  }
  assert.ok(slipped)
  let away = uphill + 75 / 90
  for (let i = 0; i < 60; i++) {
    const cmd = climbInput(keys('right', 'forward'), degrees, away, 1 / 60, uphill)
    away = cmd.heading
    assert.equal(cmd.action, 'walk')
    assert.ok(skiPitch(degrees, away, uphill) < 30)
  }
})
test('time scaling preserves elapsed time and bounds simulation steps', () => {
  for (let rate = 1; rate <= 50; rate++)
    for (const frame of [0, 1 / 60, 0.1]) {
      const { count, delta } = simulationSteps(frame, rate)
      assert.ok(delta <= 0.04 && Math.abs(count * delta - frame * rate) < 1e-9)
    }
})
test('manual descent can turn both ways, brake and start again', () => {
  const run = newRun()
  const step = (seconds, ...keys) => descend(run, 36, 'auto', seconds, readInput(keys))
  assert.ok(step(1, 'forward').speed > 0)
  assert.ok(step(1, 'left').dx > 0)
  assert.ok(step(2, 'right').dx < 0)
  const glide = step(2, 'forward')
  assert.ok(glide.speed > 3)
  assert.equal(step(3, 'brake').speed, 0)
  assert.equal(step(1, 'brake').dz, 0)
  assert.ok(step(1, 'forward').speed > 0)
})

test('generated summits are reproducible and top the playable terrain', () => {
  for (const seed of [1000, 7912, 5555, 9999]) {
    const t = mountainTour(seed)
    assert.equal(t.sample(t.peak, t.endZ), t.summit)
    assert.equal(t.sample(31, -22), mountainTour(seed).sample(31, -22))
    for (let x = -72; x <= 72; x++)
      for (let n = 0; n <= north; n++) assert.ok(t.sample(x, -n) <= t.summit)
  }
})
test('the back side never cuts a slot canyon along the ridge', () => {
  // The crest shares the flanks' floor clamp. Without it the back-side
  // descent drops below the surrounding plain and carves a straight
  // canyon with near-vertical walls along the ridge (15+ m deep).
  for (let seed = 1000; seed <= 9999; seed++) {
    const t = mountainTour(seed)
    for (let n = -t.endZ + 1; n <= north + 8; n++) {
      const x = t.ridge(n),
        crest = t.height(x, -n)
      for (const dx of [-8, -6, -4, 4, 6, 8])
        assert.ok(t.height(x + dx, -n) - crest < 6, `seed ${seed} n ${n} dx ${dx}`)
    }
  }
})
test('every selectable seed admits a connected W / diagonal route below the climb limit', () => {
  for (let seed = 1000; seed <= 9999; seed++) {
    const t = mountainTour(seed)
    let x = 0
    for (let n = 1; n <= -t.endZ; n++) {
      const next = Math.round(t.ridge(n))
      assert.ok(Math.abs(next - x) <= 1)
      assert.ok(t.slope(next, -n).angle < limit)
      assert.ok(t.slope((next + x) / 2, 0.5 - n).angle < limit)
      assert.ok(t.sample(next, -n) > t.sample(x, 1 - n))
      x = next
    }
    assert.equal(x, t.peak)
  }
})
test('demo follows the spine to the goal', () => {
  for (let seed = 1000; seed <= 9999; seed += 137) {
    const t = mountainTour(seed)
    let x = 0,
      z = 0
    for (let i = 0; i < 800 && Math.hypot(t.peak - x, t.endZ - z) > 2; i++) {
      const a = (t.guide(x, z) * Math.PI) / 2
      x += 0.25 * Math.sin(a)
      z = Math.max(t.endZ, z - 0.25 * Math.cos(a))
      assert.ok(t.slope(x, z).angle < limit)
    }
    assert.ok(Math.hypot(t.peak - x, t.endZ - z) <= 2)
  }
})

test('neutral glide goes downhill across all aspects including north-facing slopes', () => {
  for (const [dx, dz] of [
    [0.5, 0],
    [-0.4, 0],
    [0, 0.6],
    [0.4, -0.3],
    [-0.3, 0.5],
  ]) {
    const slope = { dx, dz }
    const frame = descend(
      newRun(),
      (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI,
      'auto',
      0.5,
      keys('forward'),
      slope,
    )
    const p = projectGlide(frame.dx, frame.dz, frame.pitch, frame.yaw)
    assert.ok(p.x * dx + p.z * dz < 0)
    assert.ok(Math.abs(p.x * dz - p.z * dx) < 1e-8)
  }
})
test('crossing an aspect change preserves heading and turns gradually', () => {
  const run = newRun()
  const step = (slope, dt) => descend(run, 25, 'auto', dt, keys('forward'), slope)
  const before = step({ dx: 0, dz: -0.5 }, 1)
  const bend = step({ dx: -0.5, dz: 0 }, 1 / 60)
  assert.ok(Math.abs(wrapAngle(bend.yaw + bend.angle - before.yaw - before.angle)) < 0.05)
  const after = step({ dx: -0.5, dz: 0 }, 2)
  assert.ok(Math.abs(after.angle) < 0.02)
})

test('balance tracks local pitch and rotation crosses the same limit in either direction', () => {
  for (const uphill of [-1.8, 0, 0.37, 1.92])
    for (const sign of [-1, 1]) {
      assert.ok(skiPitch(42, uphill + sign, uphill) < 1e-8)
      const key = keys(sign > 0 ? 'left' : 'right')
      for (const axis of [uphill, uphill + 2]) {
        const current = axis + 0.51 * sign
        assert.ok(skiPitch(39, current, uphill) < 30)
        const cmd = climbInput(key, 39, current, 0.05, uphill)
        assert.equal(cmd.action, 'slip')
        assert.ok(skiPitch(39, cmd.heading, uphill) >= 30)
        assert.equal(climbInput(keys('forward'), 39, cmd.heading, 0.01, uphill).action, 'slip')
        assert.equal(climbInput(keys(), 39, cmd.heading, 0.01, uphill).action, 'stop')
        assert.equal(climbInput(key, 30, axis + 0.01 * sign, 0.03, uphill).action, 'slip')
        assert.equal(climbInput(key, 29, axis + 0.01 * sign, 0.03, uphill).action, 'rotate')
      }
    }
})

test('a short tap on level snow starts a full stroke, then coasts', () => {
  const run = newRun()
  const step = (dt, ...held) => descend(run, 0, 'auto', dt, keys(...held))
  assert.equal(step(0.2).speed, 0)
  const first = step(1 / 120, 'forward')
  assert.ok(first.push > 0 && !first.tuck)
  const glide = step(0.31)
  assert.ok(glide.dz > 0 && glide.speed > 0.5 && glide.push > 0.95)
  const paused = { ...run }
  step(0)
  assert.deepEqual(run, paused)
  assert.ok(step(0.2).lift > 0)
  const finish = step(0.2)
  assert.equal(finish.push, 0)
  assert.ok(step(0.3).speed < finish.speed)
  assert.equal(step(0.1, 'forward').pushSide, -first.pushSide)
  assert.equal(step(0.5, 'brake', 'forward').speed, 0)
  assert.equal(step(0.5).dz, 0)
})

test('skating from rest clears a 10 degree uphill lip without turning back', () => {
  for (const hz of [30, 60, 120]) {
    const run = newRun()
    descend(run, 0, 'auto', 0.1, keys(), { dx: 0, dz: 0 })
    const uphill = { dx: 0, dz: Math.tan(Math.PI / 18) }
    let distance = 0
    for (let i = 0; i < 4 * hz; i++) {
      const frame = descend(run, 10, 'auto', 1 / hz, keys('forward'), uphill)
      const glide = projectGlide(frame.dx, frame.dz, frame.pitch, frame.yaw)
      assert.ok(glide.z >= 0)
      distance += glide.z
    }
    assert.ok(distance > 8)
    assert.ok(run.speed > 2)
  }
})

test('held skating alternates legs, steers and switches to tuck on slopes', () => {
  const run = newRun()
  const skate = (dt) => descend(run, 2, 'auto', dt, keys('forward', 'left'))
  const first = skate(0.2)
  const second = skate(0.66)
  assert.equal(first.pushSide, -second.pushSide)
  assert.ok(second.speed > first.speed && second.dx > 0)
  const atLimit = descend(run, 10, 'auto', 0.1, keys('forward'))
  assert.ok(atLimit.push > 0 && !atLimit.tuck)
  const steep = descend(run, 10.01, 'auto', 0.1, keys('forward'))
  assert.ok(steep.tuck && !steep.push)
  assert.equal(descend(newRun(), 0, 'auto', 2).speed, 0)
})

test('step turns keep the loaded foot planted and finish parallel across north and south', () => {
  for (const sign of [-1, 1]) {
    const input = keys(sign > 0 ? 'right' : 'left')
    const start = 1.97 * sign
    let heading = start,
      step = null
    for (let i = 1; i <= 44; i++) {
      const cmd = stepTurn(step, input, 20, heading, 0.01)
      heading = cmd.heading
      step = cmd.step
      assert.equal(cmd.action, 'rotate')
      if (!step) continue
      assert.equal(step.side, sign)
      assert.ok(step.inside * step.outside === 0)
      const yaw = (-heading * Math.PI) / 2
      if (step.time < 0.52)
        assert.ok(Math.abs(Math.sin((yaw + step.spread + (start * Math.PI) / 2) / 2)) < 1e-8)
      if (step.time > 0.44)
        assert.ok(Math.abs(Math.sin((yaw + ((start + (sign * 8) / 90) * Math.PI) / 2) / 2)) < 1e-8)
      if (step.inside) assert.ok(step.shift * sign < 0)
      if (step.outside) assert.ok(step.shift * sign > 0)
    }
    assert.equal(step, null)
    assert.ok(Math.abs(heading - (start + sign * (8 / 90 - 4))) < 1e-8)
  }
})
test('releasing a partial step finishes the trailing foot without extra steering', () => {
  let cmd = stepTurn(null, keys('left'), 15, 0, 0.08)
  const bearing = cmd.heading
  assert.ok(bearing < 0 && bearing > -8 / 90)
  for (let i = 0; i < 50; i++) {
    cmd = stepTurn(cmd.step, keys(), 15, cmd.heading, 0.01)
    assert.equal(cmd.heading, bearing)
  }
  assert.equal(cmd.step, null)
  assert.equal(cmd.action, 'stop')
})
test('step turns hand forward + steer over to continuous bending', () => {
  // Each frame curves the heading by bend/60 quarter-turns while walking,
  // with no step-turn pivot and no fixed target.
  let heading = 0
  for (let i = 0; i < 10; i++) {
    const cmd = stepTurn(null, keys('forward', 'right'), 20, heading, 1 / 60)
    assert.equal(cmd.action, 'walk')
    assert.equal(cmd.step, null)
    assert.ok(Math.abs(cmd.heading - (heading + 0.01)) < 1e-9)
    heading = cmd.heading
  }
  const slip = stepTurn(null, keys('right'), 30, -0.01, 0.1)
  assert.equal(slip.action, 'slip')
  assert.equal(slip.step, null)
})

test('a hard impact rebounds farther, while a glancing blow retains sideways momentum', () => {
  function crash(x, z, hz = 60, slope = { dx: 0, dz: 0 }) {
    const m = impactMotion(x, z, 0, -1)
    assert.ok(m.z < 0 && m.speed < Math.hypot(x, z))
    const initial = { ...m }
    let X = 0,
      Z = 0
    for (let i = 0; i < hz * 6; i++) {
      const { dx, dz } = slideBody(m, slope, 1 / hz)
      X += dx
      Z += dz
    }
    assert.equal(m.speed, 0)
    assert.ok(m.rest > 0)
    return { X, Z, initial }
  }
  const slow = crash(0, 4),
    fast = crash(0, 16),
    glance = crash(12, 7)
  assert.ok(fast.Z < slow.Z * 5)
  assert.ok(fast.initial.kickZ > slow.initial.kickZ)
  assert.ok(glance.X > 3 && glance.initial.spin !== 0)
  assert.equal(crash(-12, 7).X, -glance.X)
  assert.ok(Math.abs(crash(12, 7, 30).X - crash(12, 7, 120).X) < 1e-8)
  assert.ok(crash(12, 7, 60, { dx: 0, dz: -0.45 }).Z > glance.Z)
})

test('reverse travel obeys the grip limit for rotated uphill bearings', () => {
  for (const uphill of [0, 0.6, -1.3]) {
    for (const relative of [0, 2]) {
      for (const degrees of [29.99, 30, 35]) {
        const heading = uphill + relative
        for (const input of [{ forward: true }, { brake: true }]) {
          const result = stepTurn(null, input, degrees, heading, 0.1, uphill)
          assert.equal(result.action, degrees < 30 ? (input.brake ? 'back' : 'walk') : 'slip')
        }
      }
    }
    assert.equal(stepTurn(null, { brake: true }, 35, uphill + 1, 0.1, uphill).action, 'back')
  }
})

test('omitted descent steering behaves like zero steering over successive steps', () => {
  const partial = newRun()
  const explicit = newRun()
  for (let i = 0; i < 120; i++) {
    assert.deepEqual(
      descend(partial, 30, 'auto', 0.016, { forward: true }),
      descend(explicit, 30, 'auto', 0.016, { forward: true, steer: 0 }),
    )
    assert.deepEqual(partial, explicit)
    assert.ok(Number.isFinite(partial.speed))
  }
})
