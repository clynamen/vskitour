// @ts-check
import * as T from 'three'
import { detectRigSkiCrossing } from './ski-crossing.js'
import { debugDefaults } from '../sim/debug-state.js'
import { V, up } from './skier-rig.js'

// Probe points and terrain scratch belong to this rig. The caller owns stroke history.
export function createSkierContacts(
  { base, sides, hat, head, body, bag },
  last,
  debugState = debugDefaults,
) {
  const contacts = {}
  // The moving scene origin follows the undisturbed surface. Only lift
  // a standing skier with the pile, keeping a fallen body on its bed.
  contacts.support = (height) => {
    base.position.y += height
  }
  contacts.skiCrossing = (opts) => {
    base.updateMatrixWorld(true)
    return detectRigSkiCrossing(sides[0].ski, sides[1].ski, opts)
  }
  const probes = []
  function probe(part, x, y, z, radius, upper = false) {
    probes.push({ part, local: V(x, y, z), point: V(), radius, upper })
  }
  // Upper body probes (head, chest, backpack): burial of these is critical.
  probe(hat, 0, 0, 0, 0.14, true)
  probe(head, 0, 0.075, -0.04, 0.135, true)
  probe(body, 0, 0.3, 0, 0.18, true)
  probe(body, 0, 0, 0, 0.16)
  probe(bag, 0, 0.28, 0.05, 0.16, true)
  for (const side of sides) {
    probe(side.hand, 0, 0, 0, 0.075)
    probe(side.kneecap, 0, 0, 0, 0.08)
    probe(side.boot, 0, 0.12, 0.17, 0.13)
  }
  contacts.probes = () => {
    base.updateMatrixWorld(true)
    return probes.map(({ part, local, point, radius, upper }) => {
      point.copy(local).applyMatrix4(part.matrixWorld)
      point.y += radius
      point.upper = upper
      return point
    })
  }
  // Refit planted skis after the frame's travel. On a bank the slope
  // under each foot can differ from the slope at the pelvis.
  const vertical = V(),
    rotation = new T.Quaternion()
  contacts.settle = (height) => {
    vertical.copy(up).applyQuaternion(rotation.copy(base.quaternion).invert())
    for (const { ski, airborne } of sides) {
      if (airborne) continue
      ski.updateWorldMatrix(true, false)
      const m = ski.matrixWorld.elements
      const x = m[12],
        z = m[14],
        dx = 0.6 * m[8],
        dz = 0.6 * m[10]
      const tilt = (height(x + dx, z + dz) - height(x - dx, z - dz)) / 1.2
      const edge = Math.abs(m[1])
      const correction = height(x, z) - m[13] - debugState.skiSink + 0.018 * edge
      ski.position.addScaledVector(vertical, T.MathUtils.clamp(correction, -0.085, 0.085))
      ski.rotateX(T.MathUtils.clamp((m[9] - tilt) * m[5], -0.115, 0.115))
    }
  }
  contacts.contacts = (out, height) => {
    for (let i = 0; i < 2; i++) {
      const { ski, airborne } = sides[i]
      if (airborne) {
        out[i].set(0, 0, 0, 0)
        continue
      }
      ski.updateWorldMatrix(true, false)
      const m = ski.matrixWorld.elements
      const above = m[13] - height(m[12], m[14])
      const weight = 1 - T.MathUtils.smoothstep(above, 0.035, 0.23)
      const factor = weight / Math.max(0.1, Math.hypot(m[8], m[10]))
      out[i].set(m[12], m[14], -m[8] * factor, -m[10] * factor)
    }
  }
  contacts.trace = (tracks, offset, pressure, height, support = 0) => {
    for (let i = 0; i < sides.length; i++) {
      // The pole origin is its tip. A lifted ski can still have a bracing pole.
      if (height) {
        const { pole } = sides[i]
        pole.updateWorldMatrix(true, false)
        const m = pole.matrixWorld.elements
        const grounded = !last.state.jump?.height && m[13] + support <= height(m[12], m[14]) + 0.01
        tracks.pole(i, m[12] - offset.x, m[14] - offset.y, grounded)
      }
      if (sides[i].airborne) {
        tracks.interrupt(i)
        continue
      }
      const { ski } = sides[i]
      ski.updateWorldMatrix(true, false)
      const m = ski.matrixWorld.elements
      // Local -Z points towards the ski tip. Retain horizontal projection on banks.
      tracks.imprint(i, m[12] - offset.x, m[14] - offset.y, -m[8], -m[10], 0.05 + 0.035 * pressure)
    }
  }
  return contacts
}
