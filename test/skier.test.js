import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { halfStance, motion, stepTurn } from '../src/sim/slope.js'
import { beginKick, kickDuration, sampleKick } from '../src/sim/kickturn.js'
import { readInput } from '../src/ui/controls.js'
import { skiTracks } from '../src/render/tracks.js'
import { touringParty } from '../src/sim/navigation.js'
import { spindrift } from '../src/render/spindrift.js'
import { powder } from '../src/render/powder.js'
import { tourer } from '../src/render/skier.js'
import { impactMotion, slideBody, newRun, descend } from '../src/sim/descent.js'
import { release, routeSlide } from '../src/sim/avalanche-sim.js'
import { snowLedger } from '../src/sim/snow-ledger.js'
import { snowTransport } from '../src/sim/snow-transport.js'
import { rockScenario } from '../src/ui/studio.js'
import { rockContact } from '../src/render/rocks.js'
import { clearGround, snowPatch } from '../src/render/terrain.js'
import { daylight } from '../src/render/daylight.js'
import { looks, outfits, partyLooks } from '../src/sim/outfits.js'
import { makeRandom } from '../src/sim/random.js'

const keys = (...held) => readInput(held)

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
test('ski grooves survive a distant trip, reversal and crossings until restart', () => {
  const { tracks, visit, depth } = trackFixture()
  visit(0, 0)
  for (const [i, x] of [
    [0, -0.12],
    [1, 0.12],
  ])
    tracks.imprint(i, x, 0, 0, -1, 0.05)
  assert.equal(depth(0, 0), 0)
  assert.equal(depth(0.12, 0), 255)
  tracks.interrupt()
  visit(1240, -1300)
  tracks.imprint(0, 1240, -1300, 0, 1, 0.08)
  visit(0, 0)
  assert.equal(depth(-0.12, -0.2), 255)
  assert.equal(depth(0.12, 0.2), 255)
  assert.equal(depth(0, 0), 0)
  tracks.imprint(0, 0, 0, 1, 0, 0.05)
  assert.equal(depth(0, 0), 255)
  assert.equal(depth(-0.12, -0.2), 255)
  visit(1240, -1300)
  assert.equal(depth(1240, -1300), 255)
  tracks.reset()
  visit(0, 0)
  assert.equal(depth(0.12, 0), 0)
})

test('each companion leaves two grooves off camera in the shared, erasable snow', () => {
  const { tracks, visit, depth } = trackFixture()
  visit(0, 0)
  const tour = {
    real: true,
    route: [
      [0, 0],
      [0, -240],
    ],
    slope: () => ({ dx: 0, dz: 0 }),
  }
  const party = touringParty(tour, () => 0.5, tracks)
  for (const w of party.walkers.slice(0, 2)) {
    assert.equal(depth(w.lane - halfStance, 0), 255)
    assert.equal(depth(w.lane + halfStance, 0), 255)
  }
  for (let i = 0; i < 120; i++) {
    party.advance(1 / 30)
    tracks.interrupt() // A stationary player cannot interrupt the other skiers.
  }
  for (const w of party.walkers) {
    const p = party.position(w)
    tracks.refresh({ x: 0, y: 0 }, p)
    for (const z of [p.z, p.z + 1, p.z + 7]) {
      assert.equal(depth(p.x - halfStance, z), 255)
      assert.equal(depth(p.x + halfStance, z), 255)
      assert.equal(depth(p.x, z), 0)
    }
    assert.equal(depth(p.x - halfStance, p.z - 2), 0)
  }
  const { x, z } = party.position(party.walkers.at(-1))
  visit(0, 0)
  tracks.erase(x - 1, z - 1, x + 1, z + 1, () => true)
  party.advance(0)
  visit(x, z)
  assert.equal(depth(x - halfStance, z), 0)
  assert.equal(depth(x - halfStance, z + 2), 255)
})

test('overlapping stride histories never join adjacent skiers or bridge a restart', () => {
  const { tracks, visit, depth } = trackFixture()
  visit(0, 0)
  const npc = tracks.pair(1)
  tracks.imprint(0, 0, 0, 0, -1, 0.05)
  npc.imprint(0, 1, 0, 0, -1, 0.05)
  tracks.imprint(0, 0, -0.3, 0, -1, 0.05)
  assert.equal(depth(0.5, 0), 0)
  tracks.reset()
  npc.imprint(0, 0, 0, 0, -1, 0.05)
  visit(0, 0)
  assert.equal(depth(0.5, 0), 0)
})

test('pole tips stamp once per contact in fixed snow coordinates', async () => {
  const stride = await tourer(
    new T.Scene(),
    new GLTFLoader().parseAsync(readFileSync('assets/tourer.glb').buffer, ''),
  )
  const { tracks, visit, depth } = trackFixture()
  visit(10, -5)
  function step(phase, travel, jump) {
    stride(phase, { ...motion(0, 0), jump })
    stride.trace(tracks, { x: -10, y: 5 + travel }, 0, () => 0)
  }
  step(Math.PI / 2, 0)
  assert.ok(depth(10 - 0.385, -5 + 0.036))
  assert.equal(depth(10 + 0.385, -5 + 0.036), 0)
  step(Math.PI / 2, 0.25)
  assert.equal(depth(10 - 0.385, -5.25 + 0.036), 0)
  step(1.5 * Math.PI, 1)
  assert.ok(depth(10 + 0.385, -6 + 0.036))
  step(Math.PI / 2, 2)
  assert.ok(depth(10 - 0.385, -7 + 0.036))
  tracks.reset()
  step(Math.PI / 2, 0, { height: 0.1, flex: 0 })
  visit(10, -5)
  assert.ok(!tracks.texture.image.data.some(Boolean))
})

test('planted skis imprint through kick turns and step turns while lifted skis break the sweep', async () => {
  const scene = new T.Scene()
  const stride = await tourer(
    scene,
    new GLTFLoader().parseAsync(readFileSync('assets/tourer.glb').buffer, ''),
  )
  const tracks = skiTracks()
  const calls = []
  const spy = {
    imprint: (i, ...rest) => {
      calls.push({ op: 'imprint', i })
      return tracks.imprint(i, ...rest)
    },
    interrupt: (i) => {
      calls.push({ op: 'interrupt', i })
      return tracks.interrupt(i)
    },
  }
  const sideOf = (i) => (i === 0 ? -1 : 1)
  // Trace one posed frame, returning the per-ski operations stride.trace ran.
  function traceFrame() {
    calls.length = 0
    stride.trace(spy, { x: 0, y: 0 }, 0)
    return [0, 1].map((i) => calls.filter((c) => c.i === i).map((c) => c.op))
  }
  function marked() {
    tracks.refresh({ x: 0, y: 0 })
    let n = 0
    for (const v of tracks.texture.image.data) if (v) n++
    return n
  }
  function expectOps(ops, lift, label) {
    // A lifted ski is off the snow: it must interrupt, never imprint.
    assert.deepEqual(ops, lift > 0 ? ['interrupt'] : ['imprint'], label)
  }
  // Kick turns, driven exactly like the main loop's turn branch.
  for (const deg of [25, 36])
    for (const diag of [90, 65, 105, 45]) {
      const grade = Math.tan((deg * Math.PI) / 180)
      const turn = beginKick(diag / 90, grade, 0)
      const dur = kickDuration(turn)
      const dt = 1 / 60
      let planted = 0,
        lifted = 0
      for (let elapsed = dt; elapsed < dur; elapsed += dt) {
        turn.elapsed = elapsed
        const pose = sampleKick(turn)
        const dir = pose.time < 0.5 ? turn.relative : -turn.relative
        stride(0, { ...motion(deg, dir), terrainYaw: turn.yaw, turn: pose, pace: 1 })
        const ops = traceFrame()
        for (let i = 0; i < 2; i++) {
          const leg = pose.leg(sideOf(i))
          // The airborne flag keys off lift, so lift and height must agree.
          assert.equal(
            leg.lift > 0,
            leg.height > 0,
            `lift/height disagree at deg=${deg} diag=${diag} t=${pose.time.toFixed(3)}`,
          )
          expectOps(ops[i], leg.lift, `deg=${deg} diag=${diag} t=${pose.time.toFixed(3)} ski=${i}`)
          if (leg.lift > 0) lifted++
          else planted++
        }
      }
      assert.ok(
        planted > 10 && lifted > 10,
        `expected planted and lifted frames at deg=${deg} diag=${diag}`,
      )
      // Both skis are planted at the turn boundaries so grooves can connect.
      for (const elapsed of [0, dur]) {
        turn.elapsed = elapsed
        const pose = sampleKick(turn)
        for (const s of [-1, 1])
          assert.equal(
            pose.leg(s).lift,
            0,
            `boundary lift at deg=${deg} diag=${diag} elapsed=${elapsed}`,
          )
      }
    }
  assert.ok(marked() > 200, `kick turns left almost no grooves (${marked()} px)`)
  // Step turns (player rotations), driven like driveAscent + the stride branch.
  tracks.reset()
  let pivot = null,
    face = 0,
    steps = 0
  const input = { forward: false, steer: 1, brake: false }
  for (let f = 0; f < 240 && steps < 60; f++) {
    const cmd = stepTurn(pivot, input, 20, face, 1 / 60, 0)
    face = cmd.heading
    const started = cmd.step && !pivot
    pivot = cmd.step
    if (started) tracks.interrupt() // the main loop breaks the sweep at replant
    if (!pivot) {
      tracks.interrupt()
      continue
    }
    stride(0, { ...motion(20, face), pace: 0, pivot })
    const ops = traceFrame()
    for (let i = 0; i < 2; i++) {
      const s = sideOf(i)
      const lift = s === pivot.side ? pivot.inside : pivot.outside
      expectOps(ops[i], lift, `step t=${pivot.time.toFixed(3)} ski=${i}`)
    }
    steps++
  }
  assert.ok(steps > 10, `expected a full step turn, got ${steps} frames`)
  assert.ok(marked() > 50, `step turns left almost no grooves (${marked()} px)`)
})

function weatherFixture(level = 3) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(60, 1.6, 0.1, 500)
  camera.position.y = 2
  const snow = { offset: new T.Vector2(-30, -60), altitude: 1034, nearbyFirs: [], height: () => 0 }
  const weather = spindrift(scene, snow, () => 0.5)
  const mesh = scene.getObjectByName('Local powder'),
    g = mesh.geometry
  function tick(frames, wind = [1, 0]) {
    for (let i = 0; i < frames; i++) weather.update(1 / 60, camera, wind, level)
  }
  function particles(type) {
    const points = []
    for (let i = 0; i < g.instanceCount; i++) {
      if (g.attributes.plume.getZ(i) === type)
        points.push(new T.Vector3().fromBufferAttribute(g.attributes.center, i))
    }
    return points
  }
  return { weather, snow, camera, mesh, tick, particles }
}

test('impact snow follows the floating origin and clears on a world switch', () => {
  const { weather, snow, tick, particles, mesh } = weatherFixture()
  weather.burst(new T.Matrix4().makeTranslation(30, 1034, 52), [new T.Vector3(1, 4, 0)], 1)
  tick(1)
  const start = particles(2)[0]
  assert.ok(start.distanceTo(new T.Vector3(1, 4, -8)) < 0.2)
  snow.offset.set(-28, -63)
  snow.altitude += 1
  tick(1)
  assert.ok(particles(2)[0].distanceTo(new T.Vector3(3, 3, -11)) < 0.2)
  weather.reset(null)
  tick(1)
  assert.equal(mesh.geometry.instanceCount, 0)
})

test('strong gusts bring forward ambient branch snow without a collision', () => {
  const { weather, snow, camera, particles } = weatherFixture()
  snow.nearbyFirs.push({
    matrix: new T.Matrix4().makeTranslation(30, 1034, 52),
    loads: [new T.Vector3(1, 4, 0)],
  })
  for (let i = 0; i < 30; i++) weather.update(1 / 60, camera, [1, 0], 3, false, 1)
  assert.ok(particles(2).some((p) => p.distanceTo(new T.Vector3(1, 4, -8)) < 0.2))
})

test('snow falls from a transformed fir branch, sheds powder and lands on the slope', () => {
  const { weather, snow, camera, mesh, tick, particles } = weatherFixture()
  snow.nearbyFirs.push({
    matrix: new T.Matrix4().makeTranslation(30, 1034, 52),
    loads: [new T.Vector3(1, 4, 0)],
  })
  weather.reset({ forest: () => 1 })
  tick(106)
  const start = particles(2)[0]
  assert.ok(start.distanceTo(new T.Vector3(1, 4, -8)) < 0.2)
  weather.update(0, camera, [1, 0], 3)
  assert.deepEqual(particles(2)[0], start)
  snow.offset.x += 2
  tick(25)
  const falling = particles(2)[0]
  assert.ok(falling.y < start.y - 0.6 && Math.abs(falling.x - start.x - 2) < 0.3)
  assert.ok(particles(1).some((p) => p.y < start.y))
  snow.height = () => 2
  tick(25)
  assert.equal(particles(2).length, 0)
  assert.ok(particles(1).some((p) => p.y >= 2 && p.y < 2.5))
  weather.reset(null)
  assert.equal(mesh.visible, false)
  assert.equal(mesh.geometry.instanceCount, 0)
})

test('gusts skim the slope, change direction with the wind and scale with quality', () => {
  const counts = []
  for (const level of [0, 1, 2, 3]) {
    const { snow, weather, tick, particles, camera, mesh } = weatherFixture(level)
    snow.height = (x, z) => 0.2 * x - 0.3 * z
    tick(129)
    const plumes = particles(0)
    counts.push(plumes.length)
    assert.ok(
      plumes.length > 0 &&
        plumes.every((p) => {
          const clearance = p.y - snow.height(p.x, p.z)
          return clearance > 0 && clearance < 1
        }),
    )
    tick(10)
    const x = particles(0)[0].x
    assert.ok(x > plumes[0].x)
    tick(60, [-1, 0])
    assert.ok(particles(0)[0].x < x)
    assert.equal(particles(2).length, 0)
    weather.update(1 / 60, camera, [-1, 0], level, true)
    assert.equal(mesh.visible, false)
  }
  assert.ok(counts.every((n, i) => !i || n > counts[i - 1]))
})

test('ascent cycles alternate boots smoothly and return to the same stance for both fits', async () => {
  const bytes = readFileSync('assets/tourer.glb')
  const stride = await tourer(
    new T.Scene(),
    new GLTFLoader().parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      '',
    ),
  )
  const state = motion(18, 0)
  for (const sex of ['male', 'female']) {
    stride.setLook(looks.find((look) => look.sex === sex))
    // Sample one full stride. The head has a slower independent look cycle.
    const frames = Array.from({ length: 121 }, (_, i) => {
      stride((i * Math.PI) / 60, state)
      return stride.probes().map((point) => point.clone())
    })
    for (let i = 1; i < frames.length; i++) {
      for (const [j, point] of frames[i].entries()) {
        assert.ok(
          point.distanceTo(frames[i - 1][j]) < 0.03,
          sex + ' discontinuity at frame ' + i + ', probe ' + j,
        )
      }
    }
    const [start, half, end] = [frames[0], frames[60], frames[120]]
    const left = half[7].z - start[7].z
    const right = half[10].z - start[10].z
    assert.ok(left * right < 0 && Math.min(Math.abs(left), Math.abs(right)) > 0.3)
    for (const j of [5, 7, 8, 10]) assert.ok(start[j].distanceTo(end[j]) < 1e-6)
  }
})

test('animated bindings stay planted in world space while the opposite boot rises', async () => {
  const bytes = readFileSync('assets/tourer.glb')
  const model = new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    '',
  )
  const stride = await tourer(new T.Scene(), model)
  const contact = [new T.Vector4(), new T.Vector4()]
  const height = (x, z) => -z * Math.tan((20 * Math.PI) / 180)
  function pose(heading, pivot) {
    stride(0, { ...motion(20, heading), pace: 0, pivot })
    stride.settle(height)
    stride.contacts(contact, height)
    return stride
      .probes()
      .filter((_, i) => i === 7 || i === 10)
      .map((p) => p.y - height(p.x, p.z))
  }
  for (const direction of ['left', 'right']) {
    const lead = direction === 'left' ? 0 : 1,
      follow = 1 - lead
    const base = pose(0, null)
    const planted = contact[follow].clone()
    let cmd = { heading: 0, step: null },
      landed
    for (let i = 1; i <= 44; i++) {
      cmd = stepTurn(cmd.step, keys(direction), 20, cmd.heading, 0.01)
      const boots = pose(cmd.heading, cmd.step)
      if (i <= 22) assert.ok(contact[follow].clone().sub(planted).length() < 1e-6)
      if (i === 22) landed = contact[lead].clone()
      if (i > 22) assert.ok(contact[lead].clone().sub(landed).length() < 1e-6)
      if (i === 10) assert.ok(boots[lead] - base[lead] > 0.075)
      if (i === 33) assert.ok(boots[follow] - base[follow] > 0.075)
    }
    assert.ok(Math.abs(contact[0].z - contact[1].z) < 1e-6)
    assert.ok(Math.abs(contact[0].w - contact[1].w) < 1e-6)
  }
})

test('ascent powder follows the gliding ski above sloped snow and settles when stopped', () => {
  const scene = new T.Scene(),
    spray = powder(scene)
  const group = scene.children[0],
    attrs = group.children[0].geometry.attributes
  const contact = [new T.Vector4(-0.122, 0, 0, -1), new T.Vector4(0.122, 0, 0, -1)]
  const height = (x, z) => -0.4 * x - 0.25 * z
  for (const direction of [-1, 1]) {
    spray.reset(false)
    spray.climb(contact, height, 0.02, 0, 0.02, true, (-direction * Math.PI) / 2)
    assert.equal(group.visible, true)
    const p = attrs.position
    for (let i = 0; i < attrs.clearance.count; i++) {
      if (attrs.clearance.getX(i) <= 0) continue
      assert.equal(Math.sign(p.getX(i)), direction)
      assert.ok(p.getY(i) > height(p.getX(i), p.getZ(i)))
    }
    for (let i = 0; i < 30; i++) spray.climb(contact, height, 0.02, 0, 0, false, 0)
    assert.equal(group.visible, false)
    assert.ok(attrs.clearance.array.every((h) => h <= 0))
  }
})

test('interleaved skiers keep separate burial probes and pole contact state', async () => {
  const model = new GLTFLoader().parseAsync(readFileSync('assets/tourer.glb').buffer, '')
  const scene = new T.Scene()
  const standing = await tourer(scene, model)
  const jumping = await tourer(scene, model)
  const state = motion(0, 0)
  standing(Math.PI / 2, state)
  const probes = standing.probes()
  const initial = probes.map((p) => p.clone())
  jumping(Math.PI / 2, { ...state, jump: { height: 0.4, flex: 0.7 } })
  jumping.probes()
  assert.ok(probes.every((p, i) => p.equals(initial[i])))
  assert.deepEqual(
    probes.map((p) => p.upper),
    [true, true, true, false, true, false, false, false, false, false, false],
  )
  const poles = []
  const tracks = {
    pole: (i, x, z, grounded) => poles.push(grounded),
    interrupt() {},
    imprint() {},
  }
  for (const skier of [standing, jumping, standing]) {
    skier.trace(tracks, { x: 0, y: 0 }, 0, () => 0)
  }
  assert.deepEqual(poles, [true, false, false, false, true, false])
})

test('the articulated skier tumbles from the incoming pose, pauses and recovers', async () => {
  const bytes = readFileSync('assets/tourer.glb')
  const model = new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    '',
  )
  const stride = await tourer(new T.Scene(), model)
  const slope = { dx: 0, dz: 0 }
  // Head probe positions from the original solver during a 16 m/s impact at 60 Hz.
  const trajectory = new Map([
    [12, [0.041164, 1.135382, 0.248941]],
    [30, [0.208839, 0.93082, 0.062939]],
    [60, [0.527617, 0.28103, 0.011986]],
    [120, [0.530222, 0.281137, 0.006548]],
  ])
  function tumble(speed, hz) {
    const run = descend({ ...newRun(), speed }, 0, 'auto', 0, keys())
    stride(0, { ...motion(0, 0), run })
    const standing = stride.probes()[0].clone()
    const m = impactMotion(0, speed, 0, -1)
    const impacts = []
    const body = stride.ragdoll(m, (x, z, speed) => impacts.push({ x, z, speed }))
    const wall = { x: 0, z: 1, height: 1, radius: 0.74 }
    let early
    for (let i = 1; i <= hz * 2; i++) {
      wall.z -= slideBody(m, slope, 1 / hz).dz
      body(1 / hz, slope, 0, wall)
      const probes = stride.probes()
      if (speed === 16 && hz === 60 && trajectory.has(i)) {
        const expected = new T.Vector3(...trajectory.get(i))
        assert.ok(probes[0].distanceTo(expected) < 1e-4, `head trajectory at frame ${i}`)
      }
      assert.ok(probes.every((p) => Number.isFinite(p.length()) && p.length() < 3))
      if (i === hz / 5) early = probes[0].clone()
    }
    const fallen = stride.probes().map((p) => p.clone())
    assert.ok(fallen[0].y < 0.7 && fallen[3].y < 0.55)
    body(0, slope, 0, wall)
    assert.ok(stride.probes().every((p, i) => p.distanceTo(fallen[i]) < 1e-8))
    body(1 / hz, slope, 0.5, wall)
    assert.ok(stride.probes()[0].y > fallen[0].y)
    body(1 / hz, slope, 1, wall)
    assert.ok(stride.probes()[0].distanceTo(standing) < 1e-6)
    assert.equal(impacts.length, 1)
    assert.ok(impacts[0].speed > 0)
    return early
  }
  assert.ok(tumble(16, 60).distanceTo(tumble(4, 60)) > 0.15)
})

test('a jumping skier leaves no ski contacts or grooves and a slip loads the snow once', async () => {
  const stride = await tourer(
    new T.Scene(),
    new GLTFLoader().parseAsync(readFileSync('assets/tourer.glb').buffer, ''),
  )
  for (const look of looks.slice(0, 2)) {
    stride.setLook(look)
    const pose = motion(36, 0),
      ground = (_, z) => -pose.grade * z
    const contact = [new T.Vector4(), new T.Vector4()]
    stride(0, { ...pose, pace: 0, jump: { height: 0.4, flex: 0.7 } })
    stride.settle(ground)
    stride.contacts(contact, ground)
    assert.ok(contact.every((c) => c.length() === 0))
    const gaps = []
    stride.trace(
      { interrupt: (i) => gaps.push(i), imprint: () => assert.fail('marked snow in midair') },
      { x: 0, y: 0 },
      0,
    )
    assert.deepEqual(gaps, [0, 1])
    stride(0, { ...pose, pace: 0 })
    stride.contacts(contact, ground)
    assert.ok(contact.every((c) => Math.hypot(c.z, c.w) > 0.95))
    const hits = []
    const { tracks, visit, depth } = trackFixture()
    const offset = new T.Vector2(-90, 45)
    visit(90, -45)
    const fall = stride.ragdoll(
      { kickX: 0, kickZ: -2.5 },
      (x, z, speed) => hits.push({ x, worldZ: z - offset.y, speed }),
      { tracks, offset },
    )
    const slope = { dx: 0, dz: -pose.grade }
    fall(0, slope, 0)
    assert.equal(hits.length, 0)
    assert.ok(!tracks.texture.image.data.some(Boolean))
    for (let i = 0; i < 144; i++) {
      offset.y -= 0.05
      fall(1 / 60, slope, Math.min(1, Math.max(0, i / 60 - 1.4)))
    }
    assert.equal(hits.length, 1)
    const { x, worldZ, speed } = hits[0]
    assert.ok(speed > 0)
    visit(0, 0)
    visit(90, -45)
    assert.equal(depth(90 + x, worldZ), 255)
    assert.equal(depth(90 + x + 0.09, worldZ), 255)
  }
})

test('ragdoll rises over the boulder, turns over, then lands downhill', async () => {
  const bytes = readFileSync('assets/tourer.glb')
  const stride = await tourer(
    new T.Scene(),
    new GLTFLoader().parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
      '',
    ),
  )
  for (const angle of [0, 25]) {
    const { impact, contact, frames, slope, stone, degrees } = rockScenario(45, angle, 15)
    const run = descend({ ...newRun(), speed: frames[contact].speed }, degrees, 'auto', 0, keys())
    stride(0, { ...motion(0, 0), run })
    const body = stride.ragdoll(impact)
    let crest = false,
      inverted = false,
      landed = false
    for (const f of frames.slice(contact + 1)) {
      const wall = rockContact(stone, f.x, f.z, slope)
      body(1 / 60, slope, f.recover, { ...wall, crossing: impact.crossing, x: -f.x, z: -f.z }, f)
      const points = stride.probes(),
        head = points[0],
        hip = points[3]
      assert.ok(points.every((p) => Number.isFinite(p.length()) && p.length() < 3.5))
      if (Math.abs(f.z) < 0.3 && hip.y > 1.3) crest = true
      if (f.z > 0 && head.y < hip.y - 0.2) inverted = true
      if (f.z > 4 && hip.y < 0.5 && f.speed > 1) landed = true
    }
    assert.ok(crest && inverted && landed)
  }
})

test('camera stays above a bank from both sides without moving the orbit target', () => {
  const camera = new T.PerspectiveCamera(42, 1.8, 0.04, 180)
  camera.setViewOffset(1440, 800, 0, 85, 1440, 800)
  const target = new T.Vector3(0, 0.72, 0.24)
  const slope = (x, z) => -z * Math.tan((40 * Math.PI) / 180)
  for (const z of [-8, 8]) {
    const floor = slope(0, z)
    camera.position.set(0, floor - 3, z)
    clearGround(camera, target, slope)
    assert.ok(camera.position.y >= floor + 0.24 - 1e-8)
    assert.deepEqual(target.toArray(), [0, 0.72, 0.24])
    assert.ok(
      camera
        .getWorldDirection(new T.Vector3())
        .dot(target.clone().sub(camera.position).normalize()) > 0.9999,
    )
  }
  camera.position.set(2, -1, 0)
  clearGround(camera, target)
  assert.ok(camera.position.y >= 0.24)
})

test('camera clears raised snow and preserves the viewing direction in free flight', () => {
  const camera = new T.PerspectiveCamera(65, 2, 0.05, 2100)
  const target = new T.Vector3(1, 0.4, 0)
  camera.position.set(1, 0.4, 3)
  const snow = (x, z) => (z < 2.98 ? 1.5 : 1)
  const offset = camera.position.clone().sub(target)
  clearGround(camera, target, snow, true)
  assert.ok(camera.position.y >= 1.53)
  assert.ok(camera.position.clone().sub(target).distanceTo(offset) < 1e-8)
  const safe = camera.position.clone()
  clearGround(camera, target, snow, true)
  assert.ok(camera.position.distanceTo(safe) < 1e-8)
})

test('snowPatch matches full PlaneGeometry heights, displacements and normals across incremental updates and shifts', () => {
  const slide = release(39, {
    kind: 'wide',
    scenario: 'storm',
    random: () => 0.78,
    maxWidth: 60,
    yaw: 0.65,
  })
  Object.assign(
    slide,
    routeSlide(slide, (x, z) => -0.7 * Math.min(z, 70)),
  )
  const ledger = snowLedger((x, z) => 1.2 + 0.22 * Math.sin(x * 0.17 + z * 0.09))
  const transport = snowTransport(slide, ledger, -3.5, 2.5)
  const fastGeo = new T.PlaneGeometry(76, 76, 152, 152).rotateX(-Math.PI / 2)
  const refGeo = new T.PlaneGeometry(76, 76, 152, 152).rotateX(-Math.PI / 2)
  const updater = snowPatch(fastGeo, ledger)
  const sample = (x, z) => -0.7 * z + 0.4 * Math.sin(x * 0.13) + 0.3 * Math.cos(z * 0.11)
  function compare(ox, oz, radius) {
    const oI = Math.round(ox * 2),
      oJ = Math.round(oz * 2)
    const fastVis = updater.refresh(oI, oJ, radius, ox, oz, sample, true)
    const refPos = refGeo.attributes.position
    let refVis = false
    const refDisp = new Float32Array(refPos.count)
    for (let i = 0; i < refPos.count; i++) {
      const u = refPos.getX(i),
        v = refPos.getZ(i)
      const r = Math.max(Math.abs(u), Math.abs(v))
      if (r > radius + 1) continue
      const dz = ledger.depth(u + ox, v + oz) * (1 - T.MathUtils.smoothstep(r, radius - 3, radius))
      refDisp[i] = dz
      refPos.setY(i, sample(u + ox, v + oz) + dz)
      if (Math.abs(dz) > 0.001) refVis = true
    }
    refGeo.computeVertexNormals()
    assert.equal(fastVis, refVis)
    if (!refVis) return
    const fPos = fastGeo.attributes.position,
      fNorm = fastGeo.attributes.normal,
      fDisp = fastGeo.attributes.snowDelta
    const rNorm = refGeo.attributes.normal
    for (let row = 0; row <= 152; row++)
      for (let col = 0; col <= 152; col++) {
        const u = (col - 76) * 0.5,
          v = (row - 76) * 0.5,
          r = Math.max(Math.abs(u), Math.abs(v))
        if (r > radius) continue
        const k = row * 153 + col
        assert.ok(
          Math.abs(fastGeo.attributes.snowBase.getX(k) - ledger.initialDepth(u + ox, v + oz)) <
            1e-6,
        )
        assert.ok(Math.abs(fDisp.getX(k) - refDisp[k]) < 1e-6, `disp mismatch at (${row},${col})`)
        assert.ok(
          Math.abs(fPos.getY(k) - refPos.getY(k)) < 1e-5,
          `height mismatch at (${row},${col})`,
        )
        for (let c = 0; c < 3; c++) {
          assert.ok(
            Math.abs(fNorm.array[k * 3 + c] - rNorm.array[k * 3 + c]) < 1e-5,
            `normal mismatch at (${row},${col})`,
          )
        }
      }
  }
  // Fixed focus incremental updates across release, motion, deposition and commit.
  for (const f of [0.1, 0.35, 0.65, 0.9, 1]) {
    transport.advance(f * slide.moving, f * slide.dist)
    compare(8, 12, 36)
  }
  // Focus shifts in all four diagonal directions and a large jump.
  for (const [ox, oz] of [
    [9.5, 14],
    [7, 12.5],
    [11, 9.5],
    [-40, -40],
    [8, 12],
  ]) {
    compare(ox, oz, 36)
  }
  // Radius change (practice vs tour) and post-commit visibility.
  ledger.commit()
  ledger.revision++
  compare(8, 12, 20)
})

test('tourer merges rigid sub-meshes with valid geometry, shared companion buffers and shadow LOD', async () => {
  const bytes = readFileSync('assets/tourer.glb')
  const parsed = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    '',
  )
  const scene = new T.Scene()
  const stride = await tourer(scene, Promise.resolve(parsed))
  const companionHost = await tourer(new T.Group(), Promise.resolve(parsed))

  const playerMeshes = [],
    playerGeos = new Set(),
    playerMats = new Set()
  stride.root.traverse((o) => {
    if (!o.isMesh) return
    playerMeshes.push(o)
    playerGeos.add(o.geometry)
    playerMats.add(o.material)
    const { position, normal } = o.geometry.attributes
    assert.ok(position && normal && position.count === normal.count && position.count > 0)
    for (let i = 0; i < position.count; i++) {
      assert.ok(
        Number.isFinite(position.getX(i)) &&
          Number.isFinite(position.getY(i)) &&
          Number.isFinite(position.getZ(i)),
      )
      const len = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))
      assert.ok(Number.isFinite(len) && Math.abs(len - 1) < 0.02)
    }
  })
  // Rigid bone merging collapses the ~203 original sub-meshes down to <= 45 draw calls.
  assert.ok(
    playerMeshes.length > 0 && playerMeshes.length <= 45,
    `expected <= 45 meshes, got ${playerMeshes.length}`,
  )
  assert.ok(playerMats.size <= 5, `expected <= 5 unique materials, got ${playerMats.size}`)

  // Second tourer() rig and companions reuse the exact same merged BufferGeometries.
  const hostGeos = new Set()
  companionHost.root.traverse((o) => {
    if (o.isMesh) hostGeos.add(o.geometry)
  })
  assert.equal(hostGeos.size, playerGeos.size)
  for (const g of hostGeos) assert.ok(playerGeos.has(g))

  const blue = companionHost.companion(0x147b98)
  const red = companionHost.companion(0xcd283d)
  const blueShellColors = new Set(),
    redShellColors = new Set(),
    playerShellColors = new Set()
  const collectShell = (root, out) => {
    root.traverse((o) => {
      if (o.isMesh && o.material.customProgramCacheKey().startsWith('skier-fabric'))
        out.add(o.material.color.getHex())
    })
  }
  collectShell(stride.root, playerShellColors)
  collectShell(blue.root, blueShellColors)
  collectShell(red.root, redShellColors)
  assert.deepEqual([...playerShellColors], [0xda541f])
  assert.deepEqual([...blueShellColors], [0x147b98])
  assert.deepEqual([...redShellColors], [0xcd283d])

  let blueMeshes = 0
  blue.root.traverse((o) => {
    if (!o.isMesh) return
    blueMeshes++
    assert.ok(playerGeos.has(o.geometry), 'companion should share merged geometries')
  })
  assert.equal(blueMeshes, playerMeshes.length)

  // Distance shadow toggle and far detail culling leave animation transforms intact.
  const climb = motion(15, 0)
  blue.setShadow(false)
  blue.update(1.2, climb, null, false)
  let farVisible = 0,
    shadowCount = 0
  blue.root.traverse((o) => {
    if (!o.isMesh) return
    if (o.visible) farVisible++
    if (o.castShadow) shadowCount++
  })
  assert.equal(shadowCount, 0)
  assert.ok(farVisible < blueMeshes && farVisible > 30)

  const bodyBefore = blue.root.children[0].children[0].position.clone()
  blue.setShadow(true)
  blue.update(2.8, climb, null, true)
  let nearVisible = 0
  shadowCount = 0
  blue.root.traverse((o) => {
    if (!o.isMesh) return
    if (o.visible) nearVisible++
    if (o.castShadow) shadowCount++
  })
  assert.equal(nearVisible, blueMeshes)
  assert.equal(shadowCount, blueMeshes)
  assert.ok(blue.root.children[0].children[0].position.distanceTo(bodyBefore) > 1e-3)

  // Daylight binds every merged material on player and dynamically spawned companions.
  const lights = daylight(scene, new T.Vector3(0, 1, 1).normalize())
  lights.bindScene()
  lights.bind(blue.root)
  for (const root of [stride.root, blue.root]) {
    root.traverse((o) => {
      if (!o.isMesh) return
      assert.ok(o.material.customProgramCacheKey().endsWith('-daylight'))
    })
  }
})

test('player and NPCs draw independent models with distinct outfits for a whole party', () => {
  const random = makeRandom(812)
  const players = new Set(),
    companions = new Set()
  for (let n = 0; n < 200; n++) {
    const party = partyLooks(9, random)
    assert.equal(new Set(party.map((l) => l.outfit.shell)).size, 9)
    for (const [i, l] of party.entries()) {
      assert.equal(looks[l.id], l)
      ;(i === 0 ? players : companions).add(l.sex + '-' + l.style)
    }
  }
  for (const [i] of outfits.entries())
    for (const sex of ['male', 'female']) {
      assert.ok(players.has(sex + '-' + i) && companions.has(sex + '-' + i))
    }
})

test('both skier fits share outfits and preserve independent companion poses, contacts and turns', async () => {
  const parsed = await new GLTFLoader().parseAsync(readFileSync('assets/tourer.glb').buffer, '')
  const player = await tourer(new T.Scene(), parsed)
  const host = await tourer(new T.Group(), parsed)
  const first = host.companion(),
    second = host.companion()
  const meshes = (root) => {
    const result = []
    root.traverse((o) => {
      if (o.isMesh) result.push(o)
    })
    return result
  }
  const male = looks.find((l) => l.sex === 'male')
  const female = looks.find((l) => l.sex === 'female' && l.style === 1)
  first.setLook(female)
  second.setLook(male)
  const state = motion(18, 0)
  first.update(0.3, state)
  second.update(0.3, state)
  const firstMeshes = meshes(first.root),
    secondMeshes = meshes(second.root)
  first.setShadow(false)
  assert.ok(firstMeshes.every((m) => !m.castShadow))
  assert.ok(secondMeshes.every((m) => m.castShadow))
  first.setShadow(true)
  assert.ok(firstMeshes.every((m) => m.castShadow))
  for (const { geometry } of [...firstMeshes, ...secondMeshes]) {
    geometry.computeBoundingSphere()
    const { center, radius } = geometry.boundingSphere
    assert.ok(Number.isFinite(center.length()) && Number.isFinite(radius) && radius > 0)
  }
  const shell = (parts) => parts.find((m) => m.userData.kind === 'shell')
  assert.notEqual(shell(firstMeshes).geometry, shell(secondMeshes).geometry)
  const contacts = () => {
    const out = [new T.Vector4(), new T.Vector4()]
    player.contacts(out, () => 0)
    return out
  }
  player.setLook(male)
  player(0.3, state)
  const baseline = contacts(),
    maleHeight = player.probes()[0].y
  player.setLook(female)
  player(0.3, state)
  assert.deepEqual(contacts(), baseline)
  assert.ok(player.probes()[0].y < maleHeight)
  assert.equal(firstMeshes.length, secondMeshes.length)
  assert.ok(firstMeshes.length <= 45)
  for (const [i, m] of meshes(player.root).entries()) {
    assert.equal(m.geometry, firstMeshes[i].geometry)
    assert.equal(m.material, firstMeshes[i].material)
    const { position, normal } = m.geometry.attributes
    assert.ok(position.array.every(Number.isFinite))
    for (let k = 0; k < normal.count; k++) {
      assert.ok(Math.abs(Math.hypot(normal.getX(k), normal.getY(k), normal.getZ(k)) - 1) < 0.02)
    }
  }
  const turn = beginKick(75 / 90, Math.tan((36 * Math.PI) / 180))
  for (let i = 0; i <= 60; i++) {
    turn.elapsed = (kickDuration(turn) * i) / 60
    const pose = sampleKick(turn)
    const state = {
      ...motion(36, pose.time < 0.5 ? turn.relative : -turn.relative),
      turn: pose,
      pace: 0,
    }
    player(0, state)
    assert.equal(player.skiCrossing().crossed, false)
    first.update(0, state)
    second.update(0.6, motion(10, 0))
    player.root.updateMatrixWorld(true)
    first.root.updateMatrixWorld(true)
    for (const [j, m] of meshes(player.root).entries()) {
      assert.ok(m.matrixWorld.elements.every(Number.isFinite))
      assert.ok(m.matrixWorld.equals(firstMeshes[j].matrixWorld))
    }
  }
  const fall = player.ragdoll({ kickX: 2, kickZ: 1 })
  for (let i = 0; i < 60; i++) fall(1 / 60, { dx: 0, dz: -0.25 }, Math.max(0, i / 30 - 1))
  assert.ok(player.probes().every((p) => Number.isFinite(p.length())))
  first.setLook(male)
  assert.equal(shell(firstMeshes).material, shell(secondMeshes).material)
  assert.equal(shell(meshes(player.root)).material.color.getHex(), female.outfit.shell)
})
