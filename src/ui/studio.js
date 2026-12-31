// @ts-check
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  fir,
  firBarkMaterial,
  firMaterial,
  firSnowMaterial,
  firTrunk,
  loadMap,
  maps,
} from '../render/real.js'
import { loadHutModel, placeHutModelPreview } from '../render/hut-model.js'
import { buildResort, lakeSurface } from '../render/resort.js'
import { crag } from '../render/rocks.js'
import { tourer } from '../render/skier.js'
import { buildBackpackPreview, wardrobe } from '../render/skier-rig.js'
import { clearGround, snowSurface } from '../render/terrain.js'
import { descend, newRun } from '../sim/descent.js'
import { beginKick, sampleKick } from '../sim/kickturn.js'
import { looks, outfits } from '../sim/outfits.js'
import { motion, STRIDE_SPEED } from '../sim/slope.js'
import { avalancheLab } from './labs/avalanche.js'
import { $, dialog$, input$, select$ } from './dom.js'
import { impactLab, rockScenario } from './labs/impact.js'
import { kickLab } from './labs/kick.js'
import { snowLab } from './labs/snow.js'
import { speedLab } from './labs/speed-view.js'

export { rockScenario }

/** @typedef {import('../sim/session.js').LastRelease} LastRelease */
/** @typedef {import('./controls.js').DriveController} DriveController */
/** @typedef {import('./facade-types.js').PresentationFacade} PresentationFacade */
/** @typedef {import('./facade-types.js').ControlsFacade} ControlsFacade */
/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */

const labels = {
  huts: ['Small hut', 'Alpine hut', 'Lodge'],
  gnifetti: ['Capanna Gnifetti · 3,647 m'],
  lakes: ['Walleralm reservoir', 'Mountain pond'],
  trees: ['Fir 01', 'Fir 02', 'Fir 03'],
  character: ['Standing', 'Ascent', 'Downhill', 'Kick turn'],
  backpack: ['Ski tour 30 L'],
  rocks: Array.from({ length: 6 }, (_, i) => 'Rock 0' + (i + 1)),
}

function backdrop() {
  const c = document.createElement('canvas')
  c.width = 8
  c.height = 512
  const ctx = c.getContext('2d'),
    g = ctx.createLinearGradient(0, 0, 0, 512)
  g.addColorStop(0, '#829fb8')
  g.addColorStop(0.6, '#e3edf3')
  g.addColorStop(1, '#b4c9d8')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 8, 512)
  const texture = new T.CanvasTexture(c)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

// Each stage has its own camera and light rig. Only the selected stage
// renders. All models share the production mesh and material builders.
/**
 * @param {string} name
 * @param {any} background canvas texture
 */
function stage(name, background) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(33, 1, 0.015, 180)
  scene.background = background
  const light = new T.DirectionalLight(0xffe1b8, 2.88)
  light.castShadow = true
  light.shadow.mapSize.set(2048, 2048)
  const size =
    name === 'lakes'
      ? 145
      : name === 'gnifetti'
        ? 30
        : name === 'huts'
          ? 9
          : name === 'trees'
            ? 15
            : name === 'rocks'
              ? 3
              : name === 'backpack'
                ? 0.72
                : 2
  const width =
    name === 'lakes'
      ? 185
      : name === 'gnifetti'
        ? 56
        : name === 'huts'
          ? 18
          : name === 'trees'
            ? 6
            : name === 'character'
              ? 2.15
              : name === 'backpack'
                ? 0.62
                : 3.1
  Object.assign(light.shadow.camera, {
    left: -size,
    right: size,
    bottom: -size,
    top: size,
    near: 0.1,
    far: size * 6,
  })
  light.shadow.bias = -0.0002
  light.shadow.normalBias = size * 0.0015
  light.target.position.set(0, size * 0.35, 0)
  const ground = new T.Mesh(
    new T.PlaneGeometry(size * 8, size * 8),
    new T.ShadowMaterial({ color: 0x385574, opacity: 0.31 }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  if (name === 'lakes') {
    ground.visible = false
    camera.near = 0.1
  }
  if (name === 'huts' || name === 'gnifetti') {
    ground.geometry = new T.CircleGeometry(name === 'gnifetti' ? 60 : 17, 96)
    ground.material = new T.MeshStandardMaterial({ color: 0xe2edff, roughness: 0.79 })
  }
  if (name === 'backpack') {
    ground.geometry = new T.CircleGeometry(0.62, 96)
    ground.material = new T.MeshStandardMaterial({ color: 0xdce8ef, roughness: 0.82 })
    const rim = new T.DirectionalLight(0xb7d7ff, 1.35)
    rim.position.set(-1.5, 1.1, -2)
    rim.target.position.set(0, 0.3, 0)
    scene.add(rim, rim.target)
  }
  scene.add(ground, light, light.target, new T.HemisphereLight(0xc8dcff, 0xc0d2f3, 1.92))
  return { scene, camera, light, size, width, index: 0 }
}

function treeModels(lodQuality) {
  const trunk = firTrunk(),
    needles = firMaterial(true, false, null, lodQuality)
  return trunk.stems.map((geometry, i) => {
    const crown = new T.Mesh(fir(i, 0), [needles, firSnowMaterial(), firBarkMaterial()])
    crown.add(new T.Mesh(geometry, trunk.material))
    crown.scale.setScalar(15)
    return crown
  })
}

/** @param {any} material rock material */
function stoneModels(material) {
  return labels.rocks.map((_, i) => {
    // The material uses the instance matrix for world-space texture scale.
    const geometry = crag(i),
      mesh = new T.InstancedMesh(geometry, material, 1)
    geometry.computeBoundingBox()
    const m = new T.Matrix4().makeScale(1.43, 1.33, 1.21)
    m.setPosition(0, -geometry.boundingBox.min.y * 1.33, 0)
    mesh.setMatrixAt(0, m)
    return mesh
  })
}

/** @param {any} [hutMaps] hut texture maps (render-owned) */
export function hutModels(hutMaps) {
  return [
    [6, 4],
    [10, 7.5],
    [16, 10],
  ].map(([w, d]) => {
    const model = buildResort(
      { sample: () => 0, resort: { buildings: [[0, 0, w, d, 0]], lifts: [], pistes: [] } },
      hutMaps,
    )
    model.userData.frame = {
      size: (w * d > 150 ? 5.8 : 3.1) + d * 0.25 + 1.6,
      width: Math.hypot(w + 1.8, d + 1.8),
    }
    return model
  })
}

/**
 * @param {any} tour real tour with resort lakes (render-owned)
 * @param {any} [rockTexture]
 * @param {any} [snowMaps]
 * @param {any} [sunDir]
 */
export function lakeModels(tour, rockTexture, snowMaps, sunDir) {
  // Center the actual mapped shoreline and retain a low relief snow bank.
  const shapes = tour.resort.lakes.map(({ path, name }) => {
    const bounds = new T.Box2().setFromPoints(path.map(([x, z]) => new T.Vector2(x, z)))
    const size = bounds.getSize(new T.Vector2())
    return { name, size, center: bounds.getCenter(new T.Vector2()), span: Math.max(size.x, size.y) }
  })
  const reservoir = shapes.find((l) => l.name.includes('Walleralm'))
  const pond = shapes.filter((l) => !l.name).sort((a, b) => b.span - a.span)[0]
  return [reservoir, pond].map(({ center, size, span }) => {
    const material = new T.MeshStandardMaterial({
      color: snowSurface.color,
      roughness: snowSurface.roughness,
    })
    material.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, snowMaps)
      s.uniforms.sunDir = { value: sunDir }
      s.uniforms.lakeSky = { value: tour.lakeSky }
      s.uniforms.resortMap = { value: tour.surfaceMap }
      s.uniforms.rockMap = { value: rockTexture }
      s.uniforms.origin = { value: center }
      s.uniforms.shore = { value: size.clone().multiplyScalar(0.5).addScalar(6) }
      s.uniforms.bounds = { value: new T.Vector3(tour.ox, tour.oz, tour.size) }
      s.vertexShader =
        'varying vec2 lakeXZ;\n' +
        s.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        lakeXZ=position.xz;`,
        )
      s.fragmentShader =
        lakeSurface.shader +
        'uniform float snowLevel; uniform bool snowHDR; varying vec2 lakeXZ; uniform sampler2D snow,crust,resortMap,rockMap; uniform vec3 sunDir; uniform vec2 origin,shore; uniform vec3 bounds;\n' +
        s.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
          vec2 p=lakeXZ+origin;
          vec4 zones=texture2D(resortMap,(p+bounds.xy)/bounds.z);
          float icePixel=length(fwidth(p));
          float range=length(vViewPosition);
          ${snowSurface.sample}
          vec3 bankNormal=normalize(inverseTransformDirection(normal,viewMatrix)+vec3(ripple.x,0.,ripple.y));
          float illumination=dot(bankNormal,sunDir);
          ${snowSurface.light}
          ${snowSurface.sparkle}
          // Exclude the smaller pond just south of the reservoir.
          if(any(greaterThan(abs(lakeXZ),shore)))zones.g=0.;
          float grain=texture2D(rockMap,p*.064).r;
          float lake=${lakeSurface.mask};
          ${lakeSurface.light}
          #include <opaque_fragment>`,
        )
    }
    // Limit surrounding relief so the isolated preview stays visible at low angles.
    const geometry = new T.RingGeometry(0, span * 0.81, 192, 96).rotateX(-Math.PI / 2)
    const points = geometry.attributes.position
    const base = tour.sample(center.x, center.y)
    for (let i = 0; i < points.count; i++) {
      const x = points.getX(i),
        z = points.getZ(i)
      const h = tour.sample(center.x + x, center.y + z) - base
      points.setY(i, Math.max(-0.15, Math.min(span * 0.025, h)))
    }
    geometry.computeVertexNormals()
    const model = new T.Mesh(geometry, material)
    model.userData.frame = { size: span * 0.93, width: span * 1.3 }
    return model
  })
}

/**
 * @param {any} view character stage view
 * @param {number} dt
 */
function animateCharacter(view, dt) {
  if (!view.stride) return
  view.time += dt
  const t = view.time
  const pose = motion(0, 0)
  if (view.index === 0) pose.pace = 0
  if (view.index === 2) {
    pose.run = descend(view.run, 0, 'auto', dt)
    pose.run.lag = 0
  }
  if (view.index === 3) {
    const side = Math.floor(t / 4.2) % 2 ? -1 : 1
    const kick = beginKick(side, 0)
    kick.elapsed = t % 4.2
    pose.turn = sampleKick(kick)
    pose.heading = pose.turn.time < 0.5 ? side : -side
    pose.pace = 0
  }
  view.stride(t * STRIDE_SPEED, pose)
}

/**
 * @param {PresentationFacade} graphics
 * @param {ControlsFacade} gameControls gameplay OrbitControls
 * @param {DriveController} drive
 * @param {SnowFacade} maps material/texture maps from the snow facade
 * @param {() => LastRelease | null} lastRelease getter for the last released slide snapshot
 * @param {() => void} [syncRoom] room-sync callback owned by the world controller
 */
export function development(
  graphics,
  gameControls,
  drive,
  { rockMaterial, rockTexture, snowMaps, hutMaps },
  lastRelease,
  // Room-sync callback owned by the world controller (composition.js wires
  // world.syncMultiplayerWorld through lazy-features.js). Inspection entry and
  // exit are the Studio transitions that change room eligibility — the dev
  // menu alone does not — so they are the only points that call it.
  syncRoom = () => {},
) {
  const menu = dialog$('devMenu'),
    panel = $('studio'),
    specimen = select$('specimen')
  const variant = select$('skierVariant'),
    outfit = select$('outfit')
  for (const sex of ['female', 'male']) {
    for (const look of looks.filter((l) => l.style === 0 && l.sex === sex)) {
      const label = sex === 'female' ? 'Female' : 'Male'
      variant.add(new Option(label + ' · ' + (look.face + 1), String(look.id)))
    }
  }
  outfits.forEach(({ name }, i) => outfit.add(new Option(String(name), String(i))))
  /** @param {string} [sex] override the model's sex */
  function selectedLook(sex) {
    const model = looks[Number(variant.value)]
    return looks.find(
      (l) =>
        l.sex === (sex ?? model.sex) && l.face === model.face && l.style === outfit.selectedIndex,
    )
  }
  function dressPreview() {
    views.get('character')?.stride?.setLook(selectedLook())
    const packLook = selectedLook('male')
    views.get('backpack')?.models?.[0]?.traverse((o) => {
      if (o.isMesh) o.material = wardrobe(packLook)[o.userData.kind]
    })
  }
  variant.onchange = outfit.onchange = dressPreview
  const spin = $('spin'),
    pause = $('posePause'),
    message = $('studioMessage')
  const views = new Map()
  let current,
    orbit,
    background,
    paused = false
  const active = () => menu.open || !!current
  function reset() {
    if (current.enter) return current.reset()
    const { size, width, camera, name } = current
    const aspect = innerWidth / innerHeight
    // Frame the subject between the toolbars, including wrapped controls
    // and safe areas. Leave room for ski tips as the camera orbits.
    const top = $('studioTop').getBoundingClientRect().bottom
    const bottom = $('studioBottom').getBoundingClientRect().top
    const fraction = Math.max(0.35, (bottom - top) / innerHeight)
    const extent = size * (name === 'character' ? 1.26 : name === 'backpack' ? 1.3 : 1.12)
    const distance =
      Math.max(extent / fraction, (width * 1.12) / aspect) /
        (2 * Math.tan((camera.fov * Math.PI) / 360)) +
      (name === 'huts' ? width * 0.62 : 0)
    camera.setViewOffset(
      innerWidth,
      innerHeight,
      0,
      (innerHeight - top - bottom) / 2,
      innerWidth,
      innerHeight,
    )
    orbit.target.set(
      0,
      current.targetY ??
        (name === 'lakes'
          ? 0
          : name === 'gnifetti'
            ? 8
            : size * (name === 'trees' ? 0.475 : 0.445)),
      0,
    )
    const elevation =
      { lakes: 1.25, gnifetti: 0.3, huts: 0.32, rocks: 0.36, backpack: 0.18 }[name] ?? 0.12
    camera.position.set(0.49, elevation, 1).normalize().multiplyScalar(distance).add(orbit.target)
    orbit.minDistance = name === 'lakes' ? 1 : size * 0.085
    camera.far = Math.max(180, distance * 4 + width)
    camera.updateProjectionMatrix()
    orbit.maxDistance = distance * 3
    orbit.update()
  }
  /** @param {number} index specimen index within the current stage */
  function select(index) {
    current.index = index
    if (current.models) current.models.forEach((obj, i) => (obj.visible = i === index))
    const frame = current.models?.[index]?.userData.frame
    if (frame) {
      Object.assign(current, frame)
      reset()
    }
    if (current.name === 'character') {
      current.time = 0
      current.run = newRun()
      current.run.speed = 7
    }
    pause.hidden = current.name !== 'character' || index === 0
    pause.textContent = 'Pause'
    paused = false
  }
  function showMessage() {
    const loading =
      current.name === 'lakes' || current.name === 'gnifetti'
        ? !current.models
        : (current.name === 'character' ||
            current.name === 'impact' ||
            current.name === 'kickturn' ||
            current.name === 'speed') &&
          !current.stride
    message.hidden = !loading
    const subject =
      current.name === 'lakes' ? 'lake' : current.name === 'gnifetti' ? 'hut model' : 'character'
    if (loading)
      message.textContent = current.error
        ? 'Could not load ' + subject + '. Reopen this scene to retry.'
        : 'Loading ' + subject + '…'
  }
  const speedKeys = new Set()
  const speedCodeMap = {
    KeyW: 'forward',
    ArrowUp: 'forward',
    KeyS: 'brake',
    ArrowDown: 'brake',
    KeyA: 'left',
    ArrowLeft: 'left',
    KeyD: 'right',
    ArrowRight: 'right',
    Space: 'sprint',
  }
  const readSpeedKeys = () => ({
    forward: speedKeys.has('forward'),
    brake: speedKeys.has('brake'),
    steer: Number(speedKeys.has('left')) - Number(speedKeys.has('right')),
    sprint: speedKeys.has('sprint'),
  })
  /** @param {string | undefined} name scene id from the button's data-open/data-scene */
  function open(name) {
    if (current?.name === name) return
    const wasInspecting = document.body.classList.contains('inspecting')
    speedKeys.clear()
    drive.clear()
    if (menu.open) menu.close()
    if (document.body.classList.contains('settingsOpen')) $('closeSettings').click()
    document.body.classList.add('inspecting')
    panel.hidden = false
    gameControls.enabled = false
    orbit?.dispose()
    let view = views.get(name)
    if (!view || view.error) {
      if (name === 'avalanches') view = avalancheLab(lastRelease)
      else if (name === 'impact') view = impactLab(rockMaterial, (background ??= backdrop()))
      else if (name === 'kickturn') view = kickLab((background ??= backdrop()))
      else if (name === 'speed')
        view = speedLab((background ??= backdrop()), readSpeedKeys, graphics.debugState)
      else if (name === 'snow') view = snowLab((background ??= backdrop()), snowMaps)
      else view = stage(name, (background ??= backdrop()))
      view.name = name
      views.set(name, view)
      if (name === 'character' || name === 'impact' || name === 'kickturn' || name === 'speed') {
        tourer(view.scene, undefined, graphics.debugState)
          .then((stride) => {
            view.stride = stride
            if (name === 'character') dressPreview()
          })
          .catch((error) => {
            view.error = true
            console.error(error)
          })
          .finally(() => {
            if (current === view) showMessage()
          })
      } else if (name === 'lakes') {
        loadMap(maps.find((m) => m.id === 'sudelfeld'))
          .then((tour) => {
            view.sunDir = new T.Vector3()
            view.models = lakeModels(tour, rockTexture, snowMaps, view.sunDir)
            view.scene.add(...view.models)
            if (current === view) select(view.index)
          })
          .catch((error) => {
            view.error = true
            console.error(error)
          })
          .finally(() => {
            if (current === view) showMessage()
          })
      } else if (name === 'gnifetti') {
        // Prebuilt GLB reconstruction, previewed on a flat snow plane.
        loadHutModel('assets/huts/gnifetti.glb')
          .then((model) => {
            view.models = [placeHutModelPreview(model, hutMaps)]
            view.scene.add(...view.models)
            if (current === view) select(view.index)
          })
          .catch((error) => {
            view.error = true
            console.error(error)
          })
          .finally(() => {
            if (current === view) showMessage()
          })
      } else if (!view.enter) {
        view.models =
          name === 'trees'
            ? treeModels(graphics.lodPrefs?.quality)
            : name === 'backpack'
              ? [buildBackpackPreview(selectedLook('male'))]
              : name === 'huts'
                ? hutModels(hutMaps)
                : stoneModels(rockMaterial)
        for (const model of view.models) {
          model.traverse((o) => {
            o.castShadow = o.receiveShadow = true
          })
          view.scene.add(model)
        }
      }
    }
    current = view
    orbit = new OrbitControls(view.camera, graphics.domElement)
    orbit.maxPolarAngle = Math.PI * 0.98
    orbit.autoRotateSpeed = 1.1
    orbit.autoRotate = spin.getAttribute('aria-pressed') === 'true'
    for (const button of /** @type {NodeListOf<HTMLElement>} */ (
      panel.querySelectorAll('[data-scene]')
    ))
      button.setAttribute('aria-pressed', String(button.dataset.scene === name))
    $('slideLab').hidden = name !== 'avalanches'
    $('impactLab').hidden = name !== 'impact'
    $('kickLab').hidden = name !== 'kickturn'
    $('speedLab').hidden = name !== 'speed'
    $('snowLab').hidden = name !== 'snow'
    $('studioCredit').hidden = name !== 'lakes'
    $('studioTools').hidden = !!view.enter
    variant.hidden = name !== 'character'
    outfit.hidden = name !== 'character' && name !== 'backpack'
    specimen.hidden = name === 'backpack'
    if (view.enter) view.enter(orbit)
    else {
      specimen.replaceChildren(...labels[name].map((label, i) => new Option(label, String(i))))
      specimen.selectedIndex = view.index
      select(view.index)
      if (!view.models?.[view.index]?.userData.frame) reset()
    }
    showMessage()
    const pressedButton = /** @type {HTMLElement} */ (
      panel.querySelector('[aria-pressed=true][data-scene]')
    )
    pressedButton.focus()
    // Suspend room participation on the menu-only -> inspecting transition
    // only; switching previews while already inspecting changes no eligibility.
    if (!wasInspecting) syncRoom()
  }
  function close() {
    speedKeys.clear()
    orbit.dispose()
    orbit = current = null
    panel.hidden = true
    const wasInspecting = document.body.classList.contains('inspecting')
    document.body.classList.remove('inspecting')
    gameControls.enabled = true
    drive.clear()
    const trigger = $('menuButton').offsetWidth ? $('menuButton') : $('settingsButton')
    trigger.focus()
    // Restore room participation once the inspection is fully left.
    if (wasInspecting) syncRoom()
  }
  // Menu bindings (menuButton/menuDismiss/menuDevelopment/devDismiss and the
  // dev-menu [data-open] scene buttons) are owned solely by lazy-features.js,
  // which wires them through the game-mode coordinator before this module
  // loads. Do not reinstall them here — a direct handler would bypass the
  // coordinator and a guard added only to the initial handlers would disappear.
  $('leaveStudio').onclick = close
  $('frameModel').onclick = reset
  specimen.onchange = () => select(specimen.selectedIndex)
  spin.onclick = () => {
    orbit.autoRotate = !orbit.autoRotate
    spin.setAttribute('aria-pressed', String(orbit.autoRotate))
  }
  pause.onclick = () => {
    paused = !paused
    pause.textContent = paused ? 'Play' : 'Pause'
  }
  // In-Studio preview switching stays internal to Studio; only the dev-menu
  // entry buttons route through the coordinator (see lazy-features.js).
  for (const button of /** @type {NodeListOf<HTMLElement>} */ (
    panel.querySelectorAll('[data-scene]')
  ))
    button.onclick = () => open(button.dataset.scene)
  // Stop gameplay shortcuts before they reach the movement controller.
  window.addEventListener(
    'keydown',
    (e) => {
      if (!active()) return
      e.stopImmediatePropagation()
      if (e.key === 'Escape' && current) {
        e.preventDefault()
        close()
        return
      }
      if (current?.name === 'speed' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Documented downcast, as in controls.js: the focus exclusions only
        // read Element properties, and optional chaining preserves the exact
        // runtime behavior for non-Element targets.
        const target = /** @type {EventTarget & {tagName?: string, type?: string}} */ (e.target)
        const tag = target?.tagName
        if (tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'INPUT' && target.type !== 'range'))
          return
        if (target?.type === 'range' && e.code.startsWith('Arrow')) return
        const action = speedCodeMap[e.code]
        if (action) {
          e.preventDefault()
          speedKeys.add(action)
        }
      }
    },
    true,
  )
  window.addEventListener(
    'keyup',
    (e) => {
      const action = speedCodeMap[e.code]
      if (action) speedKeys.delete(action)
    },
    true,
  )
  window.addEventListener('blur', () => speedKeys.clear())
  return {
    open,
    get active() {
      return active()
    },
    /** @param {number} seconds */
    render(seconds) {
      if (!current) return
      const { scene, camera, size, light } = current
      if (camera.view.fullWidth !== innerWidth || camera.view.fullHeight !== innerHeight) reset()
      if (current.render) current.render(seconds)
      else {
        const a = (Number(input$('lightAngle').value) * Math.PI) / 180
        // Vary elevation too on the horizontal water sample.
        const altitude = current.name === 'lakes' ? 1.6 + 1.15 * Math.sin(a) : 1.62
        light.position.set(Math.sin(a) * 2 * size, altitude * size, Math.cos(a) * 2 * size)
        current.sunDir?.subVectors(light.position, light.target.position).normalize()
      }
      if (current.name === 'character') animateCharacter(current, paused ? 0 : seconds)
      orbit.update(seconds)
      clearGround(camera, orbit.target, current.ground)
      graphics.present(scene, camera)
    },
  }
}
