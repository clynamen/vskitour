// @ts-check
import * as T from 'three'

// One tree hit by the player: a damped wobble around its base, written back
// into the instance matrix (stems share it, so trunks wobble too). If a
// travel rebuild overwrites the instance mid-wobble, the wobble cancels
// instead of fighting it. A new hit first restores any previous wobble.
export function treeShake() {
  let active = false,
    mesh = null,
    index = 0,
    t = 0,
    strength = 1,
    bx = 0,
    by = 0,
    bz = 0
  const base = new T.Matrix4(),
    last = new T.Matrix4(),
    cur = new T.Matrix4()
  const q = new T.Quaternion(),
    rot = new T.Matrix4(),
    piv = new T.Matrix4(),
    inv = new T.Matrix4(),
    m = new T.Matrix4()
  const axis = new T.Vector3()
  function ownsSlot() {
    mesh.getMatrixAt(index, cur)
    // Match the precision of the float32 instance buffer.
    return last.elements.every((value, i) => Math.fround(value) === cur.elements[i])
  }
  return {
    hit(fir, nx, nz, power) {
      if (active && ownsSlot()) {
        mesh.setMatrixAt(index, base)
        mesh.instanceMatrix.needsUpdate = true
      }
      const e = fir.matrix.elements
      bx = e[12]
      by = e[13]
      bz = e[14]
      const len = Math.hypot(nx, nz) || 1
      // Bend away from the player: axis perpendicular to the impact direction.
      axis.set(-nz / len, 0, nx / len)
      base.copy(fir.matrix)
      mesh = fir.mesh
      index = fir.index
      t = 0
      strength = power
      active = true
      last.copy(base)
    },
    advance(dt) {
      if (!active) return
      t += dt
      if (!ownsSlot()) {
        active = false
        return
      }
      if (t > 1.1) {
        mesh.setMatrixAt(index, base)
        mesh.instanceMatrix.needsUpdate = true
        active = false
        return
      }
      const angle = strength * 0.15 * Math.sin(t * 17) * Math.exp(-t * 3.2)
      q.setFromAxisAngle(axis, angle)
      rot.makeRotationFromQuaternion(q)
      piv
        .makeTranslation(bx, by, bz)
        .multiply(rot)
        .multiply(inv.makeTranslation(-bx, -by, -bz))
      m.copy(base).premultiply(piv)
      mesh.setMatrixAt(index, m)
      last.copy(m)
      mesh.instanceMatrix.needsUpdate = true
    },
  }
}
