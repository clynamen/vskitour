// @ts-check
// Tree LOD tuning window (Menu → Windows → Tree LOD). Every slider input
// writes the runtime’s tree settings (sanitized against the slider ranges),
// applies the change live to the active world and persists on release. Saved
// values are loaded at boot by lodPreferences in graphics-runtime, before any
// world builds. The window's close button flips the same Windows-menu switch.
import { applyFoliageParams } from '../render/trees/materials.js'
import { $, input$, output$ } from './dom.js'

// Slider id, param key, radii index (-1 for scalars), display scale, unit,
// decimals. HTML range min/max/step live in display units and mirror
// lodRanges in sim/graphics.js (guarded by test/lod.test.js).
/** @type {Array<[string, string, number, number, string, number]>} */
export const SLIDERS = [
  ['lodR0', 'radii', 0, 1, 'm', 0],
  ['lodR1', 'radii', 1, 1, 'm', 0],
  ['lodR2', 'radii', 2, 1, 'm', 0],
  ['lodR3', 'radii', 3, 1, 'm', 0],
  ['lodRejoin', 'rejoin', -1, 100, '%', 0],
  ['lodKeep2', 'keep2', -1, 100, '%', 0],
  ['lodKeep3', 'keep3', -1, 100, '%', 0],
  ['lodWidth3', 'width3', -1, 1, '×', 2],
  ['lodAlpha', 'alpha', -1, 100, '%', 0],
  ['lodTrans', 'translucency', -1, 100, '%', 0],
]

export function bindLodControls({ snow, lodPrefs, onAfterChange }) {
  const lodQuality = lodPrefs.quality
  const read = () => {
    /** @type {{ radii: number[], [key: string]: number | number[] }} */
    const raw = { radii: [] }
    for (const [id, key, index, scale] of SLIDERS) {
      const v = Number(input$(id).value) / scale
      if (key === 'radii') raw.radii[index] = v
      else raw[key] = v
    }
    return raw
  }
  // Push the sanitized params back into every slider and output so the UI
  // always reflects lodQuality (e.g. after radii ordering clamps a neighbor).
  const sync = () => {
    for (const [id, key, index, scale, unit, digits] of SLIDERS) {
      const v = key === 'radii' ? lodQuality.radii[index] : lodQuality[key]
      const shown = String(+(v * scale).toFixed(digits))
      const input = input$(id)
      if (input.value !== shown) input.value = shown
      output$(id + 'Out').textContent = `${shown} ${unit}`
    }
  }
  for (const [id, key] of SLIDERS) {
    const input = input$(id)
    input.addEventListener('input', () => {
      lodPrefs.apply(read())
      sync()
      if (key === 'radii' || key === 'rejoin') snow.invalidateTrees()
      else if (key === 'alpha' || key === 'translucency') applyFoliageParams(lodQuality)
      else snow.refreshTreeGeometry()
      // Geometry regeneration can hitch; don't advance simulation time.
      onAfterChange?.()
    })
    input.addEventListener('change', () => lodPrefs.save())
  }
  // The panel's × button reuses the Windows-menu switch so both stay in sync.
  $('lodClose')?.addEventListener('click', () => $('winLod')?.click())
  sync()
}
