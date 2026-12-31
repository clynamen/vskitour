// @ts-check
// Draw Path editor: owns the two waypoint lists, undo histories, forecast
// state, scoring/submission and the computer reference search, and wires the
// #path* dialog controls to the view (path-view.js). Element-kind queries go
// through the shared casted helpers in dom.js; generic containers use
// document.getElementById directly (static HTML contract: index.html).
import { t } from '../i18n/i18n.js'
import { likelihoodRamp, riskLayers, riskMapRows, windDirections } from '../sim/likelihood.js'
import { pathMountain } from '../sim/path-mountain.js'
import { analyzeLeg, formatTime, scoreTrip } from '../sim/path-score.js'
import { referenceTrip } from '../sim/path-search.js'
import { disposeRiskTexture } from '../render/risk-texture.js'
import { button$, input$, output$, select$ } from './dom.js'
import { pathView } from './path-view.js'

/** @typedef {import('../sim/path-mountain.js').PathMountain} PathMountain */
/** @typedef {import('../sim/path-score.js').PathForecast} PathForecast */
/** @typedef {import('../sim/path-score.js').PathPoint} PathPoint */
/** @typedef {import('../sim/path-score.js').RiskMap} RiskMap */
/** @typedef {import('../sim/path-score.js').ScoreResult} ScoreResult */
/** @typedef {import('../sim/path-score.js').SnowScenario} SnowScenario */
/** @typedef {import('../sim/path-score.js').WindName} WindName */
/** @typedef {import('../sim/path-search.js').ReferenceResult} ReferenceResult */
/** @typedef {import('./path-view.js').PressTrial} PressTrial */

/** One weather preset: [ascentSnow, ascentWind, descentSnow, descentWind]. */
/** @type {[SnowScenario, WindName, SnowScenario, WindName][]} */
const presets = [
  ['drifted', 'NW', 'drifted', 'E'],
  ['settled', 'N', 'settled', 'N'],
  ['storm', 'NE', 'storm', 'NE'],
  ['spring', 'S', 'spring', 'SW'],
  ['drifted', 'W', 'storm', 'SE'],
]
/**
 * @param {SnowScenario} snow
 * @param {WindName} wind
 * @returns {string}
 */
function weather(snow, wind) {
  // snow is a SnowScenario and every scenario has an 'aside.*' entry in
  // i18n-en.js (verified against the dictionaries); the cast only satisfies
  // t()'s TranslationKey parameter and changes no runtime behavior.
  return (
    t(/** @type {import('../i18n/i18n.js').TranslationKey} */ ('aside.' + snow)) +
    ' · ' +
    t('aside.windFrom') +
    ' ' +
    wind
  )
}
/**
 * @param {ScoreResult} result
 * @returns {string[]} [cumulative %, worst-window %, score]
 */
function metrics(result) {
  return [
    (100 * result.cumulative).toFixed(2) + '%',
    (100 * result.worst).toFixed(2) + '%',
    result.score.toFixed(2),
  ]
}
/**
 * Explain the score difference against the computer reference.
 * @param {ScoreResult} player
 * @param {ScoreResult} computer
 * @returns {string}
 */
function explain(player, computer) {
  const changes = player.breakdown.map(({ factors }, i) => {
    const other = computer.breakdown[i]
    const keys = Object.keys(factors).filter((key) => key !== 'residual')
    /** @param {string} key */
    const diff = (key) => factors[key] - other.factors[key]
    keys.sort((a, b) => Math.abs(diff(b)) - Math.abs(diff(a)))
    const key = keys[0]
    // Static lookup of the two renamed factors; every other key falls
    // through to its aside.* translation key. Factor keys are defaultFactors
    // keys, all of which have 'aside.*' entries in i18n-en.js (verified), so
    // the cast only satisfies t()'s TranslationKey parameter.
    const factor =
      /** @type {Record<string, string>} */ ({
        remote: t('path.remote'),
        slope: t('aside.slopeBaseline'),
      })[key] ?? t(/** @type {import('../i18n/i18n.js').TranslationKey} */ ('aside.' + key))
    return { delta: player.breakdown[i].risk - other.risk, key, factor, change: diff(key) }
  })
  const leg = Math.abs(changes[0].delta) >= Math.abs(changes[1].delta) ? 0 : 1
  const { delta, change, factor } = changes[leg]
  if (player.score === computer.score) return t('path.tie')
  return t('path.why', {
    leg: t(leg ? 'path.down' : 'drive.ascent'),
    delta: (delta * 100).toFixed(2),
    factor,
    sign: change > 0 ? '+' : '−',
  })
}

export function createPathEditor() {
  const map = select$('pathMap'),
    seed = input$('pathSeed'),
    weatherSelect = select$('pathWeather'),
    layer = select$('pathLayer')
  /** @type {Map<WindName, RiskMap>} cached 2 m risk maps per active wind */
  const maps = new Map()
  /** @type {AbortController | null | undefined} pending forecast build */
  let pending
  /** @type {PathMountain | undefined} */
  let tour
  /** @type {PathForecast[] | undefined} one forecast per leg */
  let forecasts
  /** @type {number} active leg (0 ascent, 1 descent) */
  let leg
  /** @type {PathPoint[][]} waypoints per leg */
  let points
  /** @type {PathPoint[][][]} undo stack per leg */
  let history
  /** @type {boolean[]} confirmation per leg */
  let confirmed
  /** @type {number | null} selected waypoint index */
  let selected
  /** @type {ScoreResult | null | undefined} player score after submission */
  let player
  /** @type {ReferenceResult | null | undefined} computer reference trip */
  let computer
  /** @type {boolean | undefined} route submitted and locked */
  let submitted
  /** @type {boolean | undefined} reference overlay visible */
  let reference
  /** @type {AbortController | null | undefined} pending reference search */
  let search
  let practice = true,
    pressing = false
  const view = pathView(document.getElementById('pathScene'), {
    outcome: showTrial,
    add(p) {
      if (pending) return
      if (pressing) {
        const trial = view.press(p, forecasts[leg], input$('pathForce').valueAsNumber)
        showTrial(trial)
        button$('pathReplay').disabled = false
        return
      }
      if (!submitted) commit([...points[leg], p])
    },
    preview(i, p) {
      const next = points[leg].slice()
      next[i] = p
      show(next)
    },
    finish(i, p, moved) {
      if (moved && p) {
        const next = points[leg].slice()
        next[i] = p
        commit(next)
      } else {
        selected = selected === i ? null : i
        refresh()
      }
    },
    cancel: () => refresh(),
  })
  /** @param {PressTrial} trial */
  function showTrial(trial) {
    const status = trial.released
      ? trial.uphill
        ? t('tutLab.remoteTrigger')
        : t('tutLab.localTrigger')
      : t('path.held')
    output$('pathOutcome').textContent =
      status + ' · ' + trial.force + ' kg · ' + (trial.total * 100).toFixed(1) + '%'
  }
  function clearTrial() {
    view.resetPress()
    output$('pathOutcome').textContent = ''
    button$('pathReplay').disabled = true
  }
  /**
   * Expand/collapse a panel toggle; More and Results share one space.
   * @param {string} button suffix of the #path* toggle button
   * @param {boolean} open
   */
  function expand(button, open) {
    const control = document.getElementById('path' + button)
    document.getElementById(control.getAttribute('aria-controls')).hidden = !open
    control.setAttribute('aria-expanded', String(open))
    if (open) {
      if (button === 'More') expand('Results', false)
      if (button === 'Results') expand('More', false)
    }
    document.getElementById('pathPanel').scrollTop = 0
  }
  /** @param {boolean} value force-press mode on/off */
  function setPress(value) {
    expand('More', false)
    expand('Results', false)
    document.getElementById('pathActions').hidden = value
    pressing = value
    document.getElementById('pathScene').classList.toggle('testing', value)
    button$('pathPress').setAttribute('aria-checked', String(value))
    document.getElementById('pathTest').hidden = !value
    clearTrial()
  }
  function discard() {
    search?.abort()
    search = null
    computer = null
    reference = false
    document.getElementById('pathReference').hidden = true
  }
  function compare() {
    if (search) return
    search = new AbortController()
    const { signal } = search
    referenceTrip(tour, forecasts, signal)
      .then((result) => {
        if (signal.aborted) return
        computer = result
        reference = submitted
        document.getElementById('pathReference').hidden = !submitted || pressing
        button$('pathToggle').setAttribute('aria-pressed', String(reference))
        show(points[leg])
      })
      .catch((error) => {
        if (!signal.aborted) {
          console.error(error)
          search = null
          document.getElementById('pathScores').textContent = t('path.failed')
        }
      })
  }
  /** @param {PathPoint[]} current waypoints of the active leg */
  function show(current) {
    view.clear()
    const status = document.getElementById('pathStatus')
    if (!submitted) {
      if (current.length) view.draft(current, leg, confirmed[leg])
      if (!pressing) {
        const ascentPoints = leg === 0 ? current : points[0]
        if (ascentPoints.length) {
          const info = analyzeLeg(tour, [tour.base, ...ascentPoints, tour.summit], 0)
          const time = formatTime(info.time)
          const steep = info.steepDistance > 0 ? Math.max(1, Math.round(info.steepDistance)) : 0
          status.classList.toggle('warn', steep > 0)
          status.textContent = steep
            ? t('path.steepDraft', { time, meters: steep })
            : t('path.ascentEstimate', { time })
        } else {
          status.classList.remove('warn')
          status.textContent = t('path.ascentEstimate', { time: formatTime(0) })
        }
      } else {
        status.classList.remove('warn')
        status.textContent = ''
      }
      return
    }
    status.classList.remove('warn')
    status.textContent = ''
    view.draw(player, leg)
    if (computer && reference) view.draw(computer, leg, true)
    const scores = document.getElementById('pathScores')
    scores.replaceChildren()
    const steepUp = player.steepAscent > 0 ? Math.max(1, Math.round(player.steepAscent)) : 0
    const rows = [
      ['', t('path.time'), t('path.trip'), '10 m', t('path.score')],
      [t('path.you'), formatTime(player.ascentTime) + (steepUp ? ' ⚠' : ''), ...metrics(player)],
    ]
    if (computer) rows.push([t('path.cpu'), formatTime(computer.ascentTime), ...metrics(computer)])
    for (const row of rows)
      for (const value of row) {
        const cell = document.createElement('span')
        cell.textContent = value
        scores.append(cell)
      }
    if (!computer) {
      const wait = document.createElement('span')
      wait.className = 'pathWait'
      wait.textContent = t('path.wait')
      scores.append(wait)
    }
    document.getElementById('pathReason').textContent = computer ? explain(player, computer) : ''
    const note = document.getElementById('pathSteepNote')
    note.classList.toggle('warn', steepUp > 0)
    if (steepUp > 0) {
      note.textContent = computer
        ? t('path.steepCompare', {
            meters: steepUp,
            limit: formatTime(computer.ascentTimeLimit),
          })
        : t('path.steepSubmit', { meters: steepUp })
    } else if (computer) {
      note.textContent = t('path.cpuCap', { limit: formatTime(computer.ascentTimeLimit) })
    } else {
      note.textContent = ''
    }
  }
  function paint() {
    const visible = practice || submitted
    const key = visible ? layer.value : ''
    // The layer select holds '' (terrain), 'slope' or a riskLayers key; the
    // optional chain below handles the two non-riskLayers values.
    const info = riskLayers[key]
    const ticks = info?.rawTickKeys ?? info?.tickKeys
    const ramp = info?.rawRamp ?? info?.ramp ?? likelihoodRamp
    document
      .getElementById('pathKey')
      .style.setProperty('--path-gradient', 'linear-gradient(to right,' + ramp.join(',') + ')')
    document.getElementById('pathKey').textContent = ticks
      ? t(ticks[0]) + ' → ' + t(ticks.at(-1))
      : key === 'combined'
        ? '0% → 25%+'
        : key === 'slope'
          ? '0° → 50°+'
          : ''
    view.paint(key, forecasts[leg])
  }
  function refresh() {
    button$('pathUp').setAttribute('aria-pressed', String(!leg))
    button$('pathDown').setAttribute('aria-pressed', String(!!leg))
    button$('pathUndo').disabled = !history[leg].length
    button$('pathDelete').hidden = selected === null
    button$('pathUndo').hidden = selected !== null
    const { snow, wind } = forecasts[leg]
    document.getElementById('pathForecast').textContent =
      t(/** @type {import('../i18n/i18n.js').TranslationKey} */ ('aside.' + snow)) + ' · ' + wind
    const visible = practice || submitted
    document.getElementById('pathTools').hidden = submitted || pressing
    button$('pathConfirm').disabled = !points[leg].length
    button$('pathConfirm').hidden = submitted || pressing || confirmed[leg]
    button$('pathSubmit').hidden = submitted || pressing || !confirmed.every(Boolean)
    button$('pathNew').hidden = pressing || !submitted
    button$('pathPress').hidden = !visible
    document.getElementById('pathLegend').hidden = !visible
    button$('pathResults').hidden = !submitted || pressing
    layer.hidden = !visible || pressing
    button$('pathLocate').hidden = !submitted || pressing
    document.getElementById('pathReference').hidden = !submitted || !computer || pressing
    button$('pathToggle').setAttribute('aria-pressed', String(reference))
    document.getElementById('pathHint').textContent = pressing
      ? t('path.pressHint')
      : submitted
        ? t('path.lines')
        : t('path.drawHint')
    view.markers(points[leg], selected, !submitted && !pressing)
    show(points[leg])
  }
  /** @param {PathPoint[]} next new waypoint list for the active leg */
  function commit(next) {
    history[leg].push(points[leg])
    points[leg] = next
    selected = null
    confirmed[leg] = false
    refresh()
  }
  /** @param {number} i leg to switch to (0 ascent, 1 descent) */
  function choose(i) {
    clearTrial()
    leg = i
    selected = null
    paint()
    refresh()
  }
  async function forecast() {
    setPress(false)
    expand('Guide', false)
    button$('pathResults').hidden = true
    document.getElementById('pathTools').hidden = true
    button$('pathNew').hidden = true
    button$('pathConfirm').hidden = true
    button$('pathSubmit').hidden = true
    button$('pathPress').hidden = true
    document.getElementById('pathTest').hidden = true
    document.getElementById('pathKey').textContent = ''
    document.getElementById('pathStatus').textContent = ''
    document.getElementById('pathStatus').classList.remove('warn')
    document.getElementById('pathSteepNote').textContent = ''
    document.getElementById('pathSteepNote').classList.remove('warn')
    document.getElementById('pathHint').textContent = t('path.wait')
    layer.hidden = true
    button$('pathLocate').hidden = true
    document.getElementById('pathForecast').textContent = '…'
    pending?.abort()
    pending = new AbortController()
    const { signal } = pending
    document.getElementById('pathPanel').inert = true
    document.getElementById('pathScene').inert = true
    document.getElementById('pathProgress').hidden = false
    document.getElementById('pathFeedback').hidden = true
    view.clear()
    view.markers([], null, false)
    view.paint('', null)
    discard()
    player = null
    submitted = false
    const [up, a, down, b] = presets[weatherSelect.selectedIndex]
    for (const [wind, riskMap] of maps)
      if (wind !== a && wind !== b) {
        disposeRiskTexture(riskMap)
        maps.delete(wind)
      }
    forecasts = []
    // Preset columns are [ascentSnow, ascentWind, descentSnow, descentWind];
    // cast the pair list so each destructured column keeps its union type.
    for (const [snow, wind] of /** @type {[SnowScenario, WindName][]} */ ([
      [up, a],
      [down, b],
    ])) {
      if (!maps.has(wind)) {
        const rows = riskMapRows(tour, windDirections[wind])
        let step = rows.next()
        while (!step.done) {
          await new Promise((resolve) => setTimeout(resolve, 0))
          if (signal.aborted) return
          const deadline = performance.now() + 12
          do {
            step = rows.next()
          } while (!step.done && performance.now() < deadline)
        }
        maps.set(wind, step.value)
      }
      forecasts.push({ snow, wind, riskMap: maps.get(wind) })
    }
    pending = null
    document.getElementById('pathProgress').hidden = true
    document.getElementById('pathPanel').inert = false
    document.getElementById('pathScene').inert = false
    choose(leg)
  }
  function stop() {
    pending?.abort()
    discard()
    for (const riskMap of maps.values()) disposeRiskTexture(riskMap)
    maps.clear()
    view.clear()
    clearTrial()
  }
  function start() {
    stop()
    const preset = weatherSelect.selectedIndex
    options()
    weatherSelect.selectedIndex = Math.max(0, preset)
    button$('pathPractice').setAttribute('aria-pressed', String(practice))
    button$('pathChallenge').setAttribute('aria-pressed', String(!practice))
    seed.value = String(Math.max(3, Math.min(999999, Math.floor(seed.valueAsNumber || 3))))
    document.getElementById('pathSeedLabel').hidden = map.value !== '0'
    const id = Number(map.value) || Number(seed.value)
    tour = pathMountain(id)
    view.mountain(tour)
    points = [[], []]
    history = [[], []]
    confirmed = [false, false]
    leg = 0
    layer.value = ''
    weatherSelect.hidden = !practice
    if (!practice) weatherSelect.selectedIndex = (id - 1) % presets.length
    forecast()
  }
  /** @param {ScoreResult} result score whose worst window to locate */
  function locate(result) {
    const sample = result.samples.find(
      (s) => s.distance + s.length >= (result.from + result.to) / 2,
    )
    choose(sample.leg)
    view.locate(result)
  }
  function options() {
    weatherSelect.replaceChildren(
      ...presets.map(
        ([up, a, down, b], i) =>
          new Option('↑ ' + weather(up, a) + '   ↓ ' + weather(down, b), String(i)),
      ),
    )
    layer.replaceChildren(
      new Option(t('aside.terrain'), ''),
      new Option(t('path.slope'), 'slope'),
      // riskLayers labelKey properties are validated against i18n-en.js by
      // test/contracts.test.js; the cast only satisfies t()'s key parameter.
      ...Object.entries(riskLayers).map(
        ([key, value]) =>
          new Option(
            t(/** @type {import('../i18n/i18n.js').TranslationKey} */ (value.labelKey)),
            key,
          ),
      ),
    )
  }
  button$('pathPractice').onclick = () => {
    if (!practice) {
      practice = true
      start()
    }
  }
  button$('pathChallenge').onclick = () => {
    if (practice) {
      practice = false
      start()
    }
  }
  button$('pathPress').onclick = () => {
    if (!practice && !submitted) return
    setPress(!pressing)
    if (pressing) layer.value = ''
    else view.fit()
    paint()
    refresh()
  }
  for (const button of ['Guide', 'More', 'Results']) {
    document.getElementById('path' + button).onclick = () =>
      expand(
        button,
        document.getElementById('path' + button).getAttribute('aria-expanded') !== 'true',
      )
  }
  input$('pathForce').oninput = () => {
    output$('pathKg').textContent = input$('pathForce').value + ' kg'
  }
  button$('pathReplay').onclick = view.replay
  button$('pathClear').onclick = clearTrial
  map.onchange = start
  seed.onchange = start
  button$('pathNew').onclick = start
  weatherSelect.onchange = forecast
  layer.onchange = () => {
    paint()
    expand('More', false)
  }
  button$('pathFit').onclick = () => {
    expand('More', false)
    view.fit()
  }
  button$('pathUp').onclick = () => choose(0)
  button$('pathDown').onclick = () => choose(1)
  button$('pathDelete').onclick = () => commit(points[leg].filter((_, i) => i !== selected))
  button$('pathUndo').onclick = () => {
    points[leg] = history[leg].pop()
    confirmed[leg] = false
    selected = null
    refresh()
  }
  button$('pathConfirm').onclick = () => {
    if (!points[leg].length) return
    confirmed[leg] = true
    if (!confirmed[1 - leg]) choose(1 - leg)
    else refresh()
  }
  button$('pathSubmit').onclick = () => {
    if (submitted || !confirmed.every(Boolean)) return
    player = scoreTrip(
      tour,
      [
        [tour.base, ...points[0], tour.summit],
        [tour.summit, ...points[1], tour.base],
      ],
      forecasts,
    )
    submitted = true
    expand('Results', true)
    selected = null
    view.fit()
    layer.value = ''
    paint()
    refresh()
    compare()
  }
  button$('pathToggle').onclick = () => {
    reference = !reference
    refresh()
  }
  button$('pathLocate').onclick = () => locate(player)
  button$('pathOther').onclick = () => {
    reference = true
    locate(computer)
  }
  return { start, stop, render: view.render }
}
