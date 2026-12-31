import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { riskTexture, updateRiskWind } from '../src/render/risk-texture.js'
import { avalanche } from '../src/render/avalanche.js'
import {
  release,
  routeSlide,
  intersectsSlide,
  startFall,
  advanceFall,
  carry,
  burial,
} from '../src/sim/avalanche-sim.js'
import { snowLedger } from '../src/sim/snow-ledger.js'
import { snowTransport } from '../src/sim/snow-transport.js'
import {
  likelihood,
  releaseChance,
  scenarios,
  buildRiskMap,
  riskMapRows,
  evaluateLikelihood,
  windDirections,
  evaluateRemoteTrigger,
  loadLogOdds,
} from '../src/sim/likelihood.js'
import { mountainTour } from '../src/sim/mountain.js'
import { makeRandom } from '../src/sim/random.js'
import { BoxLayer, ChunkLayer, gridDepth } from '../src/sim/snow-grid.js'
import { tutorialTerrain } from '../src/ui/tutorial/terrain.js'
import { skiTracks } from '../src/render/tracks.js'
import { loadDictionary } from '../src/i18n/core.js'

// Sim modules translate through the pure i18n core, which loads no dictionary
// at import time (the browser bootstrap's top-level await used to do this
// transitively). Tests asserting translated strings (e.g. slide names) must
// load a dictionary explicitly; this restores the pre-split environment for
// the whole file.
before(async () => {
  await loadDictionary('en')
})

function trackFixture() {
  const tracks = skiTracks()
  const visit = (x, z) => tracks.refresh({ x: -x, y: -z })
  function depth(x, z) {
    const { data, width } = tracks.texture.image
    const px = Math.floor(((x - tracks.origin.x) * width) / tracks.span)
    const pz = Math.floor(((z - tracks.origin.y) * width) / tracks.span)
    return data[pz * width + px]
  }
  return { tracks, visit, depth }
}

test('release scale depends on slope, snowpack and fracture type', () => {
  const random = () => 0.5
  for (const kind of ['wide', 'pocket', 'loose']) {
    const flat = release(0, { kind, random }),
      mid = release(22.5, { kind, random }),
      high = release(38, { kind, random })
    for (const key of ['strength', 'width', 'runout', 'blocks', 'clouds', 'volume']) {
      assert.equal(flat[key], 0)
      assert.ok(high[key] > mid[key] && mid[key] > 0)
    }
  }
  const settled = release(38, { scenario: 'settled', random })
  const storm = release(38, { scenario: 'storm', random })
  assert.equal(settled.kind, 'pocket')
  assert.equal(storm.kind, 'wide')
  assert.ok(storm.depth > settled.depth && storm.volume > settled.volume)
  const loose = release(38, { kind: 'loose', random })
  assert.ok(loose.width < settled.width && loose.spread > storm.spread)
  assert.ok(release(38, { kind: 'wide', random: () => 0.1 }).width < storm.width)
})
test('runout loses energy on the flat and bends toward lower terrain', () => {
  const slide = release(39, { kind: 'wide', random: () => 0.5 })
  const open = routeSlide(slide, (x, z) => -0.8 * z)
  const valley = routeSlide(slide, (x, z) => -0.8 * Math.min(10, z))
  const bend = routeSlide(slide, (x, z) => -0.8 * z - 0.25 * x)
  assert.ok(valley.dist > 10 && valley.dist < open.dist)
  assert.ok(bend.path[16] > 0)
  assert.ok(open.times.every((time, i) => !i || time > open.times[i - 1]))
  assert.equal(routeSlide(slide, (x, z) => z).dist, 0)
})
test('the moving footprint and skier transport follow a curved flow', () => {
  const model = release(38, { kind: 'loose', random: () => 0.5 })
  const path = routeSlide(model, (x, z) => -0.8 * z - 0.7 * x)
  const e = {
    ...model,
    ...path,
    x0: 0,
    z0: 0,
    age: 1,
    open: model.width / 2,
    front: 12 / path.project,
  }
  assert.equal(intersectsSlide(e, { x: path.path[10], z: 10 }), true)
  assert.equal(intersectsSlide(e, { x: -5, z: 10 }), false)
  const skier = startFall({ ...e, front: 0 })
  assert.ok(carry(skier, e) > 0 && skier.lateral > 0)
})

test('a slide stays on the snow, pauses, restarts at the skier and clears', () => {
  const snow = {
    offset: new T.Vector2(),
    height: () => 0,
    scar: { value: new T.Vector4() },
    front: { value: 0 },
  }
  const scene = new T.Scene(),
    fx = avalanche(scene, snow)
  fx.trigger(45, { x: 1, z: 0 })
  const first = fx.advance(0.5)
  assert.deepEqual(fx.advance(0), first)
  snow.offset.set(-2, -3)
  fx.advance(0.25)
  assert.equal(snow.scar.value.x, -1)
  assert.equal(snow.scar.value.y, -3)
  fx.trigger(24, { x: 0.3, z: 0.1 }, 0, { kind: 'pocket', random: () => 0.5 })
  fx.advance(0.2)
  assert.equal(snow.scar.value.x, 0.3)
  assert.equal(snow.scar.value.y, 0.1)
  assert.equal(fx.advance(30), undefined)
  assert.equal(snow.scar.value.w, 0)
  assert.equal(scene.children[0].visible, false)
  fx.trigger(0, { x: 1, z: 0 })
  assert.equal(fx.advance(0.1), undefined)
})

test('snow contact follows moving debris, excluding escapes, haze and settled snow', () => {
  const event = { age: 1, time: 0.3, front: 5, x0: 2, z0: 3, width: 6, project: 0.8, strength: 0.6 }
  assert.equal(intersectsSlide(event, { x: 2, z: 5 }), true)
  assert.equal(intersectsSlide(event, { x: 6, z: 5 }), false)
  assert.equal(intersectsSlide(event, { x: 2, z: 10 }), false)
  assert.equal(intersectsSlide(event, { x: 2, z: 1 }), false)
  assert.equal(intersectsSlide({ ...event, time: 0.9 }, { x: 2, z: 5 }), false)
  assert.equal(intersectsSlide({ ...event, age: 0.05 }, { x: 2, z: 5 }), false)
})
test('a skier can be caught at the release or escape downhill before contact', () => {
  const snow = {
    offset: new T.Vector2(),
    height: () => 0,
    scar: { value: new T.Vector4() },
    front: { value: 0 },
  }
  const fx = avalanche(new T.Scene(), snow)
  const feet = { x: 1, z: 0 }
  fx.trigger(36, feet, 0, { kind: 'wide', random: () => 0.5 })
  for (let i = 1; i <= 60; i++) {
    const event = fx.advance(1 / 60)
    if (i === 15) assert.equal(intersectsSlide(event, feet), true)
    assert.equal(intersectsSlide(event, { x: 1, z: (15 * i) / 60 }), false)
  }
})
test('knockdown holds through the slide, pauses and recovers after settling', () => {
  const event = { front: 2, strength: 0.8 }
  const fall = startFall(event)
  assert.equal(advanceFall(fall, 0).drop, 0)
  assert.equal(carry(fall, { front: 6 }), 2.96)
  assert.equal(carry(fall, { front: 6 }), 0)
  const fallen = advanceFall(fall, 1.3)
  assert.equal(fallen.drop, 1)
  assert.equal(advanceFall(fall, 0).offset, fallen.offset)
  assert.equal(advanceFall(fall, 5).drop, 1)
  carry(fall, undefined)
  assert.equal(advanceFall(fall, 0.4).drop, 1)
  const recovered = advanceFall(fall, 1.5)
  assert.equal(recovered.drop, 0)
  assert.equal(recovered.recover, 1)
  assert.equal(recovered.offset, 0)
})

test('slab probability peaks on steep snow and declines on cliffs', () => {
  for (const scenario in scenarios) {
    const p = (a) => likelihood(a, 0, 1, 1, 2, scenario)
    assert.equal(p(0), 0)
    assert.ok(p(28) > 0 && p(28) < p(37) && p(37) > p(48))
    assert.equal(p(75), 0)
    for (let i = 0; i <= 90; i++) assert.ok(p(i) >= 0 && p(i) < 1)
  }
})
test('snow is spatially coherent, wind loaded and scenario dependent', () => {
  const p = (s, x = 0, z = 1) => likelihood(38, 0, z, x, 0, s)
  assert.ok(p('settled') < p('drifted') && p('drifted') < p('storm'))
  assert.ok(p('drifted') > p('drifted', 0, -1))
  assert.ok(Math.abs(p('storm', 0.001) - p('storm')) < 0.001)
  assert.notEqual(p('storm', 20), p('storm'))
})
test('release probability depends on travel distance, independent of frame rate', () => {
  assert.equal(releaseChance(0.3, 0), 0)
  assert.equal(releaseChance(0, 200), 0)
  for (const frames of [1, 30, 144, 300]) {
    assert.ok(Math.abs((1 - releaseChance(0.3, 10 / frames)) ** frames - 0.7) < 1e-12)
  }
})

function volumeTrial(kind, random, yaw = 0, tracks) {
  const slide = release(39, { kind, random: () => random, yaw, maxWidth: 32 })
  Object.assign(slide, routeSlide(slide))
  const grid = snowLedger()
  const transport = snowTransport(slide, grid, -2, 3, tracks)
  return { slide, grid, transport }
}

test('snow is conserved across fracture, entrainment, motion and compaction', () => {
  const sum = (layer) => [...layer.values()].reduce((s, h) => s + h * 0.25, 0)
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' differs from ' + b)
  for (const kind of ['loose', 'pocket', 'wide', 'glide']) {
    const { slide, grid, transport } = volumeTrial(kind, 0.71, 0.83)
    const creep = slide.creep || 0
    const span = slide.moving - creep
    for (const f of [0.04, 0.21, 0.6, 0.81, 1]) {
      const budget = transport.advance(creep + f * span, f * slide.dist)
      const removed = budget.released + budget.entrained
      close(removed, -sum(grid.bed))
      close(budget.moving, sum(grid.moving))
      close(budget.deposited, sum(grid.deposit))
      close(removed, budget.moving + budget.deposited / budget.packing)
      const snapshot = { ...budget }
      assert.deepEqual(transport.advance(creep + f * span, f * slide.dist), snapshot)
    }
    assert.ok(transport.stats.released > 0 && transport.stats.entrained > 0)
    assert.equal(transport.stats.moving, 0)
    assert.ok(transport.stats.deposited > 0)
    const total = sum(grid.bed) + sum(grid.deposit)
    grid.commit()
    close(sum(grid.bed), total)
    grid.reset()
    assert.equal(grid.depth(-2, 3), 0)
    assert.equal(grid.cover(-2, 3), 0)
  }
})
test('glide slabs creep open before releasing the full 1.15 m pack down to bare ground', () => {
  const glide = release(34, { kind: 'glide', scenario: 'spring', random: () => 0.5 })
  assert.equal(glide.kind, 'glide')
  assert.equal(glide.name, 'Glide slab')
  assert.equal(glide.depth, 1.15)
  assert.ok(glide.creep > 0 && glide.gap > 0)
  assert.equal(release(0, { kind: 'glide', random: () => 0.5 }).depth, 0)
  // The inspector override cannot detach a partial layer from a glide slab:
  // it shears at the ground, so its depth always equals the full snow height.
  assert.equal(release(34, { kind: 'glide', random: () => 0.5, releaseDepth: 0.4 }).depth, 1.15)
  assert.ok(release(34, { kind: 'glide', random: () => 0.5, releaseDepth: 0.4 }).fullDepth)
  // Natural mix can select glide in spring conditions.
  assert.equal(release(34, { scenario: 'spring', kind: 'auto', random: () => 0.1 }).kind, 'glide')
  const ledger = snowLedger()
  const fracture = new T.Vector4()
  const snow = {
    ledger,
    offset: new T.Vector2(),
    height: ledger.depth,
    scar: { value: new T.Vector4() },
    front: { value: 0 },
    fracture,
  }
  const fx = avalanche(new T.Scene(), snow)
  const slide = fx.trigger(35, { x: 0, z: -6 }, 0, { kind: 'glide', scenario: 'spring', seed: 63 })
  assert.equal(slide.depth, 1.15)
  // During creep: crack widens, front stays at 0, bed is untouched, skier cannot be caught.
  const midCreep = fx.advance(slide.creep * 0.5)
  assert.equal(midCreep.front, 0)
  assert.equal(ledger.bed.size, 0)
  assert.ok(fracture.w > 0 && fracture.w < slide.gap)
  assert.equal(intersectsSlide(midCreep, { x: 0, z: -7 }), false)
  // Shortly after release: slab starts moving, bed cuts, skier in footprint is caught.
  const afterRelease = fx.advance(slide.creep * 0.5 + 0.5)
  assert.ok(afterRelease.front > 0)
  assert.ok(ledger.bed.size > 0)
  assert.equal(intersectsSlide(afterRelease, { x: 0, z: -7 }), true)
  // Run to completion: release zone bed reaches full -1.15 m cut.
  while (fx.advance(0.25)) {}
  assert.ok(
    Math.abs(ledger.bed.getCell(0, -16) + 1.15) < 1e-6,
    `expected bare ground cut (-1.15 m), got ${ledger.bed.getCell(0, -16)}`,
  )
})
test('a glide release cuts to the local bed and cannot mine the same bare ground twice', () => {
  const ledger = snowLedger((x, z) => (x < 10 ? 0.37 : 1.75))
  const snow = {
    ledger,
    offset: new T.Vector2(-10, 6),
    height: ledger.depth,
    scar: { value: new T.Vector4() },
    front: { value: 0 },
  }
  const fx = avalanche(new T.Scene(), snow)
  const options = { kind: 'glide', scenario: 'spring', seed: 63 }
  assert.equal(ledger.cover(10, -6), 0)
  const slide = fx.trigger(35, { x: 0, z: 0 }, 0, options)
  assert.equal(slide.depth, 1.75)
  while (fx.advance(0.25)) {}
  for (const x of [9, 10, 11]) {
    assert.ok(Math.abs(ledger.depth(x, -8) + ledger.initialDepth(x, -8)) < 1e-6)
    assert.ok(ledger.thickness(x, -8) < 1e-6)
  }
  assert.ok(!fx.trigger(35, { x: 0, z: -2 }, 0, options))
  ledger.reset()
  assert.equal(ledger.thickness(9, -8), 0.37)
  assert.equal(ledger.thickness(11, -8), 1.75)
  // Even with a detached-layer override the glide slab shears at the ground:
  // the entire local pack is involved, leaving bare ground everywhere.
  const partial = fx.trigger(35, { x: 0, z: 0 }, 0, { ...options, releaseDepth: 0.6 })
  assert.equal(partial.depth, 1.75)
  while (fx.advance(0.25)) {}
  assert.ok(ledger.thickness(9, -8) < 1e-6)
  assert.ok(ledger.thickness(11, -8) < 1e-6)
})
test('loose snow entrains downslope snow into a persistent lobate runout fan', () => {
  const rand = makeRandom(63)
  const slide = release(39, { kind: 'loose', scenario: 'storm', random: rand, maxWidth: 32 })
  Object.assign(slide, routeSlide(slide))
  const grid = snowLedger()
  const transport = snowTransport(slide, grid, 0, -6)
  const stats = transport.advance(slide.duration, slide.dist)
  const reading = grid.inspect()
  assert.ok(
    stats.entrained > stats.released * 5,
    `expected strong downslope entrainment (${stats.entrained} vs ${stats.released})`,
  )
  assert.ok(
    reading.peak >= 0.22 && reading.peak < 0.6,
    `expected visible loose deposit peak, got ${reading.peak}`,
  )
  assert.ok(reading.step < 0.25, `expected smooth lobate deposit step, got ${reading.step}`)
  assert.ok(slide.blocks >= 80, `expected visible loose snow clumps, got ${slide.blocks}`)
  grid.commit()
  assert.ok(grid.inspect().peak >= 0.22, 'deposit should persist after settling')
})
for (const kind of ['wide', 'pocket']) {
  test(`${kind} slab cuts taper at different downhill positions across the bed`, () => {
    for (const seed of [0.25, 0.5, 0.7, 0.95]) {
      const { slide, grid, transport } = volumeTrial(kind, seed)
      transport.advance(slide.duration, slide.dist)
      const edge = []
      let tapered = 0
      for (let x = -Math.floor(slide.width * 0.4); x <= slide.width * 0.4; x++) {
        let last = -Infinity
        for (let z = -Math.ceil(slide.length); z <= slide.length; z += 0.5) {
          const fraction = -grid.bed.getCell((x - 2) * 2, (z + 3) * 2) / slide.depth
          if (fraction > 0.5) last = z
          if (fraction > 0.25 && fraction < 0.7) tapered++
        }
        assert.ok(Number.isFinite(last))
        edge.push(last)
      }
      assert.ok(Math.max(...edge) - Math.min(...edge) >= (kind === 'wide' ? 1 : 0.5))
      assert.ok(tapered >= edge.length / 3)
    }
  })
}

test('a wide slab cuts a bed and builds a mound at the toe independent of playback steps', () => {
  const { slide, grid, transport } = volumeTrial('wide', 0.7)
  const other = volumeTrial('wide', 0.7)
  for (let i = 0; i < 30; i++) transport.advance((i * slide.moving) / 30, (i * slide.dist) / 30)
  transport.advance(slide.duration, slide.dist)
  other.transport.advance(slide.duration, slide.dist)
  assert.ok(grid.depth(-2, 1) < -0.1)
  assert.ok(grid.depth(-2, 3 + slide.dist * 0.74) > 0.3)
  for (const [key, d] of grid.deposit) assert.ok(Math.abs(d - other.grid.deposit.get(key)) < 1e-9)
  grid.commit()
  for (let i = 0; i < 4; i++) {
    snowTransport(slide, grid, -2, 3).advance(slide.duration, slide.dist)
    grid.commit()
  }
  assert.ok(Math.min(...grid.bed.values()) >= -1.150001)
})
test('moving snow stays spread through the front and into the deposit', () => {
  for (const [yaw, runout] of [
    [0, null],
    [0.72, 80],
    [0.35, 8],
  ]) {
    const slide = release(39, {
      kind: 'wide',
      scenario: 'storm',
      random: () => 0.9,
      maxWidth: runout ? 60 : 32,
      yaw,
    })
    Object.assign(
      slide,
      routeSlide(slide, runout ? (x, z) => -0.8 * Math.min(z, runout) : undefined),
    )
    const grid = snowLedger()
    const transport = snowTransport(slide, grid, -2.13, 3.24)
    let overlapping = false
    for (const f of [0.15, 0.4, 0.55, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1]) {
      const budget = transport.advance(f * slide.moving, f * slide.dist)
      if (budget.moving > 0 && budget.deposited > 0) overlapping = true
      const cover = (key) => (grid.moving.get(key) || 0) + (grid.deposit.get(key) || 0)
      let volume = 0,
        peak = 0,
        drop = 0
      for (const key of new Set([...grid.moving.keys(), ...grid.deposit.keys()])) {
        const d = cover(key)
        volume += d * 0.25
        peak = Math.max(peak, d)
        for (const offset of [-1, 1, -65536, 65536]) drop = Math.max(drop, d - cover(key + offset))
      }
      assert.ok(Math.abs(volume - budget.moving - budget.deposited) < 1e-7)
      assert.ok(peak < 2.5 && drop < 0.4, `runout ${runout} at ${f}: peak ${peak}, step ${drop}`)
    }
    assert.ok(overlapping)
  }
})
test('wide deposits spread without sharp peaks even on a short runout', () => {
  for (const practice of [true, false]) {
    const slide = release(39, {
      kind: 'wide',
      scenario: 'storm',
      random: () => 0.99,
      maxWidth: practice ? 32 : 60,
      yaw: practice ? 0 : 0.73,
    })
    Object.assign(slide, routeSlide(slide, practice ? undefined : (x, z) => -0.8 * Math.min(z, 2)))
    const grid = snowLedger()
    const stats = snowTransport(slide, grid, -2.13, 3.24).advance(slide.duration, slide.dist)
    grid.commit()
    let peak = 0,
      volume = 0
    for (const key of grid.bed.keys()) {
      const j = Math.round(key / 65536),
        i = key - j * 65536
      const x = i * 0.5,
        z = j * 0.5,
        d = grid.cover(x, z)
      peak = Math.max(peak, d)
      volume += d * 0.25
      for (const offset of [-0.5, 0.5]) {
        assert.ok(d - grid.cover(x + offset, z) < 0.3)
        assert.ok(d - grid.cover(x, z + offset) < 0.3)
      }
    }
    assert.ok(peak > 1)
    assert.ok(Math.abs(volume - stats.deposited) < 1e-7)
  }
})
test('upper body burial ends the run, even without full burial', () => {
  const body = [
    { x: 0, z: 0, y: 0.25, upper: true },
    { x: 0.5, z: 0, y: 0.4, upper: true },
    { x: 1, z: 0, y: 0.65, upper: false },
  ]
  // No snow cover at all.
  assert.equal(
    burial(
      body,
      () => 1,
      () => 0,
    ).upperFull,
    false,
  )
  // Only lower body covered (x=1), upper body clear.
  assert.equal(
    burial(
      body,
      () => 1,
      (x) => (x === 1 ? 1 : 0),
    ).upperFull,
    false,
  )
  // Only one of two upper body probes covered (x=0 covered, x=0.5 clear).
  assert.equal(
    burial(
      body,
      () => 1,
      (x) => (x === 0 ? 1 : 0),
    ).upperFull,
    false,
  )
  // Both upper body probes covered but lower body (x=1) not — game over anyway.
  const upperBuried = burial(
    body,
    () => 1,
    (x) => (x === 1 ? 0 : 1),
  )
  assert.equal(upperBuried.upperFull, true)
  assert.equal(upperBuried.full, false)
  // Full burial still triggers upperFull.
  const buried = burial(
    body,
    () => 1,
    () => 1,
  )
  assert.equal(buried.upperFull, true)
  assert.equal(buried.full, true)
  assert.ok(Math.abs(buried.clearance - 0.35) < 1e-9)
})

test('a slab erases grooves on the cut, along the flow and under new deposits only', () => {
  for (const offscreen of [false, true]) {
    const { tracks, visit, depth } = trackFixture()
    const { slide, grid, transport } = volumeTrial('wide', 0.7, 0, tracks)
    const cut = [-2, 1],
      corridor = [-2, 10],
      toe = [-2, 26.5],
      outside = [11, 1]
    const mark = (point) => tracks.imprint(0, ...point, 0, 1, 0.05)
    visit(0, 0)
    for (const point of [cut, corridor, toe, outside]) {
      mark(point)
      assert.equal(depth(...point), 255)
    }
    tracks.interrupt()
    if (offscreen) visit(300, -120)
    const version = tracks.texture.version
    transport.advance(0.1, 0)
    if (!offscreen) {
      visit(0, 0)
      assert.ok(tracks.texture.version > version)
      assert.equal(depth(...cut), 0)
      assert.equal(depth(...corridor), 255)
      assert.equal(depth(...toe), 255)
    }
    transport.advance(slide.duration, slide.dist)
    assert.ok(grid.depth(...cut) < 0)
    assert.ok(grid.cover(...toe) > 0.1)
    assert.equal(grid.depth(...toe), grid.cover(...toe)) // deposition without erosion
    assert.equal(grid.depth(...outside), 0)
    grid.commit()
    visit(0, 0)
    for (const point of [cut, corridor, toe]) assert.equal(depth(...point), 0)
    assert.equal(depth(...outside), 255)
    mark(toe)
    visit(300, -120)
    visit(0, 0)
    assert.equal(depth(...toe), 255)
    assert.equal(depth(...cut), 0)
  }
})

test('avalanche inspection measures moving and packed snow without counting the bed', () => {
  const grid = snowLedger()
  grid.bed.set(-2, 12)
  grid.moving.set(-2, 0.6)
  grid.deposit.set(-2, 0.2)
  grid.deposit.set(-1, 0.3)
  assert.deepEqual(grid.inspect(), { peak: 0.8, step: 0.8, x: -1, z: 0 })
  grid.moving.clear()
  grid.commit()
  assert.equal(grid.inspect().peak, 0.3)
  grid.reset()
  assert.equal(grid.inspect().step, 0)
})

test('avalanche replays repeat the fracture, debris and snow depths from a seed', () => {
  const scene = new T.Scene()
  const ledger = snowLedger()
  const snow = {
    ledger,
    offset: new T.Vector2(),
    height: ledger.depth,
    scar: { value: new T.Vector4() },
    front: { value: 0 },
  }
  const fx = avalanche(scene, snow)
  function replay(seed, hide) {
    fx.stop()
    ledger.reset()
    const slide = fx.trigger(39, { x: 0, z: -6 }, 0, { seed, scenario: 'storm', kind: 'wide' })
    fx.layers(!hide, !hide)
    fx.advance(slide.moving * 0.45)
    fx.layers(true, true)
    const [plates, powder, blocks] = scene.children[0].children
    assert.ok(plates.visible && blocks.visible && powder.visible)
    return {
      measure: ledger.inspect(),
      stats: { ...slide.stats },
      plate: plates.geometry.attributes.position.array.slice(0, 75),
      block: blocks.instanceMatrix.array.slice(0, 16),
      cloud: powder.geometry.attributes.centerSize.array.slice(0, 4),
    }
  }
  const first = replay(63, false)
  assert.ok(first.measure.peak > 0 && first.stats.moving > 0)
  assert.deepEqual(replay(63, true), first)
  assert.notDeepEqual(replay(64, false), first)
})

test('detached layer changes release volume without reshuffling the seeded fracture', () => {
  function trial(kind, releaseDepth) {
    const ledger = snowLedger()
    const snow = {
      ledger,
      offset: new T.Vector2(),
      height: ledger.depth,
      scar: { value: new T.Vector4() },
      front: { value: 0 },
    }
    const fx = avalanche(new T.Scene(), snow)
    const slide = fx.trigger(39, { x: 0, z: -6 }, 0, {
      seed: 63,
      scenario: 'storm',
      kind,
      releaseDepth,
    })
    fx.advance(slide.duration)
    return slide
  }
  for (const kind of ['wide', 'pocket', 'loose']) {
    const thin = trial(kind, 0.1),
      deep = trial(kind, 0.6)
    assert.equal(thin.depth, 0.1)
    assert.equal(deep.depth, 0.6)
    for (const field of ['width', 'length', 'phase', 'spread', 'skew'])
      assert.equal(thin[field], deep[field])
    assert.ok(Math.abs(deep.stats.released / thin.stats.released - 6) < 1e-8)
    assert.ok(deep.stats.deposited > thin.stats.deposited)
  }
  assert.equal(trial('wide', 2).depth, 1.15)
  assert.equal(release(0, { releaseDepth: 0.8 }).depth, 0)
})

test('factor attributions sum exactly to probability and counterfactual deltas match ablation', () => {
  const tour = mountainTour(4701)
  const riskMap = buildRiskMap(tour, windDirections.NW)
  for (const scenario of Object.keys(scenarios)) {
    for (const [x, z] of [
      [0, -40],
      [24, -64],
      [-28, -88],
      [12, -100],
    ]) {
      const s = tour.slope(x, z)
      const elev = tour.sample(x, z)
      const res = evaluateLikelihood(38, -s.dx, -s.dz, x, z, scenario, {
        wind: windDirections.NW,
        riskMap,
        elevation: elev,
      })
      const sum = res.baseProbability + Object.values(res.contributions).reduce((a, b) => a + b, 0)
      assert.ok(
        Math.abs(sum - res.probability) < 1e-12,
        `${scenario}: ${sum} vs ${res.probability}`,
      )
      for (const key of ['wind', 'aspect', 'shape', 'forest', 'elev']) {
        const without = evaluateLikelihood(38, -s.dx, -s.dz, x, z, scenario, {
          wind: windDirections.NW,
          riskMap,
          elevation: elev,
          factors: { [key]: false },
        })
        assert.ok(Math.abs(res.probability - without.probability - res.deltas[key]) < 1e-12)
      }
      // Flat ground always zeroes probability and all counterfactual deltas.
      const flat = evaluateLikelihood(10, -s.dx, -s.dz, x, z, scenario, {
        wind: windDirections.NW,
        riskMap,
        elevation: elev,
      })
      assert.equal(flat.probability, 0)
      for (const key of Object.keys(flat.deltas)) assert.equal(flat.deltas[key], 0)
    }
  }
  // Aspect sensitivity flips sign between shady-favoring winter scenarios and sunny spring.
  const nDrifted = evaluateLikelihood(38, 0, -1, 0, 0, 'drifted', { wind: windDirections.W })
  const sDrifted = evaluateLikelihood(38, 0, 1, 0, 0, 'drifted', { wind: windDirections.W })
  const nSpring = evaluateLikelihood(38, 0, -1, 0, 0, 'spring', { wind: windDirections.W })
  const sSpring = evaluateLikelihood(38, 0, 1, 0, 0, 'spring', { wind: windDirections.W })
  assert.ok(nDrifted.deltas.aspect > 0 && sDrifted.deltas.aspect < 0)
  assert.ok(
    sSpring.deltas.aspect > 0 &&
      nSpring.deltas.aspect < 0 &&
      sSpring.probability > nSpring.probability,
  )
})

test('terrain risk map captures upwind shelter, ridge vs bowl shape and overhead runout', () => {
  // Synthetic east-west ridge running along x=0, peaking at x=0 and dropping steeply to x=±40.
  const ridgeTour = {
    real: false,
    sample(x, z) {
      const ridge = 42 * Math.exp(-(x * x) / 900)
      return ridge
    },
  }
  const map = buildRiskMap(ridgeTour, windDirections.W) // blows toward +X (east)
  // East flank (x=+18) is downwind of the crest -> positive shelter; west flank (x=-18) is scoured.
  const eastW = map.sample(18, -64),
    westW = map.sample(-18, -64)
  assert.ok(eastW.shelter > 0 && westW.shelter < 0)
  // Flipping wind to blow from East (toward -X) reverses upwind shelter on both flanks.
  map.updateWind(windDirections.E)
  const eastE = map.sample(18, -64),
    westE = map.sample(-18, -64)
  assert.ok(eastE.shelter < 0 && westE.shelter > 0)
  // Crest (x=0) has negative shape (ridge); base of steep flank has positive overhead runout while crest has 0.
  assert.ok(map.sample(0, -64).shape < 0)
  assert.equal(map.sample(0, -64).runout, 0)
  assert.ok(map.sample(48, -64).runout > 0.2)
  // A concave bowl and a convex mid-slope rollover both score positive shape.
  const bowlTour = { real: false, sample: (x, z) => -z * 0.4 + 0.015 * x * x }
  assert.ok(buildRiskMap(bowlTour, windDirections.W).sample(0, -64).shape > 0)
  const rollTour = { real: false, sample: (x, z) => (z < -64 ? (-z - 64) * 0.25 : (-z - 64) * 0.9) }
  assert.ok(buildRiskMap(rollTour, windDirections.W).sample(0, -64).shape > 0)
})

test('remote triggering propagates uphill from flat benches and scales with pressing force', () => {
  const t = tutorialTerrain()
  const rm = buildRiskMap(t, windDirections.NW)
  const bench = t.landmarks.runoutBench,
    ridge = t.landmarks.ridge,
    forest = t.landmarks.forestSlope,
    bowl = t.landmarks.leeBowl
  const rDrifted = evaluateRemoteTrigger(t, rm, bench.x, bench.z, 'drifted', {
    wind: windDirections.NW,
    force: 100,
  })
  const rHeavy = evaluateRemoteTrigger(t, rm, bench.x, bench.z, 'drifted', {
    wind: windDirections.NW,
    force: 260,
  })
  const rLight = evaluateRemoteTrigger(t, rm, bench.x, bench.z, 'drifted', {
    wind: windDirections.NW,
    force: 35,
  })
  const rSpring = evaluateRemoteTrigger(t, rm, bench.x, bench.z, 'spring', {
    wind: windDirections.NW,
    force: 100,
  })
  const rRidge = evaluateRemoteTrigger(t, rm, ridge.x, ridge.z, 'drifted', {
    wind: windDirections.NW,
    force: 180,
  })
  const rForest = evaluateRemoteTrigger(t, rm, forest.x, forest.z, 'drifted', {
    wind: windDirections.NW,
    force: 180,
  })
  assert.ok(rDrifted.target && rDrifted.target.dist > 15 && rDrifted.target.angle >= 28)
  assert.ok(rDrifted.path.length >= 3 && rDrifted.probability > 0.02)
  assert.ok(rHeavy.probability > rDrifted.probability && rDrifted.probability > rLight.probability)
  assert.ok(rSpring.probability < rDrifted.probability)
  assert.equal(rRidge.probability, 0)
  assert.ok(rForest.continuity < rDrifted.continuity)
  // Pressing force increases local trigger probability monotonically.
  const sBowl = t.slope(bowl.x, bowl.z)
  const pLow = evaluateLikelihood(sBowl.angle, -sBowl.dx, -sBowl.dz, bowl.x, bowl.z, 'drifted', {
    wind: windDirections.NW,
    riskMap: rm,
    elevation: t.sample(bowl.x, bowl.z),
    force: 35,
  }).probability
  const pHigh = evaluateLikelihood(sBowl.angle, -sBowl.dx, -sBowl.dz, bowl.x, bowl.z, 'drifted', {
    wind: windDirections.NW,
    riskMap: rm,
    elevation: t.sample(bowl.x, bowl.z),
    force: 280,
  }).probability
  assert.ok(loadLogOdds(80) === 0 && pHigh > pLow)
})

test('dense snow ledger handles negative coordinates, distant slides and studio bed snapshots', () => {
  const ledger = snowLedger()
  const s1 = release(38, {
    kind: 'pocket',
    scenario: 'storm',
    random: () => 0.6,
    maxWidth: 32,
    yaw: -0.5,
  })
  Object.assign(s1, routeSlide(s1))
  snowTransport(s1, ledger, -420.25, -315.75).advance(s1.duration, s1.dist)
  ledger.commit()
  const s2 = release(38, {
    kind: 'pocket',
    scenario: 'storm',
    random: () => 0.6,
    maxWidth: 32,
    yaw: 0.4,
  })
  Object.assign(s2, routeSlide(s2))
  snowTransport(s2, ledger, 510.25, 405.75).advance(s2.duration, s2.dist)
  ledger.commit()
  // Distant slides keep chunk storage sparse instead of allocating a giant dense grid.
  assert.ok(ledger.bed.chunks.size > 0 && ledger.bed.chunks.size < 80)
  // Studio replay snapshots bed via Map and restores via bed.set(key, d).
  const snapshot = new Map(ledger.bed)
  assert.equal(snapshot.size, ledger.bed.size)
  const restored = snowLedger()
  for (const [key, d] of snapshot) restored.bed.set(key, d)
  assert.equal(restored.bed.size, ledger.bed.size)
  for (const [x, z] of [
    [-420, -316],
    [-420, -310],
    [510, 406],
    [512, 418],
    [0, 0],
  ]) {
    assert.ok(Math.abs(restored.depth(x, z) - ledger.depth(x, z)) < 1e-12)
  }
})

test('BoxLayer and ChunkLayer stay identical across negative cells, row fills, and triangle sampling', () => {
  const box = new BoxLayer()
  const chunk = new ChunkLayer()
  const samples = [
    [-33, -17, 0.4],
    [-32, -17, 0.9],
    [-33, -16, 0.2],
    [-32, -16, 1.3],
    [0, 0, -0.5],
    [40, 35, 0.75],
  ]
  for (const [i, j, v] of samples) {
    box.addCell(i, j, v)
    chunk.addCell(i, j, v)
  }
  assert.equal(box.size, samples.length)
  assert.equal(chunk.size, samples.length)
  assert.deepEqual(new Map(box), new Map(chunk))

  // Triangle interpolation across both halves of a cell (a+b <= 1 and a+b > 1).
  for (const [x, z] of [
    [-16.4, -8.4],
    [-16.1, -8.1],
    [-16.25, -8.25],
    [20.0, 17.5],
  ]) {
    assert.ok(Math.abs(gridDepth(box, x, z) - gridDepth(chunk, x, z)) < 1e-12)
  }

  // Row accumulation matches cell-by-cell across chunk boundaries (i=-33..-30).
  const rowBox = new Float64Array(4)
  const rowChunk = new Float64Array(4)
  box.addRowTo(rowBox, -33, -17, 4)
  chunk.addRowTo(rowChunk, -33, -17, 4)
  assert.deepEqual([...rowBox], [...rowChunk])

  // Copy and chunk merge preserve exact totals and clear cleanly.
  const copy = new BoxLayer()
  copy.copyFrom(box)
  assert.deepEqual(new Map(copy), new Map(box))
  chunk.clear()
  chunk.addLayer(copy)
  assert.deepEqual(new Map(chunk), new Map(box))
})

test('incremental forecasts match synchronous grids and wind updates preserve terrain channels', () => {
  const tour = mountainTour(4701)
  const rows = riskMapRows(tour, 'W')
  let result = rows.next()
  assert.equal(result.done, false)
  while (!result.done) result = rows.next()
  const map = result.value
  const west = buildRiskMap(tour, [3, 0])
  assert.deepEqual(map.data, west.data)
  const texture = riskTexture(map)
  const version = texture.version
  updateRiskWind(map, 'E')
  assert.equal(map.texture, texture)
  assert.equal(texture.image.data, map.data)
  assert.ok(texture.version > version)
  assert.deepEqual(map.data, buildRiskMap(tour, 'E').data)
  let changed = 0
  for (let i = 0; i < map.data.length; i++) {
    if (map.data[i] === west.data[i]) continue
    assert.equal(i % 4, 0)
    changed++
  }
  assert.ok(changed > 0)
})
