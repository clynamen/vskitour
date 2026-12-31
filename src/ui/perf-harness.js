// @ts-check
// Performance harness: scenario runner, feature ablations, and scene triangle inspection.
import { mountainTour } from '../sim/mountain.js'
import { createPerf } from './perf.js'
import { motion } from '../sim/slope.js'
import { $ } from './dom.js'

/**
 * @typedef {object} PerfControllers
 * @property {ReturnType<typeof import('./risk-ui.js').createRiskUI>} riskUI
 * @property {ReturnType<typeof import('./world-controller.js').createWorldController>} world
 * @property {ReturnType<typeof import('./hud-panel.js').createHudPanel>} hud
 * @property {ReturnType<typeof import('./avalanche-controller.js').createAvalancheController>} avalanches
 * @property {ReturnType<typeof import('./camera-rig.js').createCameraRig>} cameraRig
 */

export function createPerfHarness(app) {
  const { renderer, scene, snow, graphics, loader, session } = app
  let driveOverride = null
  let hideWeather = false
  /** @type {PerfControllers | null} */
  let controllers = null

  /** @returns {PerfControllers} */
  function requireControllers() {
    if (!controllers) throw new Error('Perf harness controllers are not bound')
    return controllers
  }

  /** @param {PerfControllers} next */
  function bindControllers(next) {
    if (controllers) throw new Error('Perf harness controllers are already bound')
    controllers = next
  }

  const perf = createPerf(renderer, {
    getQuality: () => graphics.activeQuality,
    getWorld: () => session.worldTag,
    supportsQuality: (name) => graphics.supportsQuality(name),
    async setQuality(name) {
      graphics.setQuality(name)
    },
    async setScenario(name) {
      const { riskUI, world, hud, avalanches, cameraRig } = requireControllers()
      driveOverride = null
      if (loader.waitingToStart) loader.dismissLoad()
      if (!session.running) $('play').click()
      if (name.startsWith('sudelfeld')) {
        if (!session.tour?.real || session.tour.id !== 'sudelfeld') {
          const realMap = /** @type {HTMLSelectElement} */ ($('realMap'))
          realMap.value = 'sudelfeld'
          await world.selectReal(false)
        } else {
          world.startWorld(session.tour)
        }
        const activeTour = session.tour
        riskUI.applyState({ mapMode: name === 'sudelfeld-risk' ? 2 : 0 })
        if (name === 'sudelfeld-climb') {
          driveOverride = { forward: true, steer: 0, brake: false }
        } else if (name === 'sudelfeld-downhill') {
          // Place skier on a skiable slope along the Sudelfeld track.
          const idx = Math.min(
            activeTour.route.length - 1,
            Math.floor(activeTour.route.length * 0.65),
          )
          const [rx, rz] = activeTour.route[idx]
          snow.offset.set(-rx, -rz)
          snow.follow()
          world.readSurface()
          hud.switchMode(true, false)
          hud.setManualFlag(false)
          cameraRig.reset()
        } else if (name === 'sudelfeld-avalanche') {
          // Move to a steeper spot on the course and trigger a wide slab.
          let best = activeTour.route[0]
          let bestAngle = 0
          for (const pt of activeTour.route) {
            const a = activeTour.slope(pt[0], pt[1]).angle
            if (a > bestAngle) {
              bestAngle = a
              best = pt
            }
          }
          snow.offset.set(-best[0], -best[1])
          snow.follow()
          world.readSurface()
          cameraRig.reset()
          avalanches.triggerSlide('wide', true)
        }
      } else if (name === 'tour-climb') {
        world.startWorld(mountainTour(4242))
        hud.controlMode(false)
        riskUI.applyState({ mapMode: 0 })
      } else if (name === 'practice-slope') {
        world.startWorld(null)
        session.setPracticeSlope(35)
        const pitch = /** @type {HTMLInputElement} */ ($('pitch'))
        pitch.value = '35'
        snow.pitch(motion(35, 0).grade)
        hud.controlMode(false)
        riskUI.applyState({ mapMode: 0 })
        cameraRig.reset()
      }
    },
    ablateFlags: {
      shadows: () => {
        const prev = renderer.shadowMap.enabled
        renderer.shadowMap.enabled = false
        return () => {
          renderer.shadowMap.enabled = prev
        }
      },
      lens: () => {
        const lens = graphics.lens
        if (!lens) return () => {}
        const prev = lens.enabled
        lens.enabled = false
        return () => {
          lens.enabled = prev
        }
      },
      weather: () => {
        hideWeather = true
        return () => {
          hideWeather = false
        }
      },
      instanced: () => {
        const saved = []
        scene.traverse((o) => {
          if (o.isInstancedMesh && o.visible) {
            saved.push(o)
            o.visible = false
          }
        })
        return () => {
          for (const o of saved) o.visible = true
        }
      },
      farShadow: () => {
        const prev = snow.lights.far.visible
        snow.lights.far.visible = false
        return () => {
          snow.lights.far.visible = prev
        }
      },
    },
    inspectScene() {
      const items = []
      const buckets = new Map()
      let totalTris = 0
      let shadowTris = 0
      let visibleMeshes = 0
      let instancedMeshes = 0
      let shadowCasters = 0
      scene.traverse((o) => {
        if (!o.visible) return
        let p = o.parent
        while (p) {
          if (!p.visible) return
          p = p.parent
        }
        if (!o.isMesh && !o.isPoints && !o.isLine) return
        visibleMeshes++
        const g = o.geometry
        const count = o.isInstancedMesh ? o.count : 1
        if (o.isInstancedMesh) instancedMeshes++
        let tris = 0
        if (o.isMesh && g) {
          const raw = g.index ? g.index.count / 3 : (g.attributes.position?.count || 0) / 3
          tris = Math.round(raw * count)
        }
        totalTris += tris
        if (o.castShadow) {
          shadowCasters++
          shadowTris += tris
        }
        const mat = Array.isArray(o.material)
          ? o.material.map((m) => m.type).join('+')
          : o.material?.type || 'none'
        const key = `${o.name || o.type}|${mat}|${o.isInstancedMesh ? 'inst' : 'mesh'}|${o.castShadow ? 'cast' : 'nocast'}`
        let b = buckets.get(key)
        if (!b) {
          b = {
            name: o.name || o.type,
            material: mat,
            instanced: !!o.isInstancedMesh,
            castShadow: !!o.castShadow,
            meshes: 0,
            instances: 0,
            tris: 0,
          }
          buckets.set(key, b)
        }
        b.meshes++
        b.instances += count
        b.tris += tris
        items.push({
          name: o.name || o.type,
          type: o.type,
          material: mat,
          instances: count,
          tris,
          castShadow: !!o.castShadow,
          receiveShadow: !!o.receiveShadow,
          frustumCulled: o.frustumCulled,
        })
      })
      items.sort((a, b) => b.tris - a.tris)
      const groups = [...buckets.values()].sort((a, b) => b.tris - a.tris)
      return {
        visibleMeshes,
        instancedMeshes,
        shadowCasters,
        totalTris,
        shadowTris,
        groups,
        topMeshes: items.slice(0, 20),
      }
    },
  })

  return Object.assign(perf, {
    bindControllers,
    get drive() {
      return driveOverride
    },
    get hideWeather() {
      return hideWeather
    },
  })
}
