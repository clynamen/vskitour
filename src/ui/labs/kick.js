// @ts-check
// Development kick-turn inspector: scrubable 4-phase switchback analyzer with ski-crossing readout.
import * as T from 'three'
import { t as tr } from '../../i18n/i18n.js'
import { beginKick, kickDuration, sampleKick } from '../../sim/kickturn.js'
import { motion } from '../../sim/slope.js'
import { $, button$, input$, select$ } from '../dom.js'

const kickFPS = 60

// skiPart() kind -> translation key (kick.part.* in i18n-en.js, verified
// against the dictionaries); used to interpolate the ski-crossing summary.
/** @type {Record<string, import('../../i18n/i18n.js').TranslationKey>} */
const PART_KEYS = {
  tip: 'kick.part.tip',
  tail: 'kick.part.tail',
  waist: 'kick.part.waist',
}

export function kickLab(background) {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(38, 1, 0.04, 120)
  let orbit
  let turn
  let frame = -1
  let clock = 0
  let playing = true
  let grade = 0
  let totalFrames = 300
  let cameraMode = 'side'
  const view = { scene, camera, enter, reset, render, ground: (_x, z) => -grade * z }
  scene.background = background
  scene.fog = new T.Fog(0xc3d6e5, 14, 48)
  const light = new T.DirectionalLight(0xffefd6, 2.45)
  light.position.set(-4, 8, 5)
  light.castShadow = true
  light.shadow.mapSize.set(2048, 2048)
  Object.assign(light.shadow.camera, {
    left: -4,
    right: 4,
    bottom: -4,
    top: 4,
    near: 0.1,
    far: 24,
  })
  light.shadow.normalBias = 0.006
  scene.add(light, new T.HemisphereLight(0xbcdcff, 0xe6edf2, 1.85))
  const world = new T.Group()
  scene.add(world)
  const snowTex = new T.TextureLoader().load('assets/snow.jpg')
  snowTex.wrapS = snowTex.wrapT = T.RepeatWrapping
  snowTex.repeat.set(20, 20)
  const ground = new T.Mesh(
    new T.PlaneGeometry(80, 80),
    new T.MeshStandardMaterial({
      color: 0xdce9f5,
      bumpMap: snowTex,
      bumpScale: 0.022,
      roughness: 0.93,
    }),
  )
  ground.receiveShadow = true
  world.add(ground)
  // Perpendicular contour guide lines (along X) and faint uphill axis (along Z)
  // so ski alignment to the level contour is visually unmistakable.
  const guides = new T.Group()
  const contourMat = new T.LineBasicMaterial({ color: 0x3c7ea8, transparent: true, opacity: 0.45 })
  for (let z = -2.5; z <= 2.51; z += 0.5) {
    const g = new T.BufferGeometry().setFromPoints([
      new T.Vector3(-4, 0, z),
      new T.Vector3(4, 0, z),
    ])
    guides.add(new T.Line(g, contourMat))
  }
  const axisGeo = new T.BufferGeometry().setFromPoints([
    new T.Vector3(0, 0, -3),
    new T.Vector3(0, 0, 3),
  ])
  guides.add(
    new T.Line(
      axisGeo,
      new T.LineBasicMaterial({ color: 0xd96b43, transparent: true, opacity: 0.55 }),
    ),
  )
  world.add(guides)

  const slope = input$('kickSlope')
  const approach = select$('kickApproach')
  const sideSel = select$('kickSide')
  const play = button$('kickPlay')
  const time = input$('kickTime')

  function frameView(mode = cameraMode) {
    cameraMode = mode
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
    const fraction = Math.max(0.28, (bottom - top) / innerHeight)
    const dist = Math.max(3.3 / fraction, (4.4 * innerHeight) / innerWidth)
    orbit.target.set(0, 0.55, -0.1)
    if (mode === 'top') {
      const pitch = Math.atan(grade)
      // Look nearly perpendicular down onto the tilted snow plane.
      camera.position
        .set(0, Math.cos(pitch) * dist, Math.sin(pitch) * dist + 0.25)
        .add(orbit.target)
    } else {
      camera.position.set(0.78, 0.36, 0.72).normalize().multiplyScalar(dist).add(orbit.target)
    }
    orbit.minDistance = 1.1
    orbit.maxDistance = 20
    orbit.update()
  }

  function reset() {
    frameView('side')
  }

  function setPlaying(value) {
    playing = value
    clock = 0
    play.textContent = value ? 'Pause' : 'Play'
  }

  function configure() {
    const deg = T.MathUtils.clamp(Math.round(Number(slope.value)), 0, 45)
    slope.value = deg
    const pitch = (deg * Math.PI) / 180
    grade = Math.tan(pitch)
    ground.rotation.x = pitch - Math.PI / 2
    guides.rotation.x = pitch
    guides.position.set(0, 0.012, 0)
    const heading = (Number(sideSel.value) * Number(approach.value)) / 90
    turn = beginKick(heading, grade, 0)
    const dur = kickDuration(turn)
    totalFrames = Math.max(1, Math.round(dur * kickFPS))
    // The value/max IDL attributes are strings and the browser coerces numbers
    // on assignment, but the headless DOM stub keeps the raw value — so the
    // number passes through this documented cast instead of a String() wrap.
    time.max = /** @type {any} */ (totalFrames)
  }

  function degFmt(rad) {
    let d = Math.round(((rad * 180) / Math.PI) % 360)
    if (d > 180) d -= 360
    if (d < -180) d += 360
    return `${d > 0 ? '+' : ''}${d}°`
  }

  function seek(next) {
    if (!view.stride) {
      time.value = next
      return
    }
    frame = T.MathUtils.clamp(next, 0, totalFrames)
    const dur = kickDuration(turn)
    turn.elapsed = (frame / totalFrames) * dur
    const pose = sampleKick(turn)
    const dir = pose.time < 0.5 ? turn.relative : -turn.relative
    const strideState = { ...motion((Math.atan(grade) * 180) / Math.PI, dir), terrainYaw: turn.yaw }
    view.stride(0, { ...strideState, turn: pose, pace: 0 })
    // Shift the snow guides backward as the skier steps uphill.
    world.position.set(0, grade * pose.shift, -pose.shift)
    time.value = /** @type {any} */ (frame) // documented cast, see time.max above
    $('kickClock').textContent = `${turn.elapsed.toFixed(2)} s / ${dur.toFixed(2)} s`
    const l = pose.leg(-1)
    const r = pose.leg(1)
    const c = view.stride.skiCrossing()
    const targetDeg = degFmt((-turn.exit * Math.PI) / 2)
    // pose.phase is a kick.phase.* key and c.summary a 'kick.crossing' /
    // 'kick.clear' key (both verified against i18n-en.js); the cast only
    // satisfies tr()'s TranslationKey parameter. t() ignores params a key does
    // not reference, and the cm formatting mirrors the old sim-side strings.
    const phaseText = tr(/** @type {import('../../i18n/i18n.js').TranslationKey} */ (pose.phase))
    const summary = c.crossed
      ? tr('kick.crossing', {
          left: tr(PART_KEYS[c.partLeft]),
          right: tr(PART_KEYS[c.partRight]),
          cm: (c.dist3D * 100).toFixed(1),
        })
      : tr('kick.clear', { cm: Math.round(c.dist3D * 100) })
    $('kickStats').textContent =
      `${phaseText} · L ${degFmt(l.skiYaw)} · R ${degFmt(r.skiYaw)} · ${tr('studio.kick.target')} ${targetDeg} · ${summary}`
    $('kickStats').classList.toggle('spike', c.crossed)
    if (frame === totalFrames) setPlaying(false)
  }

  function replay() {
    frame = -1
    seek(0)
    setPlaying(true)
  }

  function load() {
    configure()
    replay()
  }

  function enter(controls) {
    orbit = controls
    orbit.autoRotate = false
    load()
    frameView(cameraMode)
  }

  function render(seconds) {
    if (!view.stride) return
    if (frame < 0) seek(Number(time.value))
    if (!playing) return
    clock += seconds * kickFPS * Number(select$('kickRate').value)
    const count = Math.floor(clock)
    clock -= count
    if (count) seek(frame + count)
  }

  slope.onchange = approach.onchange = sideSel.onchange = load
  time.oninput = () => {
    setPlaying(false)
    seek(Number(time.value))
  }
  play.onclick = () => (frame === totalFrames ? replay() : setPlaying(!playing))
  $('kickStep').onclick = () => {
    setPlaying(false)
    seek(frame + 2)
  }
  $('kickReplay').onclick = replay
  $('kickReset').onclick = () => frameView('side')
  $('kickTop').onclick = () => frameView('top')
  return view
}
