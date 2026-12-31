// @ts-check
// Avalanche likelihood overlay, factor attribution UI, and auto-release sampling.
import {
  evaluatePoint,
  likelihoodRamp,
  impactRamp,
  rawRamps,
  riskLayers,
  impactTicks,
  scenarios,
  windDirections,
  defaultFactors,
  releaseChance,
  impactChance,
} from '../sim/likelihood.js'
import { ramp } from '../sim/slope.js'
import { t as tr } from '../i18n/i18n.js'
import { $, select$ } from './dom.js'

/** @typedef {import('../sim/session.js').ImpactContact} ImpactContact */
/** @typedef {import('../sim/session.js').TerrainSlope} TerrainSlope */
/** @typedef {import('../sim/session.js').TourTerrain} TourTerrain */
/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */
/** @typedef {import('./facade-types.js').FeetFacade} FeetFacade */

/**
 * Live game state read by the risk sampler, supplied by composition.js.
 * @typedef {object} RiskContext
 * @property {TourTerrain | null} tour
 * @property {ReturnType<typeof import('./lazy-features.js').createLazyTutorial> | null} tutorial
 * @property {FeetFacade} feet skier feet position (Three.Vector3)
 * @property {TerrainSlope | null} terrainSlope
 * @property {number} degrees
 * @property {import('../sim/session.js').Caught | null} caught
 * @property {number} stepLength
 * @property {boolean} sliding
 */

const factorKeys = ['wind', 'aspect', 'shape', 'forest', 'elev']

/** @param {number} v */
function pctText(v) {
  return v === 0 ? '0%' : v < 0.001 ? '<0.1%' : (100 * v).toFixed(1) + '%'
}
/** @param {number} v */
function signedPct(v) {
  return Math.abs(v) < 0.0005 ? '0.0%' : (v > 0 ? '+' : '−') + (100 * Math.abs(v)).toFixed(1) + '%'
}
/**
 * @param {number} nx
 * @param {number} nz
 */
function aspectCompass(nx, nz) {
  if (Math.hypot(nx, nz) < 0.02) return tr('factor.flat')
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  const deg = ((Math.atan2(nx, -nz) * 180) / Math.PI + 360) % 360
  return dirs[Math.round(deg / 45) % 8]
}

/**
 * @param {object} deps
 * @param {SnowFacade} deps.snow terrain/renderer facade
 * @param {() => RiskContext} deps.getContext live game state for sampling
 * @param {(kind: string, assessment?: any, remote?: any, contact?: any) => void} deps.onAutoTrigger auto-release hook routed to the avalanche controller
 * @param {() => void} [deps.onChange] state-change hook (tutorial lab stats)
 */
export function createRiskUI({ snow, getContext, onAutoTrigger, onChange }) {
  $('gradient').style.background = 'linear-gradient(to right,' + ramp.join(',') + ')'
  let mapMode = 0,
    scenario = 'drifted',
    windName = 'NW',
    riskLayerKey = 'combined',
    riskViewMode = 0
  const riskFactors = { ...defaultFactors }
  let automatic = $('randomRelease').getAttribute('aria-checked') === 'true'

  // Static HTML contract: the layer/view buttons and factor rows are HTMLElements.
  const layerButtons = /** @type {HTMLElement[]} */ ([
    ...document.querySelectorAll('#riskLayers button'),
  ])
  const viewButtons = /** @type {HTMLElement[]} */ ([
    ...document.querySelectorAll('#riskViewNav button'),
  ])
  const factorRows = Object.fromEntries(
    factorKeys.map((k) => [k, document.querySelector('.factorRow[data-factor="' + k + '"]')]),
  )

  function syncWindBadge() {
    // The minimap badge always shows the current wind. Directions are named
    // by where the wind blows FROM; the arrow points DOWNWIND on the
    // north-up map (its screen direction equals the wind vector: +x east,
    // +z south), matching the risk panel's wind arrow. In heading-up mode
    // slope.css subtracts the map heading (--map-spin, written by
    // src/ui/minimap.js) so the arrow stays glued to the rotating map.
    const [wx, wz] = windDirections[windName]
    const deg = (Math.atan2(-wx, wz) * 180) / Math.PI
    $('windArrow').style.transform = 'rotate(' + deg.toFixed(1) + 'deg)'
    $('windBadge').hidden = false
    $('windBadge').style.setProperty('--wind-deg', deg.toFixed(1) + 'deg')
    $('windTag').textContent = windName
  }

  function syncRiskOverlay() {
    const cfg = riskLayers[riskLayerKey] || riskLayers.combined
    snow.setRiskLayer(riskLayerKey, riskViewMode)
    layerButtons.forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.layer === riskLayerKey)),
    )
    $('riskViewNav').hidden = !cfg.dual
    $('riskViewHint').hidden = !cfg.dual
    if (cfg.dual) {
      $('riskViewHint').textContent =
        riskViewMode === 0 ? tr('aside.dpExplanation') : tr('aside.terrainExplanation')
    }
    viewButtons.forEach((b) =>
      b.setAttribute('aria-pressed', String(Number(b.dataset.view) === riskViewMode)),
    )
    const stops =
      cfg.index === 0
        ? likelihoodRamp
        : cfg.index === 6
          ? rawRamps.runout
          : riskViewMode === 1
            ? cfg.rawRamp
            : impactRamp
    const tickKeys =
      cfg.index === 0
        ? cfg.ticks
        : cfg.index === 6
          ? cfg.tickKeys
          : riskViewMode === 1
            ? cfg.rawTickKeys
            : impactTicks
    $('riskGradient').style.background = 'linear-gradient(to right,' + stops.join(',') + ')'
    $('riskTicks').replaceChildren(
      ...tickKeys.map((k) => {
        const span = document.createElement('span')
        span.textContent = k ? tr(k) : ''
        return span
      }),
    )
    for (const k of factorKeys) factorRows[k].classList.toggle('active', k === riskLayerKey)
    syncWindBadge()
    sampleSnow(false)
  }

  /** @param {number} mode 1 = overlay, 2 = risk panel */
  function toggleMap(mode) {
    mapMode = mapMode === mode ? 0 : mode
    $('overlay').setAttribute('aria-checked', String(mapMode === 1))
    $('risk').setAttribute('aria-checked', String(mapMode === 2))
    $('legend').hidden = mapMode !== 1
    $('riskPanel').hidden = mapMode !== 2
    snow.show(mapMode)
    syncWindBadge()
    if (mapMode === 2) sampleSnow(false)
  }

  $('overlay').onclick = () => toggleMap(1)
  $('risk').onclick = () => toggleMap(2)
  for (const name of Object.keys(scenarios))
    $(name).onclick = () => {
      scenario = name
      snow.conditions(name)
      for (const key of Object.keys(scenarios))
        $(key).setAttribute('aria-pressed', String(key === name))
      sampleSnow(false)
      onChange?.()
    }
  $('windDir').onchange = () => {
    windName = select$('windDir').value
    snow.setWind(windDirections[windName])
    syncWindBadge()
    sampleSnow(false)
    onChange?.()
  }
  for (const b of layerButtons)
    b.onclick = () => {
      riskLayerKey = b.dataset.layer
      syncRiskOverlay()
    }
  for (const b of viewButtons)
    b.onclick = () => {
      riskViewMode = Number(b.dataset.view)
      syncRiskOverlay()
    }
  for (const k of factorKeys) {
    const row = factorRows[k]
    const box = row.querySelector('input[type=checkbox]')
    box.onchange = () => {
      riskFactors[k] = box.checked
      row.classList.toggle('disabled', !box.checked)
      snow.setRiskFactors(riskFactors)
      sampleSnow(false)
      onChange?.()
    }
    row.querySelector('.factorPick').onclick = () => {
      riskLayerKey = riskLayerKey === k ? 'combined' : k
      riskViewMode = 0
      syncRiskOverlay()
    }
  }
  $('runoutNote').onclick = () => {
    riskLayerKey = 'runout'
    syncRiskOverlay()
  }
  $('randomRelease').onclick = () => {
    automatic = !automatic
    $('randomRelease').setAttribute('aria-checked', String(automatic))
  }

  /** @param {any} [contact] impact point to sample instead of the skier's feet */
  function sampleRiskAtSkis(contact) {
    const { tour, tutorial, feet, terrainSlope, degrees } = getContext()
    let wx,
      wz,
      nx,
      nz,
      angle,
      elevation,
      slope = terrainSlope
    if (tutorial?.usesDiorama && tour) {
      wx = tutorial.probe.x
      wz = tutorial.probe.z
      const s = tour.slope(wx, wz)
      nx = -s.dx
      nz = -s.dz
      angle = s.angle
      elevation = tour.sample(wx, wz)
    } else {
      const point = contact ?? feet
      wx = point.x - snow.offset.x
      wz = point.z - snow.offset.y
      if (contact && tour) slope = tour.slope(wx, wz)
      nx = tour ? -slope.dx : 0
      nz = tour ? -slope.dz : Math.sin((degrees * Math.PI) / 180)
      angle = tour ? slope.angle : degrees
      elevation = tour ? tour.sample(wx, wz) : 0
    }
    const opts = {
      wind: windDirections[windName],
      riskMap: snow.riskMap,
      elevation,
      factors: riskFactors,
    }
    const res = evaluatePoint(tour, angle, nx, nz, wx, wz, scenario, opts)
    return { ...res, nx, nz, elevation, angle, slope }
  }

  /**
   * @param {ImpactContact} contact
   * @param {() => number} [random] injectable roll for tests
   */
  function sampleImpact(contact, random = Math.random) {
    const { tutorial, sliding } = getContext()
    // A collision already has a fallen skier and an on-screen event. Only an
    // actual avalanche should prevent a fresh impact from starting a slide.
    if (sliding || (tutorial?.active && !tutorial.allowAutoRelease)) return
    const res = sampleRiskAtSkis(contact)
    const chance = impactChance(res.probability, res.remote.probability, contact.speed)
    const roll = automatic && chance.total > 0 ? random() : 1
    if (roll < chance.total) {
      const remote = roll >= chance.local && res.remote.target ? res.remote : null
      onAutoTrigger('slab', remote ? remote.target.assessment : res, remote, contact)
    }
    return { chance: chance.total, label: pctText(chance.total), automatic }
  }

  /** @param {boolean} [allowTrigger] may an automatic release fire this sample */
  function sampleSnow(allowTrigger = true) {
    if (mapMode !== 2 && (!automatic || !allowTrigger)) return
    const { tour, tutorial, caught, stepLength, sliding } = getContext()
    const res = sampleRiskAtSkis()
    const p = res.probability,
      pRemote = res.remote.probability,
      pTotal = res.totalProbability
    if (mapMode === 2) {
      let metric = tutorial?.usesDiorama ? tr('aside.atMarker') : tr('aside.atSkis'),
        label = pctText(pTotal),
        sub = ''
      if (riskLayerKey === 'combined') {
        if (p < 0.002 && pRemote >= 0.002 && res.remote.target)
          sub = tr('aside.remoteTrigger', { dist: Math.round(res.remote.target.dist) })
        else if (pRemote >= 0.005 && res.remote.target)
          sub = tr('aside.localRemote', { local: pctText(p), remote: pctText(pRemote) })
        else if (res.dominant && p >= 0.01) sub = tr('aside.mainDriver', { driver: res.dominant })
      } else if (riskLayerKey === 'runout') {
        metric = tr('aside.runoutExposure')
        label = Math.round(res.raw.runout * 100) + '%'
        sub = res.remote.target
          ? tr('aside.remoteTriggerShort', {
              pct: pctText(pRemote),
              dist: Math.round(res.remote.target.dist),
            })
          : res.raw.runout >= 0.25
            ? tr('aside.steepStartZone', { pct: pctText(p) })
            : tr('aside.sheltered')
      } else if (riskViewMode === 0) {
        metric = tr(riskLayers[riskLayerKey].labelKey) + tr('aside.impact')
        label = signedPct(res.deltas[riskLayerKey])
        sub = res.driverLabels[riskLayerKey] + ' · ' + tr('aside.localSlab', { pct: pctText(p) })
      } else {
        metric = tr(riskLayers[riskLayerKey].labelKey) + tr('aside.terrainRaw')
        if (riskLayerKey === 'wind')
          label = (res.raw.wind >= 0 ? '+' : '−') + Math.abs(res.raw.wind).toFixed(2)
        else if (riskLayerKey === 'aspect') label = aspectCompass(res.nx, res.nz)
        else if (riskLayerKey === 'shape')
          label = (res.raw.shape >= 0 ? '+' : '−') + Math.abs(res.raw.shape).toFixed(2)
        else if (riskLayerKey === 'forest') label = Math.round(res.raw.forest * 100) + '%'
        else label = tour ? Math.round(res.elevation + (tour.elevOffset || 0)) + ' m' : '—'
        sub = res.driverLabels[riskLayerKey] + ' · Δp ' + signedPct(res.deltas[riskLayerKey])
      }
      if ($('riskMetric').textContent !== metric) $('riskMetric').textContent = metric
      if ($('chance').textContent !== label) $('chance').textContent = label
      $('riskSub').hidden = !sub
      if (sub && $('riskSub').textContent !== sub) $('riskSub').textContent = sub
      const angleText = Math.round(res.angle) + '°'
      if ($('baseAngle').textContent !== angleText) $('baseAngle').textContent = angleText
      const baseText = pctText(res.baseProbability)
      if ($('baseProb').textContent !== baseText) $('baseProb').textContent = baseText
      for (const k of factorKeys) {
        const row = factorRows[k]
        const st = row.querySelector('[data-state]')
        const valEl = row.querySelector('[data-val]')
        const stText = res.driverLabels[k]
        if (st.textContent !== stText) st.textContent = stText
        const c = res.contributions[k]
        const cText = signedPct(c)
        if (valEl.textContent !== cText) valEl.textContent = cText
        valEl.classList.toggle('pos', c > 0.0005)
        valEl.classList.toggle('neg', c < -0.0005)
      }
      const showRunout = res.raw.runout >= 0.25 || pRemote >= 0.005
      $('runoutNote').hidden = !showRunout
      if (showRunout) {
        const noteText =
          res.remote.target && pRemote >= 0.002
            ? tr('aside.remoteTriggerShort', {
                pct: pctText(pRemote),
                dist: Math.round(res.remote.target.dist),
              })
            : tr('aside.overheadStart')
        if ($('runoutNote').textContent !== noteText) $('runoutNote').textContent = noteText
      }
    }
    if (
      (!tutorial?.active || tutorial.allowAutoRelease) &&
      allowTrigger &&
      automatic &&
      !sliding &&
      !caught &&
      stepLength > 0
    ) {
      if (p > 0 && Math.random() < releaseChance(p, stepLength)) onAutoTrigger('slab', res)
      else if (
        pRemote > 0 &&
        res.remote.target &&
        Math.random() < releaseChance(pRemote, stepLength)
      )
        onAutoTrigger('slab', res.remote.target.assessment, res.remote)
    }
  }

  /**
   * Restore a saved risk state (scenario, wind, factors, layer, view, mapMode).
   * @param {{scenario?: string, wind?: string, factors?: object, layer?: string, view?: number, mapMode?: number}} next
   */
  function applyState(next) {
    if (next.scenario !== undefined) {
      scenario = next.scenario
      snow.conditions(scenario)
      for (const key of Object.keys(scenarios))
        $(key).setAttribute('aria-pressed', String(key === scenario))
    }
    if (next.wind !== undefined) {
      windName = next.wind
      select$('windDir').value = windName
      snow.setWind(windDirections[windName])
    }
    if (next.factors !== undefined) {
      Object.assign(riskFactors, defaultFactors, next.factors)
      for (const k of factorKeys) {
        const row = factorRows[k]
        row.querySelector('input[type=checkbox]').checked = !!riskFactors[k]
        row.classList.toggle('disabled', !riskFactors[k])
      }
      snow.setRiskFactors(riskFactors)
    }
    if (next.layer !== undefined) riskLayerKey = next.layer
    if (next.view !== undefined) riskViewMode = next.view
    if (next.mapMode !== undefined && mapMode !== next.mapMode) {
      mapMode = next.mapMode
      $('overlay').setAttribute('aria-checked', String(mapMode === 1))
      $('risk').setAttribute('aria-checked', String(mapMode === 2))
      $('legend').hidden = mapMode !== 1
      $('riskPanel').hidden = mapMode !== 2
      snow.show(mapMode)
    }
    syncRiskOverlay()
  }

  function getState() {
    return {
      mapMode,
      scenario,
      wind: windName,
      layer: riskLayerKey,
      view: riskViewMode,
      factors: { ...riskFactors },
    }
  }

  syncRiskOverlay()

  return {
    syncWindBadge,
    syncRiskOverlay,
    sampleRiskAtSkis,
    sampleImpact,
    sampleSnow,
    applyState,
    getState,
    get scenario() {
      return scenario
    },
    get windName() {
      return windName
    },
    get wind() {
      return windDirections[windName]
    },
  }
}
