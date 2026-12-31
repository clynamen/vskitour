// Shared procedural primitives for the skier and its detachable equipment.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export const V = (...v) => new T.Vector3(...v),
  up = V(0, 1, 0),
  right = V(1, 0, 0)

export function add(parent, obj, x = 0, y = 0, z = 0) {
  parent.add(obj)
  obj.position.set(x, y, z)
  obj.castShadow = obj.receiveShadow = true
  return obj
}

export const group = (p, ...args) => add(p, new T.Group(), ...args)

export function part(p, g, spec, ...args) {
  const m = add(p, new T.Mesh(g, null), ...args)
  m.userData.spec = spec
  return m
}

const sphereLg = new T.SphereGeometry(1, 40, 28)
const sphereMd = new T.SphereGeometry(1, 14, 10)
const sphereSm = new T.SphereGeometry(1, 10, 6)
export const sharedGeometries = new Set([sphereLg, sphereMd, sphereSm])

export function oval(p, spec, x, y, z, w, h, d) {
  const maxDim = Math.max(w, h, d)
  const g = maxDim >= 0.1 ? sphereLg : maxDim >= 0.05 ? sphereMd : sphereSm
  const o = part(p, g, spec, x, y, z)
  o.scale.set(w, h, d)
  return o
}

export function box(p, spec, x, y, z, w, h, d, r = 0.004) {
  let g
  if (r >= 0.015) g = new RoundedBoxGeometry(w, h, d, 2, r)
  else if (Math.max(w, h, d) >= 0.06 && Math.min(w, h, d) > 0.012)
    g = new RoundedBoxGeometry(w, h, d, 1, r)
  else g = new T.BoxGeometry(w, h, d)
  return part(p, g, spec, x, y, z)
}

export function line(p, spec, r, ...pts) {
  const segs = r <= 0.005 ? pts.length * 4 : pts.length * 5
  const radial = r <= 0.005 ? 5 : 6
  return part(
    p,
    new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((a) => V(...a))), segs, r, radial, false),
    spec,
  )
}
