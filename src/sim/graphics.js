// @ts-check
// Indices are also the detail levels used by the snow material.
export const presets = {
  low: { level: 0, ratio: 1, pixels: 950000, samples: 0, glare: 3, shadow: 1024, radius: 4 },
  medium: { level: 1, ratio: 1.25, pixels: 1650000, samples: 2, glare: 4, shadow: 1024, radius: 6 },
  high: { level: 2, ratio: 1.55, pixels: 2350000, samples: 4, glare: 6, shadow: 2048, radius: 9 },
  ultra: { level: 3, ratio: 2, pixels: 8294400, samples: 4, glare: 6, shadow: 4096, radius: 10 },
}

// Gameplay camera projection constants, shared by main.js (boot camera),
// graphics-runtime.js (resize FOV) and world-controller.js (real-map clip
// planes). Studio/lab cameras keep their own framings.
export const CAMERA_FOV = 49
export const CAMERA_FOV_COMPACT_PORTRAIT = 64
export const CAMERA_FOV_COMPACT_LANDSCAPE = 53
export const CAMERA_NEAR = 0.04
export const CAMERA_FAR = 2100
export const CAMERA_NEAR_REAL = 0.12
export const CAMERA_FAR_REAL = 95000

const key = 'vskitour.quality'
const legacyKey = 'vtour.quality'
export function preferences(browser) {
  // A small desktop window can have the phone layout. Only use the
  // primary input to seed the preference, never to change it on resize.
  const initial = browser.matchMedia('(pointer:coarse)').matches ? 'medium' : 'high'
  let choice = initial
  try {
    for (const storageKey of [key, legacyKey]) {
      const saved = browser.localStorage.getItem(storageKey)
      if (Object.hasOwn(presets, saved)) {
        choice = saved
        break
      }
    }
  } catch {
    // Storage may be unavailable (private browsing); the initial default applies.
  }
  return {
    initial,
    get choice() {
      return choice
    },
    save(name) {
      if (!Object.hasOwn(presets, name)) return
      choice = name
      try {
        browser.localStorage.setItem(key, name)
        browser.localStorage.removeItem(legacyKey)
      } catch {
        // Persistence is best-effort; the choice still applies for the session.
      }
    },
  }
}

export function pixelRatio(profile, width, height, dpr, limit) {
  return Math.min(
    dpr,
    profile.ratio,
    Math.sqrt(profile.pixels / (width * height)),
    limit / Math.max(width, height),
  )
}

// --- Tree LOD tuning -------------------------------------------------------
// Switch radii (m), transition hysteresis, distant geometry density and the
// foliage shading scales are mutable at runtime: the Settings → Graphics
// sliders write through the runtime preferences and persist via lodPreferences. Render
// modules read lodQuality when building geometry/materials and on every
// tree-batch rebuild, so changes apply live and to worlds built later.
export const lodRanges = {
  radii: { min: [15, 40, 100, 300], max: [45, 100, 250, 600], step: [1, 5, 5, 10] },
  rejoin: { min: 0.7, max: 1, step: 0.01 },
  // Density ranges start where the two-branch-per-whorl floor stops
  // dominating, so most of the slider travel changes the crown visibly.
  keep2: { min: 0.2, max: 0.45, step: 0.01 },
  keep3: { min: 0.25, max: 0.5, step: 0.01 },
  width3: { min: 1.2, max: 1.7, step: 0.01 },
  alpha: { min: 0.75, max: 1.25, step: 0.01 },
  translucency: { min: 0.5, max: 1.5, step: 0.01 },
}

export const lodDefaults = Object.freeze({
  radii: Object.freeze([30, 65, 165, 480]),
  rejoin: 0.85,
  keep2: 0.24,
  keep3: 0.3,
  width3: 1.42,
  alpha: 1,
  translucency: 1,
})

const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
const scalars = ['rejoin', 'keep2', 'keep3', 'width3', 'alpha', 'translucency']

// Clamp every param into its slider range and keep the four radii ordered
// with minimum gaps so the detail bands can never overlap or invert. The
// ranges guarantee the gaps stay satisfiable inside the maximum radii.
export function sanitizeLod(raw) {
  const out = { ...lodDefaults, radii: [...lodDefaults.radii] }
  if (!raw || typeof raw !== 'object') return out
  const radii = Array.isArray(raw.radii) ? raw.radii : []
  for (let i = 0; i < 4; i++) {
    const v = Number(radii[i])
    if (Number.isFinite(v)) out.radii[i] = clamp(v, lodRanges.radii.min[i], lodRanges.radii.max[i])
  }
  const gaps = [0, 10, 20, 50]
  for (let i = 1; i < 4; i++)
    out.radii[i] = clamp(
      Math.max(out.radii[i], out.radii[i - 1] + gaps[i]),
      lodRanges.radii.min[i],
      lodRanges.radii.max[i],
    )
  for (const key of scalars) {
    const v = Number(raw[key])
    if (Number.isFinite(v)) out[key] = clamp(v, lodRanges[key].min, lodRanges[key].max)
  }
  return out
}

const lodKey = 'vskitour.lod'

// Create independent tuning for one graphics runtime before it builds any worlds.
export function lodPreferences(browser) {
  let stored = null
  try {
    const saved = browser.localStorage.getItem(lodKey)
    if (saved) {
      try {
        stored = JSON.parse(saved)
      } catch (error) {
        // Stored state that fails to parse means a corrupt or stale entry —
        // log it; sanitizeLod below still falls back to the defaults.
        console.warn('bad_stored_state', lodKey, error)
      }
    }
  } catch {
    // Storage may be unavailable (private browsing); the defaults apply.
  }
  // Cached worlds retain this reference across slider edits.
  const quality = sanitizeLod(stored)
  return {
    quality,
    apply(raw) {
      const clean = sanitizeLod(raw)
      for (let i = 0; i < 4; i++) quality.radii[i] = clean.radii[i]
      for (const key of scalars) quality[key] = clean[key]
    },
    save() {
      try {
        browser.localStorage.setItem(lodKey, JSON.stringify(quality))
      } catch {
        // Persistence is best-effort (quota or private browsing); the tuning
        // still applies for the session.
      }
    },
  }
}
