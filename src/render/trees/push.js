// @ts-check
import * as T from 'three'

// Branch push springs: a small pool of underdamped springs, one per tree the
// player is brushing through. The crown vertex shader (addSway in
// materials.js) bends the contact-side whorl band by the per-instance
// pushData attribute this pool writes: xy = world shove direction, z = bend
// amount in local units (negative while swinging back), w = contact height.
//
// Range gating lives in the caller (tour-collisions.js): touches only ever
// start inside the canopy broad-phase, and beginFrame() clears every contact
// each frame, so a tree the player left behind springs back freely. Active
// springs integrate to rest (bounded) so skiing away mid-wobble never pops,
// and a travel rebuild that reassigns the instance slot cancels the push
// instead of fighting it (the same ownsSlot pattern as treeShake).

// ~1.5 Hz with damping ratio ~0.26: two or three visible overshoots that
// settle in about a second — the elastic feel.
const STIFFNESS = 90
const DAMPING = 5
const MAX_BEND = 0.12
const REST_X = 0.0004
const REST_V = 0.004
const POOL_SIZE = 8
const MAX_DT = 0.05

// Per-instance branch push data: one vec4 per instance, all zero = no bend.
// Crown geometries carry a live attribute written by the pool; every other
// geometry sharing the sway programs carries a zero-filled one, so no draw
// relies on default attribute state.
export function pushDataAttribute(capacity) {
  return new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(
    T.DynamicDrawUsage,
  )
}

export function branchPushes() {
  const pool = Array.from({ length: POOL_SIZE }, () => ({
    active: false,
    contact: false,
    wasContact: false,
    mesh: null,
    index: 0,
    attr: null,
    dirX: 0,
    dirZ: 0,
    contactY: 0,
    target: 0,
    x: 0,
    v: 0,
    base: new T.Matrix4(),
    cur: new T.Matrix4(),
  }))
  let cursor = 0
  // Attribute slots written since the last flush, grouped per attribute.
  const ranges = new Map()
  function mark(attr, index) {
    let list = ranges.get(attr)
    if (!list) ranges.set(attr, (list = []))
    list.push(index)
  }
  function write(p, bend) {
    p.attr.setXYZW(p.index, p.dirX, p.dirZ, bend, p.contactY)
    mark(p.attr, p.index)
  }
  function release(p) {
    p.attr.setXYZW(p.index, 0, 0, 0, 0)
    mark(p.attr, p.index)
    p.active = false
    p.contact = false
    p.mesh = null
    p.attr = null
  }
  function ownsSlot(p) {
    p.mesh.getMatrixAt(p.index, p.cur)
    // Match the precision of the float32 instance buffer.
    return p.base.elements.every((value, i) => Math.fround(value) === p.cur.elements[i])
  }
  return {
    // Capture the previous frame's contact state, then clear every flag;
    // detection re-marks the trees still in range.
    beginFrame() {
      for (const p of pool) {
        p.wasContact = p.contact
        p.contact = false
      }
    },
    // Mark a nearbyFirs entry as brushed: shove direction (world XZ, from the
    // skier toward the trunk), contact height (local 0..1) and target bend.
    // Returns true on the leading edge of a contact (new slot or returning
    // after a gap), false while a contact continues — one-shot effects like
    // snow shed key off that edge.
    touch(tree, dirX, dirZ, contactY, target) {
      const attr = tree.mesh.geometry.getAttribute('pushData')
      if (!attr) return
      let p = null
      for (const q of pool) {
        if (q.active && q.mesh === tree.mesh && q.index === tree.index) {
          p = q
          break
        }
      }
      if (!p) {
        p = pool[cursor]
        cursor = (cursor + 1) % pool.length
        if (p.active) release(p)
        p.active = true
        p.mesh = tree.mesh
        p.index = tree.index
        p.attr = attr
        p.base.copy(tree.matrix)
        p.x = 0
        p.v = 0
        p.wasContact = false
      }
      const fresh = !p.wasContact
      const len = Math.hypot(dirX, dirZ) || 1
      p.dirX = dirX / len
      p.dirZ = dirZ / len
      p.contactY = contactY
      p.target = target
      p.contact = true
      return fresh
    },
    advance(dt) {
      const step = Math.min(Math.max(dt, 0), MAX_DT)
      for (const p of pool) {
        if (!p.active) continue
        // A travel rebuild may have reassigned the instance slot mid-push.
        if (!ownsSlot(p)) {
          release(p)
          continue
        }
        if (step > 0) {
          // One spring for both phases: pulled toward the contact target
          // while brushed, toward rest once free. Underdamped, so the release
          // overshoots and oscillates — the elastic feel.
          const goal = p.contact ? p.target : 0
          p.v += ((goal - p.x) * STIFFNESS - DAMPING * p.v) * step
          p.x += p.v * step
          if (p.x > MAX_BEND) {
            p.x = MAX_BEND
            p.v = 0
          } else if (p.x < -MAX_BEND) {
            p.x = -MAX_BEND
            p.v = 0
          }
          if (!p.contact && Math.abs(p.x) < REST_X && Math.abs(p.v) < REST_V) {
            release(p)
            continue
          }
        }
        write(p, p.x)
      }
      for (const [attr, indices] of ranges) {
        attr.clearUpdateRanges()
        for (const index of indices) attr.addUpdateRange(index * 4, 4)
        attr.needsUpdate = true
      }
      ranges.clear()
    },
  }
}
