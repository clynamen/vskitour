// @ts-check
import * as T from 'three'
import { makeRandom } from '../../sim/random.js'
import { powder } from '../../render/powder.js'
import { $, input$, select$ } from '../dom.js'
import { createSpeedState, resetSpeedState, stepSpeedState } from '../../sim/speed.js'

export { createSpeedState, resetSpeedState, stepSpeedState }

const DEG = Math.PI / 180

function makeSnowRunwayTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 512
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#e4eef8'
  ctx.fillRect(0, 0, 512, 512)
  // Subtle snow grain
  const rand = makeRandom(4123)
  for (let i = 0; i < 6000; i++) {
    const v = 218 + Math.floor(rand() * 26)
    ctx.fillStyle = `rgba(${v - 10},${v},${v + 10},0.28)`
    ctx.fillRect(rand() * 512, rand() * 512, 2 + rand() * 4, 2 + rand() * 4)
  }
  // Crisp 10 m grid bands (texture tile = 20 m × 20 m -> 2 bands per tile)
  ctx.fillStyle = 'rgba(58,108,148,0.16)'
  ctx.fillRect(0, 0, 512, 5)
  ctx.fillRect(0, 256, 512, 3)
  ctx.fillStyle = 'rgba(58,108,148,0.12)'
  ctx.fillRect(254, 0, 4, 512)
  const tex = new T.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

function paintSignCanvas(canvas, surfaceM, aerialM) {
  const ctx = canvas.getContext('2d')
  const w = canvas.width,
    h = canvas.height
  ctx.clearRect(0, 0, w, h)
  // Alpine marker plate
  ctx.fillStyle = '#10283c'
  ctx.beginPath()
  ctx.roundRect(6, 6, w - 12, h - 12, 22)
  ctx.fill()
  ctx.lineWidth = 8
  ctx.strokeStyle = surfaceM === 0 ? '#6ef3db' : '#ff9f43'
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#ffffff'
  ctx.font = '700 66px -apple-system,BlinkMacSystemFont,sans-serif'
  const label = surfaceM === 0 ? 'START · 0 m' : `${Math.abs(surfaceM)} m`
  ctx.fillText(label, w / 2, h * 0.42)

  ctx.fillStyle = '#a8d6f0'
  ctx.font = '600 32px -apple-system,BlinkMacSystemFont,sans-serif'
  const sub = surfaceM === 0 ? 'SURFACE · AERIAL' : `aerial ${aerialM.toFixed(0)} m`
  ctx.fillText(sub, w / 2, h * 0.77)
}

function createDistanceSign() {
  const group = new T.Group()
  const postMat = new T.MeshStandardMaterial({ color: 0x574031, roughness: 0.88 })
  const post = new T.Mesh(new T.CylinderGeometry(0.065, 0.075, 2.55, 8), postMat)
  post.position.y = 1.22
  post.castShadow = post.receiveShadow = true
  group.add(post)

  const canvas = document.createElement('canvas')
  canvas.width = 384
  canvas.height = 192
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  const boardMat = new T.MeshStandardMaterial({ map: tex, roughness: 0.55 })
  const backMat = new T.MeshStandardMaterial({ color: 0x1b3348, roughness: 0.75 })
  const board = new T.Mesh(new T.BoxGeometry(2.35, 1.12, 0.09), [
    backMat,
    backMat,
    backMat,
    backMat,
    boardMat,
    boardMat,
  ])
  board.position.y = 2.32
  board.castShadow = board.receiveShadow = true
  group.add(board)

  let lastKey = ''
  function setDistance(surfaceM, aerialM) {
    const key = surfaceM + '|' + Math.round(aerialM)
    if (key === lastKey) return
    lastKey = key
    paintSignCanvas(canvas, surfaceM, aerialM)
    tex.needsUpdate = true
  }
  return { group, setDistance }
}

export function speedLab(background, readKeys, debugState) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(49, 1, 0.05, 900)
  scene.background = background
  scene.fog = new T.Fog(0xc5d9ea, 140, 680)

  const light = new T.DirectionalLight(0xffefd6, 2.55)
  light.position.set(-14, 26, 10)
  light.castShadow = true
  light.shadow.mapSize.set(2048, 2048)
  Object.assign(light.shadow.camera, {
    left: -14,
    right: 14,
    bottom: -14,
    top: 14,
    near: 1,
    far: 70,
  })
  light.shadow.normalBias = 0.012
  scene.add(light, light.target, new T.HemisphereLight(0xc2dcff, 0xe6eef6, 1.85))

  const runwayTex = makeSnowRunwayTexture()
  const runwayW = 320,
    runwayL = 960,
    tileMeters = 20
  runwayTex.repeat.set(runwayW / tileMeters, runwayL / tileMeters)
  const groundMat = new T.MeshStandardMaterial({ map: runwayTex, roughness: 0.9 })
  const ground = new T.Mesh(new T.PlaneGeometry(runwayW, runwayL), groundMat)
  ground.receiveShadow = true
  scene.add(ground)

  // Runway edge lines at x = ±4.8 m (9.6 m wide track corridor)
  const railMat = new T.MeshBasicMaterial({ color: 0x2d74a8, transparent: true, opacity: 0.32 })
  const rails = [-4.8, 4.8].map((offset) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(0.16, runwayL), railMat)
    mesh.position.set(offset, 0, 0.02)
    return mesh
  })
  const railGroup = new T.Group()
  railGroup.add(...rails)
  scene.add(railGroup)

  // Pool of 100 m distance sign pairs (left + right of runway)
  const SIGN_PAIRS = 11
  const signPool = Array.from({ length: SIGN_PAIRS }, () => ({
    left: createDistanceSign(),
    right: createDistanceSign(),
  }))
  for (const pair of signPool) scene.add(pair.left.group, pair.right.group)

  // Intermediate 25 m piste poles along both edges for crisp speed perception
  const POLE_PAIRS = 36
  const poleGeo = new T.CylinderGeometry(0.045, 0.05, 1.75, 6)
  poleGeo.translate(0, 0.85, 0)
  const poleMat = new T.MeshStandardMaterial({ color: 0xe2692c, roughness: 0.65 })
  const poles = new T.InstancedMesh(poleGeo, poleMat, POLE_PAIRS * 2)
  poles.castShadow = false
  poles.receiveShadow = true
  poles.frustumCulled = false
  scene.add(poles)
  const poleObj = new T.Object3D()

  const fx = powder(scene, debugState)
  fx.reset(true)

  const state = createSpeedState(20, 'downhill', 'straight')
  let orbit,
    playing = true,
    camPreset = 'follow'

  const slopeSlider = input$('speedSlope'),
    slopeNum = input$('speedSlopeNum')
  const modeSel = select$('speedMode'),
    styleSel = select$('speedStyle')
  const playBtn = $('speedPlay')
  const kmhOut = $('speedKmh'),
    msOut = $('speedMs')
  const vmsOut = $('speedVertMs'),
    vmhOut = $('speedVertMh')
  const surfOut = $('speedSurface'),
    airOut = $('speedAerial'),
    vertOut = $('speedVertical')

  function setPlaying(value) {
    playing = value
    if (playBtn) playBtn.textContent = value ? 'Pause' : 'Play'
  }

  function syncStyleOptions() {
    if (!styleSel) return
    const ascent = state.mode === 'ascent'
    styleSel.hidden = false
    for (const opt of styleSel.options) {
      const isDownhillOpt =
        opt.value === 'straight' ||
        opt.value === 'auto' ||
        opt.value === 'short' ||
        opt.value === 'wide'
      const isAscentOpt = opt.value === 'climb'
      if (opt.value === 'manual') opt.hidden = false
      else opt.hidden = ascent ? isDownhillOpt : isAscentOpt
    }
    if (ascent && state.style !== 'manual' && state.style !== 'climb') state.style = 'climb'
    if (!ascent && state.style === 'climb') state.style = 'straight'
    styleSel.value = state.style
  }

  function applySlope(deg) {
    const clamped = T.MathUtils.clamp(Math.round(Number(deg) || 0), 0, 45)
    state.degrees = clamped
    if (slopeSlider) slopeSlider.value = String(clamped)
    if (slopeNum) slopeNum.value = String(clamped)
    const pitch = clamped * DEG
    ground.rotation.x = pitch - Math.PI / 2
    railGroup.rotation.x = pitch - Math.PI / 2
    updateMarkers()
  }

  function updateMarkers() {
    const pitch = state.degrees * DEG
    const cosP = Math.cos(pitch),
      sinP = Math.sin(pitch)
    // Scroll runway grid texture smoothly with skier position
    runwayTex.offset.set(state.x / tileMeters, -state.slopePos / tileMeters)
    railGroup.position.set(-state.x, 0, 0)

    // Place 100 m distance sign pairs
    const base100 = Math.round(state.slopePos / 100) * 100
    const half = Math.floor(SIGN_PAIRS / 2)
    for (let i = 0; i < SIGN_PAIRS; i++) {
      const m = base100 + (i - half) * 100
      const dS = m - state.slopePos
      const y = -dS * sinP
      const z = dS * cosP
      const aerial = Math.abs(m) * cosP
      const pair = signPool[i]
      pair.left.setDistance(m, aerial)
      pair.right.setDistance(m, aerial)
      pair.left.group.position.set(-5.6 - state.x, y, z)
      pair.right.group.position.set(5.6 - state.x, y, z)
      // Face uphill for downhill runs, downhill for ascent runs
      const yaw = state.mode === 'ascent' ? 0 : Math.PI
      pair.left.group.rotation.y = yaw + 0.22
      pair.right.group.rotation.y = yaw - 0.22
    }

    // Place 25 m intermediate poles (skipping exact 100 m sign locations)
    const base25 = Math.round(state.slopePos / 25) * 25
    const halfP = Math.floor(POLE_PAIRS / 2)
    let count = 0
    for (let i = 0; i < POLE_PAIRS; i++) {
      const m = base25 + (i - halfP) * 25
      if (m % 100 === 0) continue
      const dS = m - state.slopePos
      const y = -dS * sinP
      const z = dS * cosP
      for (const side of [-5.2, 5.2]) {
        poleObj.position.set(side - state.x, y, z)
        poleObj.rotation.set(0, 0, 0)
        poleObj.scale.set(1, 1, 1)
        poleObj.updateMatrix()
        poles.setMatrixAt(count++, poleObj.matrix)
      }
    }
    poles.count = count
    poles.instanceMatrix.needsUpdate = true
  }

  function updateReadouts() {
    if (kmhOut) kmhOut.textContent = state.speedKmh.toFixed(1) + ' km/h'
    if (msOut) msOut.textContent = state.speedMs.toFixed(2) + ' m/s'
    if (vmsOut) {
      const sign = state.verticalSpeedMs >= 0 ? '+' : ''
      vmsOut.textContent = sign + state.verticalSpeedMs.toFixed(2) + ' m/s'
    }
    if (vmhOut) {
      const sign = state.verticalSpeedMh >= 0 ? '+' : ''
      vmhOut.textContent = sign + Math.round(state.verticalSpeedMh) + ' m/h'
    }
    if (surfOut) surfOut.textContent = state.surfaceDist.toFixed(1) + ' m'
    if (airOut) airOut.textContent = state.aerialDist.toFixed(1) + ' m'
    if (vertOut) {
      const sign = state.y >= 0 ? '+' : ''
      vertOut.textContent = sign + state.y.toFixed(1) + ' m'
    }
  }

  function frameView(preset = camPreset) {
    camPreset = preset
    if (!orbit) return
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
    const pitch = state.degrees * DEG
    orbit.target.set(0, 0.98, 0)
    if (preset === 'side') {
      camera.position.set(7.2, 2.1, 1.8)
    } else if (state.mode === 'ascent') {
      camera.position.set(0.8, 1.5, 5.1)
    } else {
      // Behind and slightly above the skier looking down the runway & 100 m signs.
      camera.position.set(-0.65, 2.2 + 4.5 * Math.sin(pitch), -4.8 * Math.cos(pitch))
    }
    orbit.minDistance = 1.6
    orbit.maxDistance = 42
    orbit.update()
  }

  function resetRun() {
    resetSpeedState(state)
    fx.reset(state.mode === 'downhill')
    updateMarkers()
    updateReadouts()
    if (view.stride) {
      const res = stepSpeedState(state, 0, null, false)
      view.stride(res.phase ?? 0, res.pose)
    }
  }

  function reset() {
    frameView(camPreset)
  }

  function enter(controls) {
    orbit = controls
    orbit.autoRotate = false
    syncStyleOptions()
    applySlope(state.degrees)
    resetRun()
    setPlaying(true)
    frameView('follow')
  }

  const groundHeight = (x, z) => -z * Math.tan(state.degrees * DEG)

  function render(seconds) {
    if (!view.stride) return
    const dt = playing ? Math.min(0.05, seconds) : 0
    const keys = readKeys?.() || { forward: false, steer: 0, brake: false, sprint: false }
    const res = stepSpeedState(state, dt, keys, keys.sprint)
    view.stride(res.phase ?? 0, res.pose)
    if (state.mode === 'downhill') {
      fx.advance(res.frame, dt, res.dx)
    }
    updateMarkers()
    updateReadouts()
  }

  if (slopeSlider) slopeSlider.oninput = () => applySlope(slopeSlider.value)
  if (slopeNum) slopeNum.onchange = () => applySlope(slopeNum.value)
  if (modeSel)
    modeSel.onchange = () => {
      state.mode = modeSel.value
      syncStyleOptions()
      resetRun()
      frameView('follow')
    }
  if (styleSel)
    styleSel.onchange = () => {
      state.style = styleSel.value
    }
  if (playBtn) playBtn.onclick = () => setPlaying(!playing)
  const resetBtn = $('speedReset'),
    sideBtn = $('speedSide'),
    followBtn = $('speedFollow')
  if (resetBtn)
    resetBtn.onclick = () => {
      resetRun()
      setPlaying(true)
    }
  if (followBtn) followBtn.onclick = () => frameView('follow')
  if (sideBtn) sideBtn.onclick = () => frameView('side')

  const view = { scene, camera, enter, reset, render, ground: groundHeight }
  return view
}
