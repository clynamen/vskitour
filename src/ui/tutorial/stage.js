// @ts-check
// 3D tutorial diorama, camera framing, Trigger Lab physics/visual FX, and avalanche-type stage.
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { t as tr } from '../../i18n/i18n.js'
import { clearGround } from '../../render/terrain.js'
import { dioramaProps, makeForcePlunger } from '../../render/tutorial-diorama.js'
import { fallLine } from '../../sim/descent.js'
import { evaluatePress, windDirections } from '../../sim/likelihood.js'
import { CH_LAB, CH_TERRAIN, CH_TYPES, forceLabel, labPresets, tutorialTerrain } from './content.js'
import { createLabFx } from './lab-fx.js'
import { createTutorialPins } from './pins.js'
import { $ } from '../dom.js'

const { smoothstep } = T.MathUtils

function pct(v) {
  return v === 0 ? '0%' : v < 0.001 ? '<0.1%' : `${(100 * v).toFixed(1)}%`
}

// Same compact query as mobile.js, evaluated lazily so node tests can
// import this module without a DOM.
function compactView() {
  return (
    typeof matchMedia === 'function' &&
    matchMedia('(pointer:coarse), (max-width:760px), (max-height:540px)').matches
  )
}

// Frame a set of POI points ({x,y,z,r} with ring radius r) by aiming at
// their centroid and pulling back along the authored view direction until
// every point fits inside the frustum with an NDC margin. Never zooms in
// past the authored distance. Used on compact viewports, where the authored
// desktop framing would crop edge pins. Pure, exported for tests.
export function fitCameraToPoints(points, pos, target, fov, aspect, minDist, lift = 0) {
  if (!points.length) return null
  const dir = pos.clone().sub(target)
  if (dir.lengthSq() < 1e-6) return null
  const authoredDist = dir.length()
  dir.normalize()
  const center = new T.Vector3()
  for (const p of points) center.add(new T.Vector3(p.x, p.y, p.z))
  center.divideScalar(points.length)
  const tanV = Math.tan((fov * Math.PI) / 360)
  const tanH = tanV * aspect
  // Aim slightly below the centroid so the points sit higher on screen,
  // clear of the bottom step card on phones.
  center.y -= 0.16 * authoredDist * tanV
  const forward = dir.clone().negate()
  const right = new T.Vector3().crossVectors(forward, T.Object3D.DEFAULT_UP)
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0)
  else right.normalize()
  const up = new T.Vector3().crossVectors(right, forward).normalize()
  const MX = 0.8
  const MY = 0.8 - lift
  const q = new T.Vector3()
  // Never zoom in past the authored distance: steps whose POIs are clustered
  // keep their authored wide framing, only the aim shifts to the centroid.
  let dist = Math.max(minDist, authoredDist)
  for (const p of points) {
    q.set(p.x, p.y, p.z).sub(center)
    const depth0 = q.dot(forward)
    dist = Math.max(
      dist,
      (Math.abs(q.dot(right)) + p.r) / (tanH * MX) - depth0,
      (Math.abs(q.dot(up)) + p.r) / (tanV * MY) - depth0,
      5 - depth0,
    )
  }
  // Reserve extra room for guides above the expanded lesson card. Move the
  // camera and target together to preserve the direction of the arrows.
  center.addScaledVector(up, -lift * dist * tanV)
  return { pos: center.clone().addScaledVector(dir, dist), target: center, dist }
}

export function createTutorialStage({ ctx, card, pinsEl, getChapter, getActive }) {
  let tour = null
  let props = null
  const pins = createTutorialPins(ctx.scene, pinsEl, card)
  let orbit = null
  let view = null
  let anim = null
  let baseY = 0
  let elapsed = 0
  let probe = { x: 0, z: -64 }
  let labForce = 120
  let plunger = null
  const labFx = createLabFx(ctx.scene, (target, detail) => {
    launchSlideAt(
      target.x,
      target.z,
      target.angle,
      target.slope,
      tr('tutLab.remoteTrigger'),
      detail,
    )
  })
  let activeSlideFocus = null
  let massifPropsAttached = false
  let typeSpeed = 1
  let typePlaying = false
  const raycaster = new T.Raycaster()
  const pointer = new T.Vector2()
  let downPos = null

  function ensureTour() {
    if (!tour) tour = tutorialTerrain()
    return tour
  }

  const clearPins = pins.clearPins

  function clearDioramaScene() {
    labFx.clear()
    ctx.slideFX.stop()
    activeSlideFocus = null
    // Chapters share the same terrain. Retain the detached meshes until exit.
    detachMassifProps()
    if (plunger) ctx.scene.remove(plunger.group)
    pins.clear()
    if (orbit) {
      orbit.dispose()
      orbit = null
    }
    view = null
    pinsEl.hidden = true
  }

  function ensureOrbit() {
    if (orbit) return
    view = ctx.camera.clone()
    view.far = 2100
    view.near = 0.12
    view.updateProjectionMatrix()
    view.position.set(125, 76, 22)
    orbit = new OrbitControls(view, ctx.domElement)
    orbit.target.set(6, 18, -64)
    orbit.minDistance = 14
    orbit.maxDistance = 260
    orbit.maxPolarAngle = Math.PI * 0.48
    orbit.enableDamping = true
    orbit.addEventListener('start', () => {
      anim = null
    })
    orbit.update()
  }

  function ensureProps() {
    ensureTour()
    if (!props) {
      baseY = tour.sample(0, 0)
      props = dioramaProps(tour, baseY, ctx.graphics.lodPrefs?.quality)
    }
    return props
  }

  function attachMassifProps(offsetX, offsetZ) {
    ensureProps()
    if (!massifPropsAttached) {
      ctx.scene.add(props)
      massifPropsAttached = true
    }
    props.position.set(offsetX, baseY - tour.sample(-offsetX, -offsetZ), offsetZ)
  }

  function detachMassifProps() {
    if (props && massifPropsAttached) {
      ctx.scene.remove(props)
      massifPropsAttached = false
    }
  }

  function syncMassifProps() {
    if (props && tour) {
      props.position.set(
        ctx.snow.offset.x,
        baseY - tour.sample(-ctx.snow.offset.x, -ctx.snow.offset.y),
        ctx.snow.offset.y,
      )
    }
  }

  function ensureDiorama() {
    ensureProps()
    props.position.set(0, 0, 0)
    if (!massifPropsAttached) {
      ctx.scene.add(props)
      massifPropsAttached = true
    }
    plunger ??= makeForcePlunger()
    plunger.group.visible = false
    ctx.scene.add(plunger.group)
    ensureOrbit()
    orbit.minDistance = 14
    orbit.maxDistance = 260
    pinsEl.hidden = false
  }

  function rebuildRings(pinList) {
    pins.rebuild(tour, baseY, pinList)
  }

  function updatePlunger() {
    if (!plunger || !tour) return
    plunger.group.visible = getChapter() === CH_LAB
    if (getChapter() !== CH_LAB) return
    const y = tour.sample(probe.x, probe.z) - baseY
    const lift = labFx.lift(elapsed)
    plunger.group.position.set(probe.x, y + lift, probe.z)
    const scale = 0.65 + 1.05 * ((labForce - 20) / 330)
    plunger.group.scale.set(scale, scale, scale)
    const tone = labForce < 90 ? 0x5ef0d6 : labForce < 185 ? 0xffc45c : 0xff684c
    plunger.mat.color.setHex(tone)
  }

  function evalLabPoint() {
    if (!tour) return null
    const st = ctx.getState()
    const assessment = evaluatePress(tour, probe, st.scenario, {
      wind: windDirections[st.wind],
      riskMap: ctx.snow.riskMap,
      factors: st.factors,
      force: labForce,
    })
    return { ...assessment, state: st }
  }

  function refreshLabStats() {
    if (!getActive() || getChapter() !== CH_LAB) return
    const ev = evalLabPoint()
    if (!ev) return
    $('labForceVal').textContent = `${labForce} kg · ${tr(forceLabel(labForce))}`
    $('labLocalPct').textContent = pct(ev.local.probability)
    $('labRemotePct').textContent = ev.remote.target
      ? `${pct(ev.remote.probability)} (${Math.round(ev.remote.target.dist)}${tr('tutLab.mUp')})`
      : '0%'
    $('labTotalPct').textContent = pct(ev.total)
    $('labSpotInfo').textContent =
      Math.round(ev.slope.angle) +
      tr('tutLab.slopeAt') +
      ev.local.driverLabels.forest +
      ' · ' +
      ev.local.driverLabels.wind
    updatePlunger()
  }

  function setProbePoint(x, z) {
    probe = { x, z }
    pins.setProbe(tour, baseY, probe)
    ctx.onProbe(probe)
    refreshLabStats()
  }

  function setProbeByKey(key) {
    const pt = tour.landmarks[key]
    if (pt) setProbePoint(pt.x, pt.z)
  }

  function launchSlideAt(x, z, angle, slopeObj, label, detail) {
    const st = ctx.getState()
    const origin = new T.Vector3(x, 0, z)
    const yaw = fallLine(slopeObj)
    const options = {
      scenario: st.scenario,
      kind: 'slab',
      terrain: true,
      wind: windDirections[st.wind],
      seed: Math.floor(Math.random() * 4294967296),
    }
    const slide = ctx.slideFX.trigger(angle, origin, yaw, options)
    if (slide) {
      activeSlideFocus = { x, z }
      $('labResult').className = 'labResult triggered'
      $('labResult').textContent =
        `${label}: ${slide.name} (${Math.round(slide.dist)}${tr('status.runout')}) — ${detail}`
      $('labResult').hidden = false
    } else {
      $('labResult').className = 'labResult held'
      $('labResult').textContent = tr('tutLab.tooShallow', { angle: Math.round(angle) })
      $('labResult').hidden = false
    }
  }

  function triggerRemoteVisual(remote, detail) {
    labFx.crack(tour, baseY, remote, detail)
    $('labResult').className = 'labResult remote'
    $('labResult').textContent = tr('tutLab.whumpf', { dist: Math.round(remote.target.dist) })
    $('labResult').hidden = false
  }

  function pressSnow() {
    if (!getActive() || getChapter() !== CH_LAB) return
    const ev = evalLabPoint()
    if (!ev) return
    ctx.slideFX.stop()
    const pLocal = ev.local.probability
    const pRemote = ev.remote.probability
    const roll = Math.random()
    const waveColor = roll < ev.total ? 0xff684c : 0x5ef0d6
    labFx.press(tour, baseY, probe, waveColor)

    if (roll < pLocal) {
      const reason = tr('tutLab.localReason', {
        kg: labForce,
        angle: Math.round(ev.slope.angle),
        driver: ev.local.dominant || ev.local.driverLabels.wind,
        pct: pct(pLocal),
      })
      launchSlideAt(probe.x, probe.z, ev.slope.angle, ev.slope, tr('tutLab.localTrigger'), reason)
    } else if (ev.remote.target && roll < ev.total) {
      const reason = tr('tutLab.remoteReason', {
        kg: labForce,
        angle: Math.round(ev.slope.angle),
        dist: Math.round(ev.remote.target.dist),
        startAngle: Math.round(ev.remote.target.angle),
        pct: pct(pRemote),
      })
      triggerRemoteVisual(ev.remote, reason)
    } else {
      $('labResult').className = 'labResult held'
      const hint =
        ev.slope.angle < 23 && ev.remote.target
          ? tr('tutLab.snowHeldRemote', {
              pct: pct(pRemote),
              angle: Math.round(ev.remote.target.angle),
            })
          : ev.local.raw.forest > 0.35
            ? tr('tutLab.snowHeldForest', {
                pct: pct(ev.total),
                driver: ev.local.driverLabels.forest,
                kg: labForce,
              })
            : tr('tutLab.snowHeld', { pct: pct(ev.total), kg: labForce })
      $('labResult').textContent = hint
      $('labResult').hidden = false
    }
  }

  function frameTerrainStep(step) {
    const fromPos = view.position.clone()
    const fromTarget = orbit.target.clone()
    const toPos = new T.Vector3(...step.camera.pos)
    const toTarget = new T.Vector3(...step.camera.target)
    if (compactView()) {
      // Reframe so every POI ring (and the probe) is on screen.
      const pts = pins.points(tour, baseY, probe)
      const fit = fitCameraToPoints(
        pts,
        toPos,
        toTarget,
        ctx.camera.fov,
        ctx.camera.aspect,
        orbit.minDistance,
        step.camera.compactLift,
      )
      if (fit) {
        toPos.copy(fit.pos)
        toTarget.copy(fit.target)
        // Allow zooming back out far enough to keep every POI in view.
        if (fit.dist > orbit.maxDistance) orbit.maxDistance = Math.ceil(fit.dist * 1.05)
      }
    }
    anim = { fromPos, fromTarget, toPos, toTarget, t: 0, duration: 0.9 }
  }

  function selectLabPreset(key) {
    const preset = labPresets[key]
    if (!preset) return
    setProbeByKey(key)
    for (const b of document.querySelectorAll('#labPresets button')) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-preset') === key))
    }
    const fromPos = view.position.clone()
    const fromTarget = orbit.target.clone()
    anim = {
      fromPos,
      fromTarget,
      toPos: new T.Vector3(...preset.camera.pos),
      toTarget: new T.Vector3(...preset.camera.target),
      t: 0,
      duration: 0.75,
    }
    refreshLabStats()
  }

  function playTypeDemo(demo, frame = true) {
    ctx.enterTypeStage(demo.degrees, demo.scenario)
    const feet = new T.Vector3(0, 0, -6)
    const slide = ctx.slideFX.trigger(demo.degrees, feet, 0, {
      kind: demo.kind,
      scenario: demo.scenario,
      seed: demo.seed,
      terrain: false,
    })
    typePlaying = !!slide
    if (slide) {
      ctx.slideFX.advance(0)
      ctx.snow.refreshDepth()
      ctx.snow.cull()
      if (frame) {
        const span = Math.max(14, slide.dist + slide.length * 0.78, slide.width)
        const distance = span * 1.12
        const center = (slide.dist - slide.length) * 0.35
        const z = -6 + center
        const target = new T.Vector3(0, ctx.snow.baseHeight(0, z) - span * 0.12, z)
        const pos = new T.Vector3(1, 0.58, 0.4).normalize().multiplyScalar(distance).add(target)
        orbit.minDistance = 6
        orbit.maxDistance = Math.max(90, distance * 2.4)
        view.position.copy(pos)
        orbit.target.copy(target)
        orbit.update()
        anim = null
      }
    }
    return slide
  }

  function onPointerDown(e) {
    const ch = getChapter()
    if (!getActive() || (ch !== CH_TERRAIN && ch !== CH_LAB) || e.button !== 0) return
    downPos = { x: e.clientX, y: e.clientY }
  }

  function onPointerUp(e) {
    const ch = getChapter()
    if (!getActive() || (ch !== CH_TERRAIN && ch !== CH_LAB) || !downPos || e.button !== 0) return
    const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y)
    downPos = null
    if (moved > 5) return
    const rect = ctx.domElement.getBoundingClientRect()
    pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    )
    raycaster.setFromCamera(pointer, view)
    const hit = raycaster.intersectObject(ctx.mountainMesh, false)[0]
    if (!hit) return
    const p = hit.point
    setProbePoint(p.x, p.z)
    if (ch === CH_TERRAIN) {
      $('tutFeedback').textContent = tr('tutFeedback.probeMoved', {
        angle: Math.round(tour.slope(p.x, p.z).angle),
        x: Math.round(p.x),
        z: Math.round(p.z + 64),
      })
      $('tutFeedback').hidden = false
    } else {
      for (const b of document.querySelectorAll('#labPresets button')) {
        b.setAttribute('aria-pressed', 'false')
      }
      $('labResult').hidden = true
    }
  }

  function render(seconds, resized) {
    const ch = getChapter()
    if (!getActive() || (ch !== CH_TYPES && ch !== CH_TERRAIN && ch !== CH_LAB)) return
    elapsed += seconds
    if (resized) {
      view.aspect = ctx.camera.aspect
      view.fov = ctx.camera.fov
      view.updateProjectionMatrix()
    }
    if (anim) {
      anim.t = Math.min(1, anim.t + seconds / anim.duration)
      const k = smoothstep(anim.t, 0, 1)
      view.position.lerpVectors(anim.fromPos, anim.toPos, k)
      orbit.target.lerpVectors(anim.fromTarget, anim.toTarget, k)
      if (anim.t >= 1) anim = null
    }
    orbit.update()
    clearGround(view, orbit.target, ctx.cameraGround, true)

    if (ch === CH_TYPES) {
      if (typePlaying) {
        const stepDt = seconds * typeSpeed
        const ev = ctx.slideFX.advance(stepDt, true)
        ctx.snow.moveRocks(stepDt, ctx.slideFX.flow)
        ctx.snow.refreshDepth()
        if (!ev) typePlaying = false
      }
      ctx.snow.cull()
    } else if (ch === CH_LAB) {
      labFx.advance(seconds, probe)
      const ev = ctx.slideFX.advance(seconds, true)
      if (ev && activeSlideFocus) ctx.snow.refreshDepth(activeSlideFocus.x, activeSlideFocus.z)
      updatePlunger()
    }

    if (ch !== CH_TYPES) pins.render(view, elapsed)
    // Dioramas bypass gameplay's texture refresh. Upload resets and slide erasures before drawing.
    ctx.snow.tracks.refresh(ctx.snow.offset)
    ctx.graphics.present(ctx.scene, view)
  }

  return {
    get tour() {
      return tour
    },
    get probe() {
      return probe
    },
    get hasOrbit() {
      return !!orbit
    },
    get typeSpeed() {
      return typeSpeed
    },
    setLabForce(val) {
      labForce = val
      refreshLabStats()
    },
    toggleTypeSpeed() {
      typeSpeed = typeSpeed < 1 ? 1 : 0.5
      return typeSpeed
    },
    resetSession() {
      typeSpeed = 1
      typePlaying = false
    },
    resetLabSnow() {
      labFx.clear()
      ctx.slideFX.stop()
      activeSlideFocus = null
      ctx.snow.rewind()
      $('labResult').hidden = true
    },
    stopActiveSlide() {
      labFx.clear()
      ctx.slideFX.stop()
      activeSlideFocus = null
    },
    dispose() {
      anim = null
      clearDioramaScene()
      props?.dispose()
      props = null
      plunger?.dispose()
      plunger = null
      tour = null
    },
    ensureTour,
    ensureOrbit,
    ensureDiorama,
    clearDioramaScene,
    clearPins,
    attachMassifProps,
    detachMassifProps,
    syncMassifProps,
    rebuildRings,
    updatePlunger,
    refreshLabStats,
    setProbeByKey,
    frameTerrainStep,
    selectLabPreset,
    playTypeDemo,
    pressSnow,
    attachPointer() {
      ctx.domElement.addEventListener('pointerdown', onPointerDown)
      ctx.domElement.addEventListener('pointerup', onPointerUp)
    },
    detachPointer() {
      ctx.domElement.removeEventListener('pointerdown', onPointerDown)
      ctx.domElement.removeEventListener('pointerup', onPointerUp)
    },
    render,
  }
}
