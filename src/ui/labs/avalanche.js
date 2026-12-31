// Development avalanche inspector: replay seeded or recorded slides in an isolated world.
import * as T from 'three'
import { avalanche } from '../../render/avalanche.js'
import { landscape } from '../../render/terrain.js'
import { $ } from '../dom.js'

// Run the production simulation in a separate world. Seeking backward rebuilds
// from the release snapshot so erosion, entrainment and rock motion rewind too.
export function avalancheLab(lastRelease) {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(48, 1, 0.12, 95000)
  const snow = landscape(scene)
  const fx = avalanche(scene, snow)
  const kind = $('labKind')
  const pitch = $('labPitch')
  const seed = $('labSeed')
  const time = $('labTime')
  const play = $('labPlay')
  const focus = $('labFocus')
  const fps = 30
  const depth = $('labDepth')
  const autoDepth = $('labAutoDepth')
  let releaseDepth
  const delta = new T.Vector3()
  let orbit
  let source
  let slide
  let reading
  let frame
  let target
  let clock
  let playing
  let pathIndex
  let customPitch = pitch.value
  let customSeed = seed.value

  function layers() {
    fx.layers($('labPowder').checked, $('labDebris').checked)
  }

  function setPlaying(value) {
    playing = value
    play.textContent = value ? 'Pause' : 'Play'
    clock = 0
  }

  function reset() {
    const top = $('studioTop').getBoundingClientRect().bottom
    const bottom = $('studioBottom').getBoundingClientRect().top
    const aspect = innerWidth / innerHeight
    camera.setViewOffset(
      innerWidth,
      innerHeight,
      0,
      (innerHeight - top - bottom) / 2,
      innerWidth,
      innerHeight,
    )
    const span = Math.max(14, slide.dist + slide.length * 0.78, slide.width)
    const distance = (span * 1.35) / Math.max(0.32, Math.min(aspect, (bottom - top) / innerHeight))
    const { yaw, feet } = source
    const center = (slide.dist - slide.length) * 0.4
    const x = feet.x + Math.sin(yaw) * center
    const z = feet.z + Math.cos(yaw) * center
    orbit.target.set(x, snow.baseHeight(x, z), z)
    camera.position
      .set(1, 0.54, 0.34)
      .normalize()
      .applyAxisAngle(new T.Vector3(0, 1, 0), yaw)
      .multiplyScalar(distance)
      .add(orbit.target)
    orbit.minDistance = 0.7
    orbit.maxDistance = Math.max(250, distance * 2)
    orbit.update()
  }

  function report() {
    snow.refreshDepth()
    snow.cull()
    $('labStats').classList.toggle('spike', reading.step > 0.5)
    focus.disabled = reading.peak === 0
    const released = slide.stats.released
    const entrained = slide.stats.entrained
    const fmt = (v) => v.toFixed(v < 1 ? 2 : 1)
    $('labStats').textContent =
      `${fmt(released)} + ${fmt(entrained)} m³ entrained · Peak ${reading.peak.toFixed(2)} m · Step ${reading.step.toFixed(2)} m`
    $('labClock').textContent = `${(frame / fps).toFixed(2)} s / ${(time.max / fps).toFixed(2)} s`
    if (frame === target) time.value = frame
  }

  function rewind() {
    fx.stop()
    const { tour } = source
    const before = tour ? tour.sample(-snow.offset.x, -snow.offset.y) : 0
    delta.set(source.offset.x - snow.offset.x, 0, source.offset.y - snow.offset.y)
    snow.offset.copy(source.offset)
    snow.follow()
    if (tour) {
      delta.y = before - tour.sample(-snow.offset.x, -snow.offset.y)
      camera.position.add(delta)
      orbit.target.add(delta)
    }
    snow.rewind()
    if (source.bed) for (const [key, d] of source.bed) snow.ledger.bed.set(key, d)
    const { feet, offset } = source
    depth.max = Math.round(100 * snow.ledger.thickness(feet.x - offset.x, feet.z - offset.y))
    // A glide slab shears at the ground: the whole pack detaches, so the
    // detached-layer slider is pinned to the full snow height and locked.
    const glide = source.options.kind === 'glide'
    depth.disabled = glide
    document.querySelector('label[for="labDepth"]').textContent = glide
      ? 'Entire pack'
      : 'Detached layer'
    slide = fx.trigger(source.degrees, feet, source.yaw, {
      ...source.options,
      releaseDepth: glide ? undefined : releaseDepth,
    })
    depth.value = Math.round(slide.depth * 100)
    autoDepth.disabled = glide || releaseDepth === undefined
    showDepth()
    frame = target = pathIndex = 0
    time.max = Math.ceil((slide.duration + 1) * fps)
    fx.advance(0)
    reading = snow.ledger.inspect()
    layers()
    report()
  }

  function showDepth() {
    const label = `${depth.value} cm`
    $('labThickness').value = label
    depth.setAttribute('aria-valuetext', label)
  }

  function changeDepth(value) {
    // Keep the requested frame even if an earlier seek is still catching up.
    const previous = target
    releaseDepth = value
    rewind()
    if (!playing) seek(previous)
  }

  depth.oninput = showDepth
  depth.onchange = () => changeDepth(Number(depth.value) / 100)
  autoDepth.onclick = () => changeDepth(undefined)

  function load() {
    const recorded = kind.value === 'last'
    pitch.disabled = seed.disabled = recorded
    if (recorded) {
      const last = lastRelease()
      source = { ...last, path: last.path.slice() }
      pitch.value = last.degrees.toFixed(1)
      seed.value = last.options.seed
    } else {
      pitch.value = customPitch
      seed.value = customSeed
      source = {
        tour: null,
        degrees: Number(pitch.value),
        feet: new T.Vector3(0, 0, -6),
        offset: new T.Vector2(),
        yaw: 0,
        path: [],
        options: {
          kind: kind.value,
          scenario: kind.value === 'glide' ? 'spring' : 'storm',
          seed: Number(seed.value),
        },
      }
    }
    fx.stop()
    snow.generate(source.tour)
    if (!source.tour) snow.pitch(Math.tan((source.degrees * Math.PI) / 180))
    snow.conditions(source.options.scenario)
    rewind()
    reset()
    setPlaying(true)
  }

  function tick() {
    const age = ++frame / fps
    // Reproduce the moving terrain origin without adding a skier to the scene.
    const { path, tour } = source
    if (path.length) {
      while (pathIndex < path.length && path[pathIndex].age < age) pathIndex++
      const a = path[pathIndex - 1] || { age: 0, x: source.offset.x, z: source.offset.y }
      const b = path[pathIndex] || a
      const u = (age - a.age) / (b.age - a.age || 1)
      const x = T.MathUtils.lerp(a.x, b.x, u)
      const z = T.MathUtils.lerp(a.z, b.z, u)
      if (tour) {
        delta.set(
          x - snow.offset.x,
          tour.sample(-snow.offset.x, -snow.offset.y) - tour.sample(-x, -z),
          z - snow.offset.y,
        )
        camera.position.add(delta)
        orbit.target.add(delta)
      }
      snow.offset.set(x, z)
      snow.follow()
    }
    fx.advance(1 / fps)
    snow.moveRocks(1 / fps, fx.flow)
  }

  function render(seconds) {
    if (playing) {
      clock += seconds * fps * Number($('labRate').value)
      target = Math.min(Number(time.max), target + Math.floor(clock))
      clock %= 1
    }
    if (frame !== target) {
      // Keep input responsive during long seeks.
      const end = Math.min(frame + 4, target)
      while (frame < end) {
        tick()
        const previous = reading.step
        reading = snow.ledger.inspect()
        if (playing && $('labTrap').checked && previous <= 0.5 && reading.step > 0.5) {
          target = frame
          setPlaying(false)
          break
        }
      }
      report()
    }
    if (playing && frame >= Number(time.max)) setPlaying(false)
  }

  function seek(next) {
    setPlaying(false)
    if (next < frame) rewind()
    target = Math.min(next, Number(time.max))
    time.value = target
  }

  time.oninput = () => seek(Number(time.value))
  play.onclick = () => {
    if (frame >= Number(time.max)) rewind()
    target = frame
    setPlaying(!playing)
  }
  $('labReplay').onclick = () => {
    rewind()
    setPlaying(true)
  }
  $('labStep').onclick = () => seek(frame + 1)
  $('labReset').onclick = reset
  $('labPowder').onchange = $('labDebris').onchange = layers
  kind.onchange = () => {
    releaseDepth = undefined
    load()
  }
  pitch.onchange = seed.onchange = () => {
    for (const input of [pitch, seed]) {
      input.value = T.MathUtils.clamp(
        Math.round(Number(input.value)),
        Number(input.min),
        Number(input.max),
      )
    }
    customPitch = pitch.value
    customSeed = seed.value
    load()
  }
  focus.onclick = () => {
    seek(frame)
    const x = reading.x + snow.offset.x
    const z = reading.z + snow.offset.y
    camera.position.sub(orbit.target).setLength(8)
    orbit.target.set(x, snow.height(x, z), z)
    camera.position.add(orbit.target)
    orbit.update()
  }

  function enter(controls) {
    orbit = controls
    orbit.autoRotate = false
    const last = lastRelease()
    kind.options[0].disabled = !last
    releaseDepth = undefined
    kind.value = last ? 'last' : 'wide'
    load()
  }

  return { scene, camera, enter, reset, render, ground: snow.cameraGround }
}
