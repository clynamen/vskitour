// @ts-check
import * as T from 'three'
import {
  likelihoodRamp,
  impactRamp,
  rawRamps,
  riskLayers,
  scenarios,
  defaultWind,
  buildRiskMap,
} from '../../sim/likelihood.js'
import { ramp } from '../../sim/slope.js'
import { riskTexture, updateRiskWind } from '../risk-texture.js'

// Each landscape caches its own forecasts. Draw Path supplies its maps directly.
export function createOverlays() {
  const palette = (r) => r.map((hex) => new T.Color(hex).convertLinearToSRGB())
  const slopeColors = palette(ramp),
    chanceColors = palette(likelihoodRamp),
    impactColors = palette(impactRamp)
  const rawColors = Object.fromEntries(Object.entries(rawRamps).map(([k, r]) => [k, palette(r)]))
  const neutralRisk = new T.DataTexture(new Uint8Array([128, 128, 0, 0]), 1, 1, T.RGBAFormat)
  neutralRisk.magFilter = neutralRisk.minFilter = T.LinearFilter
  neutralRisk.needsUpdate = true
  const overlay = { value: 0 },
    colors = { value: slopeColors }
  const initScenario = scenarios.drifted
  const riskWeights = {
    value: new T.Vector4(
      initScenario.wind,
      initScenario.aspect,
      initScenario.shape,
      initScenario.elev,
    ),
  }
  const riskMeta = { value: new T.Vector3(initScenario.base, initScenario.anchor, 1) }
  const factorMask = { value: new T.Vector4(1, 1, 1, 1) }
  const windDir = { value: new T.Vector2(...defaultWind) }
  const riskMap = { value: neutralRisk }
  const riskBounds = { value: new T.Vector4(0, 0, 0, 0) }
  const elevRange = { value: new T.Vector2(0, 0) }
  const riskLayer = { value: 0 },
    riskView = { value: 0 }
  let activeRiskPalette = chanceColors
  const riskMaps = new WeakMap()
  let activeRiskMap = null
  function syncRiskMap(next) {
    if (!next) {
      activeRiskMap = null
      riskMap.value = neutralRisk
      riskBounds.value.set(0, 0, 0, 0)
      elevRange.value.set(0, 0)
      return
    }
    let map = riskMaps.get(next)
    const w = [windDir.value.x, windDir.value.y]
    if (!map) {
      map = buildRiskMap(next, w)
      riskMaps.set(next, map)
    } else if (Math.hypot(map.wind[0] - w[0], map.wind[1] - w[1]) > 1e-4) {
      updateRiskWind(map, w)
    }
    bindRiskMap(map)
  }
  function bindRiskMap(map) {
    activeRiskMap = map
    riskMap.value = riskTexture(map)
    riskBounds.value.set(map.ox, map.oz, map.spanX, map.spanZ)
    elevRange.value.set(map.elevMid, map.elevInvSpan)
  }
  function conditions(name) {
    const s = scenarios[name] || scenarios.drifted
    riskWeights.value.set(s.wind, s.aspect, s.shape, s.elev)
    riskMeta.value.x = s.base
    riskMeta.value.y = s.anchor
  }

  return {
    uniforms: {
      overlay,
      colors,
      riskWeights,
      riskMeta,
      factorMask,
      windDir,
      riskMap,
      riskBounds,
      elevRange,
      riskLayer,
      riskView,
    },
    syncRiskMap,
    conditions,
    pathForecast(map, scenario) {
      bindRiskMap(map)
      windDir.value.fromArray(map.wind)
      conditions(scenario)
    },
    show(mode) {
      overlay.value = mode
      colors.value = mode === 2 ? activeRiskPalette : slopeColors
    },
    setWind(vec) {
      windDir.value.set(vec[0], vec[1])
      if (activeRiskMap) updateRiskWind(activeRiskMap, vec)
    },
    setRiskLayer(key, view = 0) {
      const cfg = riskLayers[key] || riskLayers.combined
      riskLayer.value = cfg.index
      riskView.value = cfg.dual ? view : 0
      activeRiskPalette =
        cfg.index === 0
          ? chanceColors
          : cfg.index === 6
            ? rawColors.runout
            : view === 1
              ? rawColors[key]
              : impactColors
      if (overlay.value === 2) colors.value = activeRiskPalette
    },
    setRiskFactors(factors) {
      factorMask.value.set(
        factors.wind ? 1 : 0,
        factors.aspect ? 1 : 0,
        factors.shape ? 1 : 0,
        factors.forest ? 1 : 0,
      )
      riskMeta.value.z = factors.elev ? 1 : 0
    },
    get riskMap() {
      return activeRiskMap
    },
  }
}
