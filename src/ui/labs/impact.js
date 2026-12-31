// Development rock-impact inspector and deterministic boulder collision scenario builder.
import * as T from 'three'
import { treeImpact } from '../../render/real.js'
import { crag, hitRock, rockContact, rockRadius } from '../../render/rocks.js'
import { advanceFall, startFall } from '../../sim/avalanche-sim.js'
import { advanceImpact, descend, impactMotion, newRun } from '../../sim/descent.js'
import { motion } from '../../sim/slope.js'
import { $ } from '../dom.js'

const impactFPS = 60

// Build the centre-of-mass path once. The articulated pose is integrated
// in the same fixed steps when playing or seeking through the recording.
export function rockScenario(kmh, angle, degrees, scale = 1) {
  const stone = { x: 0, z: 0, radius: 1.55 * scale, h: 1.62 * scale, width: 0.86 }
  const dt = 1 / impactFPS
  const pitch = (degrees * Math.PI) / 180
  const slope = { dx: 0, dz: -Math.tan(pitch) }
  const speed = kmh / 3.6
  const vz = speed * Math.cos(pitch)
  const radius = rockRadius(stone) + 0.26
  const theta = (angle * Math.PI) / 180
  let x = radius * Math.sin(theta)
  let z = -radius * Math.cos(theta) - vz * 0.75 + 1e-8
  const frames = []
  const record = (phase, frameSpeed, recover = 0) =>
    frames.push({ x, z, phase, speed: frameSpeed, recover, vx: 0, vz: 0 })
  const stones = [stone]
  record('Approach', speed)
  for (let i = 0; i < 46; i++) {
    const next = z + vz * dt
    const hit = hitRock(stones, x, z, x, next)
    if (hit) {
      z += (next - z) * Math.max(0, hit.t - 0.001)
      break
    }
    z = next
    record('Approach', speed)
  }
  const contact = frames.length
  record('Contact', speed)
  const impact = impactMotion(0, vz, x, z, rockContact(stone, x, z, slope))
  const result = { stone, slope, frames, contact, impact, degrees }
  if (treeImpact(speed) === 'stop') {
    for (let i = 0; i < impactFPS; i++) record('Stopped', 0)
    return result
  }
  const fall = startFall({ front: 0, strength: 0 })
  fall.impact = { ...impact }
  for (let i = 0; i < impactFPS * 10; i++) {
    const { dx, dz } = advanceImpact(fall, slope, dt)
    const pose = advanceFall(fall, dt)
    const hit = hitRock(stones, x, z, x + dx, z + dz, null, impact.crossing ? stone : null)
    const fraction = hit ? Math.max(0, hit.t - 0.001) : 1
    x += dx * fraction
    z += dz * fraction
    if (hit) {
      const m = fall.impact
      const bounce = impactMotion(m.x, m.z, x, z)
      m.x = bounce.x
      m.z = bounce.z
      m.speed = bounce.speed
    }
    const over = impact.crossing && Math.hypot(x, z) < radius
    record(
      over
        ? 'Over rock'
        : pose.recover === 1
          ? 'Recovered'
          : pose.recover
            ? 'Getting up'
            : pose.drop < 1
              ? 'Falling'
              : fall.impact.speed > 2
                ? 'Tumbling'
                : fall.impact.speed > 0.2
                  ? 'Sliding'
                  : 'At rest',
      fall.impact.speed,
      pose.recover,
    )
    frames.at(-1).vx = fall.impact.x
    frames.at(-1).vz = fall.impact.z
    if (pose.recover === 1) break
  }
  return result
}

export function impactLab(material, background) {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(42, 1, 0.04, 180)
  const view = { scene, camera, enter, reset, render, ground: (_x, z) => trial.slope.dz * z }
  scene.background = background
  scene.fog = new T.Fog(0xc3d6e5, 14, 55)
  const light = new T.DirectionalLight(0xffefd6, 2.4)
  light.position.set(-5, 9, -4)
  light.castShadow = true
  light.shadow.mapSize.set(2048, 2048)
  Object.assign(light.shadow.camera, {
    left: -7,
    right: 7,
    bottom: -7,
    top: 7,
    near: 0.1,
    far: 32,
  })
  light.shadow.normalBias = 0.007
  scene.add(light, new T.HemisphereLight(0xbcdcff, 0xe6edf2, 1.8))
  const world = new T.Group()
  scene.add(world)
  const snow = new T.TextureLoader().load('assets/snow.jpg')
  snow.wrapS = snow.wrapT = T.RepeatWrapping
  snow.repeat.set(28, 28)
  const ground = new T.Mesh(
    new T.PlaneGeometry(160, 160),
    new T.MeshStandardMaterial({
      color: 0xdce9f5,
      bumpMap: snow,
      bumpScale: 0.025,
      roughness: 0.93,
    }),
  )
  ground.receiveShadow = true
  const rock = new T.InstancedMesh(crag(2), material, 1)
  rock.castShadow = rock.receiveShadow = true
  world.add(ground, rock)
  const speed = $('hitSpeed')
  const angle = $('hitAngle')
  const slope = $('hitSlope')
  const play = $('hitPlay')
  const time = $('hitTime')
  const size = $('hitSize')
  let orbit
  let trial
  let frame
  let clock
  let playing
  let body

  function reset() {
    const top = $('studioTop').getBoundingClientRect().bottom
    const bottom = $('studioBottom').getBoundingClientRect().top
    camera.setViewOffset(
      innerWidth,
      innerHeight,
      0,
      (innerHeight - top - bottom) / 2,
      innerWidth,
      innerHeight,
    )
    const fraction = Math.max(0.25, (bottom - top) / innerHeight)
    orbit.target.set(0, 0.72, 0.24)
    camera.position
      .set(Number(angle.value) < 0 ? -1 : 1, 0.36, -0.36)
      .normalize()
      .multiplyScalar(
        Math.max(4 / fraction, (5.5 * innerHeight) / innerWidth) *
          Math.max(1, trial.stone.radius / 1.55),
      )
      .add(orbit.target)
    orbit.minDistance = 1.1
    orbit.maxDistance = 40
    orbit.update()
  }

  function setPlaying(value) {
    playing = value
    clock = 0
    play.textContent = value ? 'Pause' : 'Play'
  }

  function pose(i) {
    const { stone, slope: s, contact, impact, frames } = trial
    const f = frames[i]
    // The skier solves joints in world coordinates. Translate the slope
    // and obstacle together to keep that frame centred on the skier.
    world.position.set(-f.x, -s.dz * f.z, -f.z)
    if (i <= contact || f.phase === 'Stopped') {
      const run = descend({ ...newRun(), speed: f.speed }, trial.degrees, 'auto', 0, { steer: 0 })
      view.stride(0, { ...motion(0, 0), run })
      if (i === contact) body = view.stride.ragdoll(impact)
    } else {
      const wall = rockContact(stone, f.x, f.z, s)
      body(1 / impactFPS, s, f.recover, { ...wall, crossing: impact.crossing, x: -f.x, z: -f.z }, f)
    }
  }

  function seek(next) {
    if (!view.stride) {
      time.value = next
      return
    }
    const clamped = Math.min(next, trial.frames.length - 1)
    if (clamped < frame) frame = -1
    while (frame < clamped) pose(++frame)
    const f = trial.frames[frame]
    time.value = frame
    $('hitClock').textContent =
      `${(frame / impactFPS).toFixed(2)} s / ${(time.max / impactFPS).toFixed(2)} s`
    const offset = frame - trial.contact
    const label =
      offset === 0
        ? 'Impact frame'
        : `${Math.abs(offset)} frame${Math.abs(offset) === 1 ? '' : 's'}${offset < 0 ? ' before' : ' after'} contact`
    $('hitStats').textContent = `${f.phase} · ${(3.6 * f.speed).toFixed(1)} km/h · ${label}`
    if (frame === trial.frames.length - 1) setPlaying(false)
  }

  function replay() {
    frame = -1
    seek(0)
    setPlaying(true)
  }

  function load() {
    for (const input of [speed, angle, slope]) {
      input.value = T.MathUtils.clamp(
        Math.round(Number(input.value)),
        Number(input.min),
        Number(input.max),
      )
    }
    configure()
    replay()
  }

  function configure() {
    const scale = Number(size.value) / 100
    $('hitScale').value = `${size.value}%`
    size.setAttribute('aria-valuetext', `${size.value}%`)
    trial = rockScenario(Number(speed.value), Number(angle.value), Number(slope.value), scale)
    const { stone, frames } = trial
    ground.rotation.x = Math.atan(-trial.slope.dz) - Math.PI / 2
    rock.setMatrixAt(
      0,
      new T.Matrix4()
        .makeScale(stone.radius, stone.h, stone.radius * stone.width)
        .setPosition(0, -stone.h * 0.13, 0),
    )
    rock.instanceMatrix.needsUpdate = true
    rock.computeBoundingSphere()
    time.max = frames.length - 1
  }

  // Preview the scaled mesh at contact. On release compare the same paused
  // frame, or replay the approach if the simulation was running.
  let preview = null
  size.oninput = () => {
    preview ??= { playing, frame: Math.max(0, frame) }
    setPlaying(false)
    configure()
    frame = -1
    seek(trial.contact)
  }
  size.onchange = () => {
    if (!preview) return
    if (preview.playing) replay()
    else seek(preview.frame)
    preview = null
  }
  $('hitDefault').onclick = () => {
    size.value = 100
    size.oninput()
    size.onchange()
  }

  function enter(controls) {
    orbit = controls
    orbit.autoRotate = false
    load()
    reset()
  }

  function render(seconds) {
    if (!view.stride) return
    if (frame < 0) seek(Number(time.value))
    if (!playing) return
    clock += seconds * impactFPS * Number($('hitRate').value)
    const count = Math.floor(clock)
    clock -= count
    if (count) seek(frame + count)
  }

  speed.onchange = angle.onchange = slope.onchange = load
  time.oninput = () => {
    setPlaying(false)
    seek(Number(time.value))
  }
  play.onclick = () => (frame === trial.frames.length - 1 ? replay() : setPlaying(!playing))
  $('hitStep').onclick = () => {
    setPlaying(false)
    seek(frame + 1)
  }
  $('hitContact').onclick = () => {
    setPlaying(false)
    seek(trial.contact)
  }
  $('hitReplay').onclick = replay
  $('hitReset').onclick = reset
  return view
}
