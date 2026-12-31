// @ts-check
// Entry point: boots the Three.js scene, skier session and core assets with
// loading-screen progress, then hands off to the composition root
// (src/ui/composition/index.js), which wires every runtime controller and starts the
// frame loop.
import * as T from 'three'
import { t as tr } from './i18n/i18n.js'
import { avalanche } from './render/avalanche.js'
import { peakLabels } from './ui/peak-labels.js'
import { inclinometer } from './render/inclinometer.js'
import { powder } from './render/powder.js'
import { tourer } from './render/skier.js'
import { spindrift } from './render/spindrift.js'
import { landscape } from './render/terrain.js'
import { createSkierSession } from './sim/session.js'
import { CAMERA_FAR, CAMERA_FOV, CAMERA_NEAR } from './sim/graphics.js'
import { createCameraRig } from './ui/camera-rig.js'
import { composeRuntime } from './ui/composition/index.js'
import { createDebugSettings } from './ui/debug-settings.js'
import { createGraphicsRuntime } from './ui/graphics-runtime.js'
import { createLoader, nextFrame } from './ui/loading.js'
import { compact } from './ui/mobile.js'
import { createMultiplayer } from './ui/multiplayer.js'
import { createPerfHarness } from './ui/perf-harness.js'
import { createRosterUI } from './ui/roster-ui.js'
import { $ } from './ui/dom.js'

window.__stopLoadBoot?.()
const loader = createLoader()
const { setLoad } = loader
setLoad(12, tr('load.status.initializing'))

const scene = new T.Scene()
const camera = new T.PerspectiveCamera(CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR)
const graphics = createGraphicsRuntime({ camera, compact })
const { renderer } = graphics
const s = createSkierSession(compact.matches)

const cameraRig = createCameraRig({
  camera,
  domElement: renderer.domElement,
  session: s,
})

const labelPeaks = peakLabels($('summits'), $('showPeaks'))
setLoad(16, tr('load.status.snow'))
await nextFrame()
const model = tourer(scene, undefined, graphics.debugState)
const snow = landscape(scene, { lodQuality: graphics.lodPrefs.quality })
const gauge = inclinometer()
scene.add(gauge.group)

const perf = createPerfHarness({
  renderer,
  scene,
  snow,
  graphics,
  loader,
  session: s,
})
graphics.configure(graphics.activeQuality, scene, snow, perf)
setLoad(22, tr('load.status.skier'))

let baseAssetsDone = 0
const onBaseAsset = () => {
  baseAssetsDone++
  setLoad(
    22 + baseAssetsDone * 5,
    baseAssetsDone === 1 ? tr('load.status.textures') : tr('load.status.rigging'),
  )
}
const [stride] = await Promise.all([
  model.then((r) => {
    onBaseAsset()
    return r
  }),
  snow.ready.then(() => {
    onBaseAsset()
  }),
])
const companionRig = await tourer(new T.Group(), undefined, graphics.debugState)
const rosterUI = createRosterUI(() => s.tour)
const multiplayer = createMultiplayer({
  scene,
  companionRig,
  onRoster: rosterUI.render,
})

setLoad(34, tr('load.status.terrain'))
const slideFX = avalanche(scene, snow)
const feet = new T.Vector3()
const effects = powder(scene, graphics.debugState)
const weather = spindrift(scene, snow)
effects.reset(false)

// Debug settings panel (Menu → Settings → Debug) for live visual testing.
createDebugSettings({
  debugState: graphics.debugState,
  getStride: () => stride,
  getEffects: () => effects,
})

// Wire every runtime controller and start the app (composition root).
await composeRuntime({
  loader,
  scene,
  camera,
  graphics,
  session: s,
  cameraRig,
  labelPeaks,
  snow,
  gauge,
  perf,
  stride,
  companionRig,
  multiplayer,
  slideFX,
  feet,
  effects,
  weather,
})
