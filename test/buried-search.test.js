import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBuriedScenario, SCENARIO } from '../src/sim/buried-scenario.js'
import { createBuriedSearch, MARK_TOLERANCE, SEARCH_DURATION } from '../src/sim/buried-search.js'
import { createLvsReceiver, fieldStrength, formatRange, LVS } from '../src/sim/lvs.js'

// --- LVS magnetic near-field model ---

const vertical = { x: 0, y: 1, z: 0 }
const horizontal = { x: 1, y: 0, z: 0 }
const origin = { x: 0, y: 0, z: 0 }

test('lvs field strength drops eightfold when distance doubles along one ray', () => {
  const near = fieldStrength(origin, vertical, { x: 0, y: 0, z: 5 })
  const far = fieldStrength(origin, vertical, { x: 0, y: 0, z: 10 })
  assert.ok(Math.abs(near / far - 8) < 1e-6, `expected 8x drop, got ${near / far}`)
})

test('lvs axial field is twice the equatorial field at the same distance', () => {
  // Axial: receiver along the antenna axis. Equatorial: receiver perpendicular.
  const axial = fieldStrength(origin, vertical, { x: 0, y: 6, z: 0 })
  const equatorial = fieldStrength(origin, vertical, { x: 6, y: 0, z: 0 })
  assert.ok(Math.abs(axial / equatorial - 2) < 1e-6, `expected 2:1, got ${axial / equatorial}`)
})

test('lvs magnitude is invariant to receiver rotation (three-axis recombination)', () => {
  const t = { position: origin, axis: vertical }
  const pos = { x: 3, y: 1.2, z: 4 }
  const forward = { x: 0, z: -1 }
  const a = createLvsReceiver()
  const ra = a.update(0.1, t, { position: pos, forward })
  // Rotate the receiver 90°: same position, different forward axis.
  const b = createLvsReceiver()
  const rb = b.update(0.1, t, { position: pos, forward: { x: 1, z: 0 } })
  assert.ok(Math.abs(ra.strength - rb.strength) < 1e-9, 'strength must not depend on heading')
})

test('lvs strength stays bounded near the antenna (minimum radius clamp)', () => {
  const at = fieldStrength(origin, vertical, { x: 0, y: 0, z: 0 })
  const atTiny = fieldStrength(origin, vertical, { x: 1e-6, y: 0, z: 0 })
  assert.ok(Number.isFinite(at) && at > 0, 'field at the antenna is finite')
  assert.ok(Math.abs(at - atTiny) < 1e-6, 'near-zero samples clamp to the same bounded value')
  // The clamped strength corresponds to the minimum radius, not infinity.
  const clamped = fieldStrength(origin, vertical, { x: 0, y: 0, z: LVS.minRadius })
  assert.ok(Math.abs(at - clamped) < 1e-6)
})

test('lvs range is approximate, never the exact target distance', () => {
  const t = { position: origin, axis: vertical }
  const rx = createLvsReceiver()
  // Directly above a vertical transmitter at 5 m: axial factor makes the
  // estimated range read low (5 / cbrt(2) ~= 3.97), not the exact 5 m.
  const reading = rx.update(0.1, t, { position: { x: 0, y: 5, z: 0 }, forward: { x: 0, z: -1 } })
  assert.ok(reading.range !== null)
  assert.ok(Math.abs(reading.range - 5) > 0.5, `range ${reading.range} must not equal 5 m exactly`)
  assert.ok(reading.range < 5, 'axial orientation reads low')
})

test('lvs arrow follows the field, not the exact bearing (no shortcut)', () => {
  // Horizontal transmitter, receiver on the equatorial z-axis: the horizontal
  // field points along x while the true bearing to the transmitter is along -z.
  const t = { position: origin, axis: horizontal }
  const rx = createLvsReceiver()
  const reading = rx.update(0.1, t, { position: { x: 0, y: 0, z: 6 }, forward: { x: 0, z: -1 } })
  assert.ok(reading.arrow, 'arrow present in coarse search')
  // Device frame: forward = -z (toward transmitter). If the arrow were the
  // exact bearing it would read (0, +1). The flux line points along x instead.
  assert.ok(
    Math.abs(reading.arrow.y) < 0.5,
    `arrow must not be the exact bearing: ${JSON.stringify(reading.arrow)}`,
  )
})

test('lvs arrow direction changes as the receiver moves around the transmitter', () => {
  const t = { position: origin, axis: vertical }
  const rx = createLvsReceiver()
  const east = rx.update(0.1, t, { position: { x: 8, y: 1, z: 0 }, forward: { x: 0, z: -1 } })
  const north = rx.update(0.1, t, { position: { x: 0, y: 1, z: -8 }, forward: { x: 0, z: -1 } })
  assert.ok(east.arrow && north.arrow)
  const dot = east.arrow.x * north.arrow.x + east.arrow.y * north.arrow.y
  assert.ok(dot < 0.9, 'arrow direction differs between positions')
})

test('lvs signal cuts off hard at 30 m — no signal, arrow or range beyond', () => {
  // Equatorial geometry (horizontal antenna, receiver perpendicular) makes the
  // estimated range equal the exact distance, so thresholds map directly.
  const t = { position: origin, axis: horizontal }
  const rx = createLvsReceiver()
  // Settle the low-pass filter at each distance so readings reflect it fully.
  const at = (d) => {
    let r
    for (let i = 0; i < 40; i++) {
      r = rx.update(0.1, t, { position: { x: 0, y: 0, z: d }, forward: { x: 0, z: -1 } })
    }
    return r
  }
  // Inside the cutoff: signal, range and arrow all present.
  assert.equal(at(20).active, true)
  assert.ok(at(29).arrow, 'arrow present inside the cutoff')
  // Exactly at the cutoff the signal holds and must not alternate frame to
  // frame (guards the strict loss comparison).
  assert.equal(at(LVS.acquire).active, true, 'signal holds exactly at 30 m')
  // Beyond the cutoff: no signal, no arrow, no range (the UI also gates beeps
  // on `active`, so nothing is heard either).
  const beyond = at(LVS.acquire + 1)
  assert.equal(beyond.active, false)
  assert.equal(beyond.arrow, null)
  assert.equal(beyond.range, null)
  assert.equal(at(200).active, false)
  // Fine search keeps its hysteresis band.
  assert.equal(at(LVS.fineEnter - 0.5).fine, true)
  assert.equal(at((LVS.fineEnter + LVS.fineExit) / 2).fine, true, 'holds inside hysteresis band')
  assert.equal(at(LVS.fineExit + 1).fine, false)
})

test('lvs walking out past 30 m drops the signal, arrow and range', () => {
  const t = { position: origin, axis: horizontal }
  const rx = createLvsReceiver()
  const dt = 1 / 60
  let pos = { x: 0, y: 0, z: 25 }
  let sawActive = false
  let droppedAt = null
  for (let i = 0; i < 60 * 8; i++) {
    const reading = rx.update(dt, t, { position: pos, forward: { x: 0, z: 1 } })
    if (reading.active) {
      sawActive = true
      assert.ok(reading.arrow, 'arrow present while active')
    } else if (sawActive && droppedAt === null) {
      droppedAt = pos.z
      assert.equal(reading.arrow, null, 'no arrow after the cutoff')
      assert.equal(reading.range, null, 'no range after the cutoff')
    }
    pos = { x: 0, y: 0, z: pos.z + 2 * dt } // walking away at 2 m/s
  }
  assert.ok(sawActive, 'signal was active inside 30 m')
  assert.ok(droppedAt !== null, 'signal never dropped while walking out')
  assert.ok(droppedAt > 29 && droppedAt < 32, `dropped at ${droppedAt} m, expected ~30 m`)
})

test('lvs formatRange renders metres, tenths in fine search, and dashes when lost', () => {
  assert.equal(formatRange(null, false), '--')
  assert.equal(formatRange(12.4, false), '12')
  assert.equal(formatRange(2.34, true), '2.3')
})

// --- Buried Search round state ---

/** Deterministic injectable monotonic clock (seconds). */
function fakeClock() {
  let t = 0
  return { now: () => t, advance: (dt) => (t += dt) }
}

test('search clock expires at 900 s and checks expiry before accepting a mark', () => {
  const clock = fakeClock()
  const s = createBuriedSearch({ now: clock.now })
  s.setTarget(0, 0)
  s.begin()
  clock.advance(SEARCH_DURATION - 1)
  s.update()
  assert.equal(s.phase, 'searching')
  assert.equal(s.remaining(), 1)
  clock.advance(1)
  s.update()
  assert.equal(s.phase, 'expired')
  assert.equal(s.remaining(), 0)
  const result = s.mark(0, 0)
  assert.equal(result.accepted, false)
  assert.equal(result.reason, 'expired')
})

test('search pause stops the clock and resume continues without charging paused time', () => {
  const clock = fakeClock()
  const s = createBuriedSearch({ now: clock.now })
  s.setTarget(0, 0)
  s.begin()
  clock.advance(10)
  assert.equal(s.elapsed(), 10)
  s.pause()
  assert.equal(s.phase, 'paused')
  clock.advance(60) // paused: not charged
  assert.equal(s.elapsed(), 10)
  s.resume()
  clock.advance(5)
  assert.equal(s.elapsed(), 15)
})

test('search mark scores horizontal distance against the tolerance', () => {
  const clock = fakeClock()
  const s = createBuriedSearch({ now: clock.now })
  s.setTarget(10, 10)
  s.begin()
  // Outside tolerance: neutral miss, round continues.
  const miss = s.mark(10 + MARK_TOLERANCE + 0.01, 10)
  assert.equal(miss.accepted, true)
  assert.equal(miss.hit, false)
  assert.equal(miss.error, null, 'a miss gives no error distance')
  assert.equal(s.phase, 'searching')
  // Boundary: exactly at tolerance counts as a hit.
  const edge = s.mark(10 + MARK_TOLERANCE, 10)
  assert.equal(edge.hit, true)
  assert.equal(s.phase, 'found')
  assert.ok(Math.abs(s.finalError - MARK_TOLERANCE) < 1e-9)
})

test('search field view latches the assisted flag even when switched off later', () => {
  const clock = fakeClock()
  const s = createBuriedSearch({ now: clock.now })
  s.setTarget(0, 0)
  s.begin()
  assert.equal(s.assisted, false)
  s.setField('2d')
  assert.equal(s.assisted, true)
  s.setField('off')
  assert.equal(s.assisted, true, 'assistance stays latched for the attempt')
  assert.equal(s.field, 'off')
})

test('search a fresh round resets phase, clock and assistance for retry', () => {
  const clock = fakeClock()
  const s = createBuriedSearch({ now: clock.now })
  s.setTarget(0, 0)
  s.begin()
  s.setField('3d')
  clock.advance(30)
  s.mark(0, 0)
  assert.equal(s.phase, 'found')
  // A retry is a new instance over the same seed; verify a fresh round state.
  const retry = createBuriedSearch({ now: clock.now })
  retry.setTarget(0, 0)
  assert.equal(retry.phase, 'preparing')
  assert.equal(retry.elapsed(), 0)
  assert.equal(retry.assisted, false)
  retry.begin()
  assert.equal(retry.phase, 'searching')
})

// --- Seeded scenario generation ---

test('scenario is deterministic: identical seeds reproduce deposit, pose and start', () => {
  const a = createBuriedScenario(1234)
  const b = createBuriedScenario(1234)
  assert.equal(a.seed, b.seed)
  assert.deepEqual(a.burial, b.burial)
  assert.deepEqual(a.start, b.start)
  assert.deepEqual(a.slide.origin, b.slide.origin)
  assert.equal(a.slide.seed, b.slide.seed)
  // The settled deposit matches too.
  for (const [x, z] of [
    [a.burial.x, a.burial.z],
    [a.start.x, a.start.z],
    [0, -30],
  ]) {
    assert.equal(a.coverAt(x, z), b.coverAt(x, z))
    assert.equal(a.settledHeightAt(x, z), b.settledHeightAt(x, z))
  }
})

test('scenario burial site has sufficient new snow and a walkable search area', () => {
  for (const seed of [1000, 1001, 1002, 1003, 1004, 1005]) {
    const sc = createBuriedScenario(seed)
    const cover = sc.coverAt(sc.burial.x, sc.burial.z)
    assert.ok(cover >= SCENARIO.minCover, `seed ${seed} cover ${cover} >= ${SCENARIO.minCover}`)
    // The transmitter sits below the settled surface, inside the deposit.
    assert.ok(sc.burial.transmitterY < sc.burial.surfaceY)
    assert.ok(sc.burial.depth >= SCENARIO.minBurialDepth)
    assert.ok(sc.burial.depth <= SCENARIO.maxBurialDepth)
    // Antenna axis is a unit vector.
    const n = Math.hypot(sc.burial.axis.x, sc.burial.axis.y, sc.burial.axis.z)
    assert.ok(Math.abs(n - 1) < 1e-6)
  }
})

test('scenario start is reachable, in bounds and not too close to the target', () => {
  for (let seed = 1000; seed < 1020; seed++) {
    const sc = createBuriedScenario(seed)
    const dist = Math.hypot(sc.burial.x - sc.start.x, sc.burial.z - sc.start.z)
    assert.ok(dist >= SCENARIO.minStartDistance, `seed ${seed} start distance ${dist}`)
    assert.ok(dist <= SCENARIO.maxStartDistance + 1)
    assert.ok(sc.start.x >= -80 && sc.start.x <= 80)
    assert.ok(sc.start.z >= -136 && sc.start.z <= 8)
  }
})

test('scenario falls back to a tested seed and always returns a playable round', () => {
  // A seed that cannot place a release still yields the fallback scenario.
  const sc = createBuriedScenario(SCENARIO.fallbackSeed)
  assert.equal(sc.seed, SCENARIO.fallbackSeed)
  assert.ok(sc.coverAt(sc.burial.x, sc.burial.z) >= SCENARIO.minCover)
  // Many ordinary seeds resolve without needing the fallback.
  let fallbacks = 0
  for (let seed = 2000; seed < 2040; seed++) {
    if (createBuriedScenario(seed).seed !== seed) fallbacks++
  }
  assert.ok(fallbacks < 40, 'most seeds produce their own scenario')
})

test('scenario signal minimum lies within the mark tolerance (fair rounds)', () => {
  // Pinpointing the strongest signal must land inside the 1 m mark tolerance.
  for (const seed of [1000, 1001, 1002, 1003]) {
    const sc = createBuriedScenario(seed)
    const t = {
      position: { x: sc.burial.x, y: sc.burial.transmitterY, z: sc.burial.z },
      axis: sc.burial.axis,
    }
    let best = null
    for (let ox = -2; ox <= 2; ox += 0.5) {
      for (let oz = -2; oz <= 2; oz += 0.5) {
        const px = sc.burial.x + ox,
          pz = sc.burial.z + oz
        const pose = {
          position: { x: px, y: sc.settledHeightAt(px, pz) + 1, z: pz },
          forward: { x: 0, z: -1 },
        }
        const rx = createLvsReceiver()
        let reading
        for (let k = 0; k < 8; k++) reading = rx.update(0.1, t, pose)
        const range = reading.range ?? Infinity
        if (!best || range < best.range) best = { range, ox, oz }
      }
    }
    assert.ok(
      Math.hypot(best.ox, best.oz) <= MARK_TOLERANCE,
      `seed ${seed} signal minimum offset ${Math.hypot(best.ox, best.oz).toFixed(2)}m`,
    )
  }
})

test('scenario size option scales the debris footprint and stays valid', () => {
  // Measure the deposit footprint (cells with meaningful cover) for one seed.
  // The grid covers the largest slider size (4x) without clipping.
  const footprint = (sc) => {
    let cells = 0
    for (let x = -180; x <= 180; x += 1)
      for (let z = -200; z <= 60; z += 1) if (sc.coverAt(x, z) >= 0.3) cells++
    return cells
  }
  const small = createBuriedScenario(1000, { size: 0.6 })
  const base = createBuriedScenario(1000, { size: 1 })
  const large = createBuriedScenario(1000, { size: 1.8 })
  const huge = createBuriedScenario(1000, { size: 4 })
  const fSmall = footprint(small)
  const fBase = footprint(base)
  const fLarge = footprint(large)
  const fHuge = footprint(huge)
  assert.ok(fSmall < fBase, `small (${fSmall}) should be smaller than base (${fBase})`)
  assert.ok(fLarge > fBase, `large (${fLarge}) should be larger than base (${fBase})`)
  assert.ok(fHuge > fLarge, `huge (${fHuge}) should be larger than large (${fLarge})`)
  // Size is echoed into slide.options so the live replay matches the headless preview.
  assert.equal(large.slide.options.size, 1.8)
  assert.equal(large.size, 1.8)
  assert.equal(huge.slide.options.size, 4)
  assert.equal(huge.size, 4)
  // Every size in the slider range yields a valid, concealed burial site.
  for (const size of [0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4]) {
    const sc = createBuriedScenario(1000 + Math.round(size * 10), { size })
    assert.ok(sc.coverAt(sc.burial.x, sc.burial.z) >= SCENARIO.minCover, `size ${size} cover`)
  }
  // Sim-level default (no size) matches size = 1 exactly; the HUD slider
  // defaults to 3 but always passes the size explicitly.
  const def = createBuriedScenario(1000)
  assert.equal(footprint(def), fBase)
})

test('lvs arrow resolves its 180° ambiguity within the first metre of walking', () => {
  // Realistic geometry: transmitter buried 1.5 m down with a tilted antenna,
  // receiver on the surface 12 m away, facing and walking straight at it.
  // The raw flux direction points away from a buried transmitter, so the
  // arrow starts backwards and must flip once the receiver has travelled
  // resolveDistance while the signal strengthened against it.
  const tilt = (30 * Math.PI) / 180
  const t = {
    position: origin,
    axis: { x: 0, y: Math.cos(tilt), z: Math.sin(tilt) },
  }
  const rx = createLvsReceiver()
  const fwd = { x: 0, z: -1 } // facing the transmitter
  let pos = { x: 0, y: 1.5, z: 12 }
  const dt = 1 / 60
  let firstToward = null
  let finalY = null
  for (let i = 0; i < 60 * 6; i++) {
    const reading = rx.update(dt, t, { position: pos, forward: fwd })
    if (reading.arrow) {
      // Device frame: y > 0 means the arrow points along the facing
      // direction — here, toward the transmitter straight ahead.
      if (reading.arrow.y > 0.3 && firstToward === null) firstToward = i * dt
      finalY = reading.arrow.y
    }
    pos = { x: 0, y: 1.5, z: pos.z - 2 * dt }
  }
  assert.ok(firstToward !== null, 'arrow never pointed toward the transmitter')
  assert.ok(firstToward < 1.5, `arrow took ${firstToward}s to correct itself`)
  assert.ok(finalY > 0.3, `arrow did not stay corrected (final device y ${finalY})`)
})

test('lvs arrow stays corrected when walking away after resolving', () => {
  // Once resolved, walking away from the transmitter must not flip the arrow
  // back: the signal drops while moving against the (now correct) arrow.
  const tilt = (30 * Math.PI) / 180
  const t = {
    position: origin,
    axis: { x: 0, y: Math.cos(tilt), z: Math.sin(tilt) },
  }
  const rx = createLvsReceiver()
  let pos = { x: 0, y: 1.5, z: 12 }
  const dt = 1 / 60
  // Walk toward the transmitter until the arrow points at it (device y > 0
  // while facing it), then turn around and walk away facing away.
  let resolved = false
  for (let i = 0; i < 60 * 4 && !resolved; i++) {
    const reading = rx.update(dt, t, { position: pos, forward: { x: 0, z: -1 } })
    if (reading.arrow?.y > 0.3) resolved = true
    pos = { x: 0, y: 1.5, z: pos.z - 2 * dt }
  }
  assert.ok(resolved, 'arrow never resolved while walking toward')
  // Now face away and walk away; the world-frame arrow must keep pointing
  // toward the transmitter, i.e. opposite the new facing (device y < 0).
  let finalY = null
  for (let i = 0; i < 60 * 3; i++) {
    const reading = rx.update(dt, t, { position: pos, forward: { x: 0, z: 1 } })
    if (reading.arrow) finalY = reading.arrow.y
    pos = { x: 0, y: 1.5, z: pos.z + 2 * dt }
  }
  assert.ok(finalY < -0.3, `arrow flipped back while walking away (final device y ${finalY})`)
})
