// @ts-check
import { MathUtils } from 'three'

export function descentTarget(run, target) {
  const { pitch, angle, edge, pressure } = run
  const cross = Math.sin(pitch) * Math.sin(angle)
  const flex = 0.09 * pressure + 0.068 * Math.abs(edge) + (run.tuck ? 0.09 : 0)
  target.cross = cross
  target.flex = flex
}

export function kickTurnTarget(turn, target) {
  const { from, transfer, grade } = turn
  // Keep the pelvis centered over the actual supporting ski(s) and follow
  // the snow elevation underneath it so the skier stays upright throughout.
  const firstLeg = turn.leg(-from),
    secondLeg = turn.leg(from)
  // Keep a grounded floor under the phase weights: when the weighted ski
  // lifts, its share glides onto the planted ski instead of zeroing the
  // sum and snapping the pelvis toward the frame origin.
  const wFirst = (1 - firstLeg.lift) * (transfer + 0.2),
    wSecond = (1 - secondLeg.lift) * (1.2 - transfer)
  const wSum = wFirst + wSecond || 1
  const midX = (firstLeg.x + secondLeg.x) * 0.5,
    midZ = (firstLeg.z + secondLeg.z) * 0.5
  const supX = (firstLeg.x * wFirst + secondLeg.x * wSecond) / wSum
  const supZ = (firstLeg.z * wFirst + secondLeg.z * wSecond) / wSum
  const oneUp = Math.max(firstLeg.lift, secondLeg.lift)
  const px = MathUtils.lerp(midX, supX, 0.22 + 0.63 * oneUp)
  const pz = MathUtils.lerp(midZ, supZ, 0.22 + 0.63 * oneUp)
  const py = -0.65 * grade * pz + (0.9 - 0.055 * grade - 0.02 * Math.sin(Math.PI * transfer))
  target.x = px
  target.y = py
  target.z = pz
}
