// @ts-check
// Screen-space projection of world points through the live camera. Reads
// camera.matrixWorldInverse/projectionMatrix, so it belongs to the render
// layer, not the headless simulation. Moved out of sim/navigation.js in the
// section-3 layering pass; consumers are the HUD gauge (ui/hud-panel.js) and
// the minimap finish marker (ui/minimap.js).
import { Vector3 } from 'three'

// Work in camera space first. Projected depth alone cannot distinguish
// a distant point beyond the far plane from one behind the viewer.
// The scratch Vector3 is allocated per call: finishProjection runs at most a
// few times per frame (HUD gauge + minimap locator), never inside a sampling
// loop, and per-call allocation keeps the function reentrant.
export function finishProjection(camera, x, y, z, width, height) {
  const point = new Vector3()
  point.set(x, y, z).applyMatrix4(camera.matrixWorldInverse)
  const behind = point.z >= 0
  if (behind) {
    // Give a turn-around cue, without mirroring the left/right bearing.
    point.y = -Math.max(0.001, point.z)
  }
  point.z = -Math.max(0.00001, Math.abs(point.z))
  point.applyMatrix4(camera.projectionMatrix)
  const dx = (point.x * width) / 2,
    dy = (-point.y * height) / 2
  if (!behind && Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1)
    return { x: width / 2 + dx, y: height / 2 + dy, angle: null }
  const scale =
    1 /
    Math.max(
      Math.abs(dx) / Math.max(1, width / 2 - 26),
      Math.abs(dy) / Math.max(1, height / 2 - 26),
    )
  return { x: width / 2 + dx * scale, y: height / 2 + dy * scale, angle: Math.atan2(dy, dx) }
}
