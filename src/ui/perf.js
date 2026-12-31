// @ts-check
import * as T from 'three'
import { createGpuTimer } from './gpu-timer.js'
import { createPerfHud } from './perf-hud.js'

export { createGpuTimer }

// Opt-in rendering profiler, GPU timer, User Timing instrumentation, and
// deterministic benchmark harness. Inactive (zero per-frame overhead) unless
// opened via `?perf` or the Development menu.

export function summarizeSamples(values) {
  if (!values.length) return { count: 0, avg: 0, p50: 0, p95: 0, p99: 0, min: 0, max: 0 }
  const sorted = Array.from(values).sort((a, b) => a - b)
  let sum = 0
  for (let i = 0; i < sorted.length; i++) sum += sorted[i]
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))]
  return {
    count: sorted.length,
    avg: sum / sorted.length,
    p50: pick(0.5),
    p95: pick(0.95),
    p99: pick(0.99),
    min: sorted[0],
    max: sorted[sorted.length - 1],
  }
}

export function createPerf(renderer, hooks = {}) {
  const params =
    typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams()
  const initialActive = params.has('perf')
  let active = initialActive
  let userTiming = params.get('perf') !== 'quiet'
  const gl = renderer?.getContext?.() || null
  const glDebug = gl?.getExtension?.('WEBGL_debug_renderer_info') || null
  const gpuRendererName = glDebug
    ? String(gl.getParameter(glDebug.UNMASKED_RENDERER_WEBGL) || '')
    : ''
  // ANGLE Metal measures command-buffer wall time per TIME_ELAPSED query, so
  // multiple queries in one frame over-count. Default to a single outer frame
  // query there and allow opting into per-pass GPU queries on other drivers.
  let gpuPerPass = !/ANGLE Metal/i.test(gpuRendererName)
  const gpu = createGpuTimer(gl)

  const WINDOW = 120
  const frameDeltas = []
  const cpuTotals = []
  const phaseSamples = new Map()
  const gpuTotals = []
  const gpuPassSamples = new Map()

  let frameStart = 0
  let prevRaf = 0
  let currentPhases = new Map()
  let lastRenderInfo = {
    sceneCalls: 0,
    sceneTriangles: 0,
    scenePoints: 0,
    sceneLines: 0,
    postCalls: 0,
    postTriangles: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
    width: 0,
    height: 0,
    pixelRatio: 1,
  }

  // Active benchmark capture state (when `measure()` is running).
  let capture = null

  // Optional Stats.js + HUD DOM elements (created lazily when enabled).
  let hud = null

  function pushRing(arr, v) {
    arr.push(v)
    if (arr.length > WINDOW) arr.shift()
  }
  function pushMapRing(map, key, v) {
    let arr = map.get(key)
    if (!arr) {
      arr = []
      map.set(key, arr)
    }
    pushRing(arr, v)
  }

  function resetStats() {
    frameDeltas.length = 0
    cpuTotals.length = 0
    phaseSamples.clear()
    gpuTotals.length = 0
    gpuPassSamples.clear()
    gpu.drainCompleted()
  }

  function beginFrame(now) {
    if (!active) return
    hud?.beginFrame()
    frameStart = performance.now()
    if (prevRaf > 0) {
      const dt = now - prevRaf
      if (dt > 0 && dt < 1000) {
        pushRing(frameDeltas, dt)
        if (capture && capture.warmup <= 0) capture.frameDeltas.push(dt)
      }
    }
    prevRaf = now
    currentPhases.clear()
    gpu.nextFrame()
    const completed = gpu.drainCompleted()
    for (const item of completed) {
      pushRing(gpuTotals, item.total)
      if (capture && capture.warmup <= 0) capture.gpuTotals.push(item.total)
      for (const [pass, ms] of Object.entries(item.passes)) {
        pushMapRing(gpuPassSamples, pass, ms)
        if (capture && capture.warmup <= 0) {
          let arr = capture.gpuPasses.get(pass)
          if (!arr) {
            arr = []
            capture.gpuPasses.set(pass, arr)
          }
          arr.push(ms)
        }
      }
    }
    if (userTiming && typeof performance.mark === 'function')
      performance.mark('vskitour:frame:start')
  }

  const phaseStarts = new Map()
  function beginPhase(name) {
    if (!active) return
    const t0 = performance.now()
    phaseStarts.set(name, t0)
    if (userTiming && typeof performance.mark === 'function')
      performance.mark('vskitour:' + name + ':s')
  }

  function endPhase(name) {
    if (!active) return
    const t0 = phaseStarts.get(name)
    if (t0 === undefined) return
    phaseStarts.delete(name)
    const dt = performance.now() - t0
    currentPhases.set(name, (currentPhases.get(name) || 0) + dt)
    if (userTiming && typeof performance.measure === 'function') {
      try {
        performance.measure('vskitour:' + name, 'vskitour:' + name + ':s')
        performance.clearMarks('vskitour:' + name + ':s')
        performance.clearMeasures('vskitour:' + name)
      } catch {
        // The User Timing API throws when a mark is missing (e.g. the phase
        // began before userTiming was enabled); profiling must never break
        // the frame.
      }
    }
  }

  function beginPass(name) {
    if (!active) return
    beginPhase('pass:' + name)
    if (gpuPerPass) gpu.beginPass(name)
  }

  function endPass(name) {
    if (!active) return
    if (gpuPerPass) gpu.endPass()
    endPhase('pass:' + name)
  }

  function beginGpuFrame() {
    if (!active || gpuPerPass) return
    gpu.beginPass('frame')
  }

  function endGpuFrame() {
    if (!active || gpuPerPass) return
    gpu.endPass()
  }

  const drawSize = new T.Vector2()
  function recordRenderInfo(sceneStats, postStats) {
    if (!active || !renderer) return
    const mem = renderer.info?.memory || {}
    if (renderer.getDrawingBufferSize) {
      renderer.getDrawingBufferSize(drawSize)
    } else {
      drawSize.set(gl?.drawingBufferWidth || 0, gl?.drawingBufferHeight || 0)
    }
    lastRenderInfo = {
      sceneCalls: sceneStats?.calls ?? renderer.info?.render?.calls ?? 0,
      sceneTriangles: sceneStats?.triangles ?? renderer.info?.render?.triangles ?? 0,
      scenePoints: sceneStats?.points ?? renderer.info?.render?.points ?? 0,
      sceneLines: sceneStats?.lines ?? renderer.info?.render?.lines ?? 0,
      postCalls: postStats?.calls ?? 0,
      postTriangles: postStats?.triangles ?? 0,
      geometries: mem.geometries ?? 0,
      textures: mem.textures ?? 0,
      programs: renderer.info?.programs?.length ?? 0,
      width: drawSize.x,
      height: drawSize.y,
      pixelRatio: renderer.getPixelRatio?.() ?? 1,
    }
  }

  function endFrame(now) {
    if (!active) return
    const cpuTotal = performance.now() - frameStart
    pushRing(cpuTotals, cpuTotal)
    for (const [name, ms] of currentPhases) {
      pushMapRing(phaseSamples, name, ms)
    }
    if (userTiming && typeof performance.measure === 'function') {
      try {
        performance.measure('vskitour:frame', 'vskitour:frame:start')
        performance.clearMarks('vskitour:frame:start')
        performance.clearMeasures('vskitour:frame')
      } catch {
        // Same User Timing guard as endPhase: a missing mark must not break
        // the frame (see the comment there).
      }
    }
    hud?.endFrame()

    if (capture) {
      if (capture.warmup > 0) {
        capture.warmup--
      } else {
        capture.cpuTotals.push(cpuTotal)
        for (const [name, ms] of currentPhases) {
          let arr = capture.cpuPhases.get(name)
          if (!arr) {
            arr = []
            capture.cpuPhases.set(name, arr)
          }
          arr.push(ms)
        }
        capture.remaining--
        if (capture.remaining <= 0) {
          const done = capture
          capture = null
          done.resolve(
            buildReport(
              done.label,
              done.frameDeltas,
              done.cpuTotals,
              done.cpuPhases,
              done.gpuTotals,
              done.gpuPasses,
            ),
          )
        }
      }
    }

    hud?.refresh(now)
  }

  function buildReport(label, deltas, cpus, phasesMap, gpus, gpuMap) {
    const frame = summarizeSamples(deltas)
    const cpu = summarizeSamples(cpus)
    const gpuSummary = gpus.length ? summarizeSamples(gpus) : null
    const cpuPhases = {}
    for (const [k, arr] of phasesMap) cpuPhases[k] = Number(summarizeSamples(arr).avg.toFixed(3))
    const gpuPasses = {}
    for (const [k, arr] of gpuMap) gpuPasses[k] = Number(summarizeSamples(arr).avg.toFixed(3))
    const dropped16 = deltas.filter((d) => d > 16.67).length
    const dropped33 = deltas.filter((d) => d > 33.34).length
    const gpuName = gpuRendererName || null
    return {
      label,
      quality: hooks.getQuality?.() ?? null,
      world: hooks.getWorld?.() ?? null,
      fps: frame.avg > 0 ? Number((1000 / frame.avg).toFixed(1)) : 0,
      frameMs: {
        avg: Number(frame.avg.toFixed(2)),
        p50: Number(frame.p50.toFixed(2)),
        p95: Number(frame.p95.toFixed(2)),
        p99: Number(frame.p99.toFixed(2)),
        max: Number(frame.max.toFixed(2)),
        samples: frame.count,
        dropped16,
        dropped33,
      },
      cpuMs: {
        avg: Number(cpu.avg.toFixed(2)),
        p95: Number(cpu.p95.toFixed(2)),
        max: Number(cpu.max.toFixed(2)),
      },
      gpuTimerSupported: gpu.supported,
      gpuMs: gpuSummary
        ? {
            avg: Number(gpuSummary.avg.toFixed(2)),
            p95: Number(gpuSummary.p95.toFixed(2)),
            max: Number(gpuSummary.max.toFixed(2)),
            samples: gpuSummary.count,
          }
        : null,
      cpuPhases,
      gpuPasses,
      render: { ...lastRenderInfo },
      gpuName,
    }
  }

  function snapshot(label = 'live') {
    return buildReport(label, frameDeltas, cpuTotals, phaseSamples, gpuTotals, gpuPassSamples)
  }

  function measure({ frames = 120, warmup = 30, label = 'measure' } = {}) {
    if (!active) setActive(true)
    return new Promise((resolve) => {
      capture = {
        label,
        warmup,
        remaining: frames,
        frameDeltas: [],
        cpuTotals: [],
        cpuPhases: new Map(),
        gpuTotals: [],
        gpuPasses: new Map(),
        resolve,
      }
    })
  }

  function showHud() {
    if (typeof document === 'undefined') return
    hud ??= createPerfHud(api)
    hud.setVisible(true)
  }

  function setActive(next) {
    active = !!next
    prevRaf = 0
    if (active) {
      resetStats()
      showHud()
    } else {
      hud?.setVisible(false)
    }
  }

  /** @param {number} n @returns {Promise<void>} */
  const waitFrames = (n) =>
    new Promise((resolve) => {
      let left = n
      const step = () => {
        if (--left <= 0) resolve()
        else requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })

  const api = {
    get active() {
      return active
    },
    setActive,
    setUserTiming(enabled) {
      userTiming = !!enabled
    },
    setGpuPerPass(enabled) {
      gpuPerPass = !!enabled
      resetStats()
    },
    get gpuPerPass() {
      return gpuPerPass
    },
    reset: resetStats,
    snapshot,
    measure,
    async setQuality(name) {
      await hooks.setQuality?.(name)
      await waitFrames(4)
    },
    async setScenario(name) {
      await hooks.setScenario?.(name)
      await waitFrames(6)
    },
    async runSuite({
      presets = ['low', 'medium', 'high', 'ultra'],
      scenarios = [
        'sudelfeld-idle',
        'sudelfeld-climb',
        'sudelfeld-downhill',
        'sudelfeld-risk',
        'sudelfeld-avalanche',
      ],
      frames = 90,
      warmup = 25,
    } = {}) {
      setActive(true)
      const prevQuality = hooks.getQuality?.()
      const results = []
      for (const preset of presets) {
        if (hooks.supportsQuality && !hooks.supportsQuality(preset)) continue
        await api.setQuality(preset)
        for (const scenario of scenarios) {
          await api.setScenario(scenario)
          const report = await measure({ frames, warmup, label: `${preset}:${scenario}` })
          results.push(report)
        }
      }
      if (prevQuality) await api.setQuality(prevQuality)
      return results
    },
    /**
     * @param {object} [opts]
     * @param {string} [opts.preset] quality preset to apply first
     * @param {string} [opts.scenario]
     * @param {number} [opts.frames]
     * @param {number} [opts.warmup]
     */
    async ablate({ preset, scenario = 'sudelfeld-idle', frames = 60, warmup = 15 } = {}) {
      setActive(true)
      if (preset) await api.setQuality(preset)
      await api.setScenario(scenario)
      const out = []
      const run = async (label, fn) => {
        const restore = fn?.()
        await waitFrames(4)
        const rep = await measure({ frames, warmup, label })
        restore?.()
        await waitFrames(2)
        out.push(rep)
      }
      await run('baseline')
      if (hooks.ablateFlags) {
        for (const [name, toggle] of Object.entries(hooks.ablateFlags)) {
          await run('no-' + name, toggle)
        }
      }
      return out
    },
    inspectScene() {
      return hooks.inspectScene?.() || null
    },
  }

  if (initialActive) showHud()
  if (typeof window !== 'undefined') window.__vskitourPerf = api

  return {
    get active() {
      return active
    },
    setActive,
    beginFrame,
    endFrame,
    beginPhase,
    endPhase,
    beginPass,
    endPass,
    beginGpuFrame,
    endGpuFrame,
    recordRenderInfo,
    api,
    dispose() {
      gpu.dispose()
      hud?.dispose()
      hud = null
    },
  }
}
