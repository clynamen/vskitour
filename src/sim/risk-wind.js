// @ts-check
const SQRT1_2 = Math.SQRT1_2

// Wind direction is named by where it blows FROM; vector points DOWNWIND in XZ
// (+X east, +Z south, -Z north). NW keeps the original (+0.8, +0.6) axis.
export const windDirections = {
  N: [0, 1],
  NE: [-SQRT1_2, SQRT1_2],
  E: [-1, 0],
  SE: [-SQRT1_2, -SQRT1_2],
  S: [0, -1],
  SW: [SQRT1_2, -SQRT1_2],
  W: [1, 0],
  NW: [0.8, 0.6],
}
export const defaultWind = windDirections.NW

export function normalizeWind(wind) {
  if (typeof wind === 'string' && windDirections[wind]) return windDirections[wind]
  if (Array.isArray(wind) && wind.length >= 2) {
    const len = Math.hypot(wind[0], wind[1])
    if (len > 1e-6) return [wind[0] / len, wind[1] / len]
  }
  return defaultWind
}
