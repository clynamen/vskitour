// @ts-check
import { createDebugState } from '../sim/debug-state.js'
// WebGL renderer setup, HDR/Ultra capability detection, quality preset switching,
// viewport resizing, and one-shot shader/target validation with safe fallback.
import * as T from 'three'
import { cameraLens, supportsLens } from '../render/lens.js'
import {
  CAMERA_FOV,
  CAMERA_FOV_COMPACT_LANDSCAPE,
  CAMERA_FOV_COMPACT_PORTRAIT,
  lodPreferences,
  preferences,
  presets,
  pixelRatio,
} from '../sim/graphics.js'
import { t as tr } from '../i18n/i18n.js'
import { $ } from './dom.js'

export function createGraphicsRuntime({ camera, compact }) {
  const raw = new URLSearchParams(location.search).has('raw')
  let renderer = new T.WebGLRenderer({ antialias: raw, powerPreference: 'high-performance' })
  if (!raw && !supportsLens(renderer)) {
    renderer.dispose()
    renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  }
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  document.body.prepend(renderer.domElement)

  const preference = preferences(window)
  // Load persisted tree-LOD tuning before any world builds so the first
  // forest already reflects the saved sliders.
  const lodPrefs = lodPreferences(window)
  const quality = /** @type {HTMLSelectElement} */ ($('quality')),
    qualityNotice = $('qualityNotice')
  const gl = renderer.getContext()
  const renderLimit = Math.min(
    renderer.capabilities.maxTextureSize,
    gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
  )
  const hdr = !raw && supportsLens(renderer)
  const ultraSupported = renderLimit >= presets.ultra.shadow && (raw || hdr)
  const ultra = /** @type {HTMLOptionElement} */ (quality.querySelector('[value=ultra]'))
  ultra.disabled = !ultraSupported

  let activeQuality = preference.choice
  let lens = null
  let resized = false

  function graphicsNotice(message = '') {
    qualityNotice.textContent = message
    qualityNotice.hidden = !message
  }
  if (activeQuality === 'ultra' && !ultraSupported) {
    activeQuality = preference.initial
    graphicsNotice(
      tr('quality.cannotUltra', {
        quality: activeQuality === 'high' ? tr('quality.high') : tr('quality.medium'),
      }),
    )
  }
  quality.value = activeQuality

  const recovery = $('loadDefault')
  recovery.hidden = activeQuality !== 'ultra'
  recovery.onclick = () => {
    preference.save(preference.initial)
    location.reload()
  }

  function resize() {
    resized = true
    const w = document.documentElement.clientWidth || innerWidth
    const h = document.documentElement.clientHeight || innerHeight
    camera.aspect = w / h
    camera.fov = compact.matches
      ? camera.aspect < 1
        ? CAMERA_FOV_COMPACT_PORTRAIT
        : CAMERA_FOV_COMPACT_LANDSCAPE
      : CAMERA_FOV
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(
      pixelRatio(presets[activeQuality], w, h, window.devicePixelRatio, renderLimit),
    )
    renderer.setSize(w, h, false)
  }
  window.addEventListener('resize', resize)

  let boundScene = null,
    boundSnow = null,
    boundPerf = null
  // Long-lived views always use the current preset, even after a fallback.
  function present(scene, camera) {
    if (lens?.enabled) lens.render(scene, camera)
    else renderer.render(scene, camera)
  }

  function configure(name, scene = boundScene, snow = boundSnow, perf = boundPerf) {
    boundScene = scene
    boundSnow = snow
    boundPerf = perf
    const profile = presets[name]
    lens?.dispose()
    lens = null
    activeQuality = name
    quality.value = name
    resize()
    lens = hdr ? cameraLens(renderer, profile, scene, snow, perf) : null
    snow.quality(profile, hdr)
  }

  // Validate a new set of GPU targets once. Avoid a synchronous read on
  // ordinary frames. Reuse the current world, including tracks and deposits.
  function checkGraphics(draw) {
    let failed = false
    const previous = renderer.debug.onShaderError
    renderer.debug.onShaderError = (ctx, program) => {
      failed = true
      console.error(
        'Graphics shader failed',
        ctx.getProgramInfoLog(program),
        ctx.getAttachedShaders(program).map((s) => ctx.getShaderInfoLog(s)),
      )
    }
    try {
      draw()
      const error = gl.getError()
      if (failed || error !== gl.NO_ERROR || gl.isContextLost())
        throw Error('Graphics preset initialization failed')
    } finally {
      renderer.debug.onShaderError = previous
    }
  }

  function restoreGraphics(name, error) {
    console.warn('Unable to apply graphics quality', error)
    configure(name)
    graphicsNotice(tr('quality.cannotApply', { quality: quality.selectedOptions[0].textContent }))
  }

  function validateInitial(draw) {
    try {
      checkGraphics(draw)
    } catch (error) {
      if (activeQuality !== 'ultra' || gl.isContextLost()) throw error
      restoreGraphics(preference.initial, error)
      checkGraphics(draw)
      preference.save(activeQuality)
    }
  }

  function supportsQuality(name) {
    return Object.hasOwn(presets, name) && (name !== 'ultra' || ultraSupported)
  }

  function applyQuality(next, getCamera, onAfterChange) {
    const before = activeQuality
    if (!supportsQuality(next)) {
      quality.value = before
      return
    }
    try {
      configure(next)
      checkGraphics(() => present(boundScene, getCamera()))
      preference.save(next)
      graphicsNotice()
    } catch (error) {
      restoreGraphics(before, error)
    } finally {
      // Shader compilation time isn't elapsed simulation time.
      onAfterChange?.()
      quality.blur()
    }
  }

  function bindQualityControl({ getCamera, onAfterChange }) {
    quality.onchange = () => applyQuality(quality.value, getCamera, onAfterChange)
  }

  function setQuality(name) {
    if (!supportsQuality(name) || name === activeQuality) return
    quality.value = name
    quality.onchange?.(new Event('change'))
  }

  return {
    renderer,
    domElement: renderer.domElement,
    present,
    resize,
    configure,
    validateInitial,
    bindQualityControl,
    supportsQuality,
    setQuality,
    lodPrefs,
    debugState: createDebugState(),
    get activeQuality() {
      return activeQuality
    },
    get profile() {
      return presets[activeQuality]
    },
    get lens() {
      return lens
    },
    get resized() {
      return resized
    },
    clearResized() {
      resized = false
    },
  }
}
