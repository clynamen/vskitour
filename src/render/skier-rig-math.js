// @ts-check
import { up } from './skier-rig.js'

export function span(o, a, b, len) {
  const dir = b.clone().sub(a)
  o.position.copy(a)
  o.scale.y = dir.length() / len
  o.quaternion.setFromUnitVectors(up, dir.normalize())
}

export function joint(a, b, pole, lenA, lenB) {
  const axis = b.clone().sub(a),
    d = axis.length()
  axis.normalize()
  const t = (d * d + lenA * lenA - lenB * lenB) / (2 * d)
  return a
    .clone()
    .addScaledVector(axis, t)
    .addScaledVector(
      pole.projectOnPlane(axis).normalize(),
      Math.sqrt(Math.max(0, lenA * lenA - t * t)),
    )
}
