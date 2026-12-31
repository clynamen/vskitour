// @ts-check
// GPU wrapping for the headless risk maps built in sim/risk-map.js. The sim
// layer returns raw RGBA pixels plus metadata (no Three.js GPU objects); this
// render-layer module owns the DataTexture concern. The texture shares the
// map's data buffer, so the in-place wind recomputation that updateWind()
// performs shows up once needsUpdate is set. The texture is cached on the map
// object itself, so the same GPU texture is rebound across frames and shared
// by every overlays instance that renders the map.
import { ClampToEdgeWrapping, DataTexture, LinearFilter, RGBAFormat } from 'three'

// Return the GPU texture for a risk map, creating and caching it on first use.
export function riskTexture(map) {
  let texture = map.texture
  if (!texture) {
    texture = new DataTexture(map.data, map.width, map.height, RGBAFormat)
    texture.magFilter = texture.minFilter = LinearFilter
    texture.wrapS = texture.wrapT = ClampToEdgeWrapping
    texture.needsUpdate = true
    map.texture = texture
  }
  return texture
}

// Recompute the wind (R) channel and flag the GPU texture for re-upload.
export function updateRiskWind(map, wind) {
  map.updateWind(wind)
  if (map.texture) map.texture.needsUpdate = true
}

// Release the GPU texture if one was created (maps that were built but never
// rendered have none). Clears the cached reference so a later re-render
// rebuilds a fresh texture instead of reusing a disposed one.
export function disposeRiskTexture(map) {
  if (map.texture) {
    map.texture.dispose()
    map.texture = null
  }
}
