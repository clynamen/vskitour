// @ts-check
import * as T from 'three'

// Wind gust sway shared by every fir material. Each channel is one uniform
// object referenced by all compiled programs, so the per-frame update in
// frame-loop.js moves every forest (real maps and the tutorial diorama) at once.
// dir is the DOWNWIND XZ vector, matching the sky clouds and minimap badge.
export const treeWind = {
  time: { value: 0 },
  gust: { value: 0 },
  dir: { value: new T.Vector2(0.8, 0.6) },
}

// Random gust envelope: mostly calm, occasional smooth gusts that build
// faster than they ease off. Returns the current gust strength (0..~1.3).
export function gustMachine() {
  let value = 0,
    target = 0,
    timer = 1 + Math.random() * 3
  return (dt) => {
    timer -= dt
    if (timer <= 0) {
      const r = Math.random()
      target = r < 0.5 ? 0 : r < 0.8 ? 0.3 + Math.random() * 0.3 : 0.65 + Math.random() * 0.65
      timer = target > 0 ? 0.7 + Math.random() * 1.5 : 1.8 + Math.random() * 3.2
    }
    value += (target - value) * Math.min(1, dt * (target > value ? 2.4 : 1.2))
    return value
  }
}
