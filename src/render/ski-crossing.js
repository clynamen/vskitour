// @ts-check
// Rendered-rig ski-crossing detector. Unlike the headless pose-based
// detectSkiCrossing in sim/kickturn.js, this reads the live Three.js Object3D
// world matrices of the two rendered skis from skier.js, so it belongs to the
// render layer. The shared segment-distance math lives in sim/ski-geometry.js.
import { MathUtils, Vector3 } from 'three'
import { SKI_TIP, SKI_TAIL, SKI_WIDTH, segDist2D, segDist3D, skiPart } from '../sim/ski-geometry.js'

const { lerp } = MathUtils

// Debug detector operating directly on the two rendered Three.js ski Object3Ds
// from skier.js, catching blend/lerp/stride-entry collisions as well.
export function detectRigSkiCrossing(leftSki, rightSki, { minClearance = SKI_WIDTH } = {}) {
  leftSki.updateWorldMatrix(true, false)
  rightSki.updateWorldMatrix(true, false)
  const p0 = new Vector3(0, 0.02, SKI_TIP).applyMatrix4(leftSki.matrixWorld)
  const p1 = new Vector3(0, 0.02, SKI_TAIL).applyMatrix4(leftSki.matrixWorld)
  const q0 = new Vector3(0, 0.02, SKI_TIP).applyMatrix4(rightSki.matrixWorld)
  const q1 = new Vector3(0, 0.02, SKI_TAIL).applyMatrix4(rightSki.matrixWorld)
  const { dist3D, sc, tc, ptL, ptR } = segDist3D(p0, p1, q0, q1)
  const dist2D = segDist2D(p0.x, p0.z, p1.x, p1.z, q0.x, q0.z, q1.x, q1.z)
  const sLeft = lerp(SKI_TIP, SKI_TAIL, sc),
    sRight = lerp(SKI_TIP, SKI_TAIL, tc)
  const verticalGap = Math.abs(ptL.y - ptR.y)
  const crossed = dist3D < minClearance
  const partLeft = skiPart(sLeft),
    partRight = skiPart(sRight)
  return {
    crossed,
    dist3D,
    dist2D,
    clearance: dist3D - minClearance,
    verticalGap,
    sLeft,
    sRight,
    partLeft,
    partRight,
    // Translation key ('kick.crossing' | 'kick.clear'), resolved with tr() at
    // the UI edge; same convention as detectSkiCrossing in sim/kickturn.js.
    summary: crossed ? 'kick.crossing' : 'kick.clear',
  }
}
