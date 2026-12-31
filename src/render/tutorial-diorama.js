import * as T from 'three'
import { fir, firMaterial, firBarkMaterial } from './real.js'

export function dioramaProps(tour, baseY, lodQuality = undefined) {
  const group = new T.Group()
  const mat = firMaterial(false, false, null, lodQuality)
  const dummy = new T.Object3D()
  const byVariant = [[], [], []]
  for (const t of tour.trees) byVariant[t.variant].push(t)
  for (let v = 0; v < 3; v++) {
    const list = byVariant[v]
    if (!list.length) continue
    const mesh = new T.InstancedMesh(fir(v, 2, lodQuality), mat, list.length)
    mesh.castShadow = mesh.receiveShadow = true
    list.forEach((t, i) => {
      const y = tour.sample(t.x, t.z) - baseY
      dummy.position.set(t.x, y - 0.25, t.z)
      dummy.rotation.set(0, t.rotation, 0)
      dummy.scale.setScalar(t.h)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    group.add(mesh)
  }
  if (tour.trees.length) {
    const trunkGeo = new T.CylinderGeometry(0.045, 0.12, 1, 7).translate(0, 0.5, 0)
    const trunks = new T.InstancedMesh(trunkGeo, firBarkMaterial(), tour.trees.length)
    tour.trees.forEach((t, i) => {
      const y = tour.sample(t.x, t.z) - baseY
      dummy.position.set(t.x, y - 0.3, t.z)
      dummy.rotation.set(0, t.rotation, 0)
      dummy.scale.set(t.h * 0.16, t.h * 0.45, t.h * 0.16)
      dummy.updateMatrix()
      trunks.setMatrixAt(i, dummy.matrix)
    })
    trunks.instanceMatrix.needsUpdate = true
    group.add(trunks)
  }
  const [p0, p1] = tour.pisteLine
  const dx = p1[0] - p0[0],
    dz = p1[1] - p0[1],
    len = Math.hypot(dx, dz)
  const nx = -dz / len,
    nz = dx / len
  const poleGeo = new T.CylinderGeometry(0.08, 0.08, 2.2, 6).translate(0, 1.1, 0)
  const poleMat = new T.MeshStandardMaterial({ color: 0x2b8be6, roughness: 0.5 })
  const poles = []
  for (let t = 0.05; t <= 0.95; t += 0.18)
    for (const side of [-1, 1]) {
      poles.push([p0[0] + dx * t + nx * side * 9.5, p0[1] + dz * t + nz * side * 9.5])
    }
  const poleMesh = new T.InstancedMesh(poleGeo, poleMat, poles.length)
  poles.forEach(([x, z], i) => {
    dummy.position.set(x, tour.sample(x, z) - baseY - 0.1, z)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    poleMesh.setMatrixAt(i, dummy.matrix)
  })
  poleMesh.instanceMatrix.needsUpdate = true
  group.add(poleMesh)
  // The bark material is shared with the main world. Everything else here
  // belongs to this diorama, including the atlas built by firMaterial(false).
  group.dispose = () => {
    for (const mesh of group.children) {
      mesh.dispose()
      mesh.geometry.dispose()
    }
    mat.map.dispose()
    mat.normalMap?.dispose()
    mat.dispose()
    poleMat.dispose()
  }
  return group
}

export function makeRing(tour, baseY, x, z, radius, color) {
  const segs = 48,
    pts = []
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2
    const rx = x + Math.cos(a) * radius,
      rz = z + Math.sin(a) * radius
    pts.push(new T.Vector3(rx, tour.sample(rx, rz) - baseY + 0.32, rz))
  }
  const geo = new T.BufferGeometry().setFromPoints(pts)
  const mat = new T.LineBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false })
  const line = new T.Line(geo, mat)
  line.renderOrder = 10
  return line
}

// A section through the snow, aligned to the local gradient or its perpendicular.
// Draw a dark outline first so the arrows read on snow and on either palette.
export function makeSlopeArrow(tour, baseY, x, z, radius, color, axis) {
  const { dx, dz } = tour.slope(x, z)
  const across = axis === 'across'
  const dir = (across ? new T.Vector2(dz, -dx) : new T.Vector2(-dx, -dz)).normalize()
  const positions = []
  const colors = []
  function point(distance, side, tint) {
    const px = x + dir.x * distance - dir.y * side
    const pz = z + dir.y * distance + dir.x * side
    positions.push(px, tour.sample(px, pz) - baseY + 0.45, pz)
    colors.push(tint.r, tint.g, tint.b)
  }
  function arrow(tint, inset) {
    const end = radius - 4
    const start = across ? -end : -3 + inset
    const width = 0.95 - inset
    // Sample along the shaft so it follows the curvature as the camera orbits.
    for (let a = start; a < end; a += 1) {
      const b = Math.min(end, a + 1)
      point(a, -width, tint)
      point(a, width, tint)
      point(b, width, tint)
      point(b, width, tint)
      point(b, -width, tint)
      point(a, -width, tint)
    }
    for (const sign of across ? [-1, 1] : [1]) {
      point(sign * end, -3 + 2 * inset, tint)
      point(sign * end, 3 - 2 * inset, tint)
      point(sign * (radius - 2 * inset), 0, tint)
    }
  }
  arrow(new T.Color(0x102039), 0)
  arrow(new T.Color(color), 0.4)
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  const mat = new T.MeshBasicMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    transparent: true,
    forceSinglePass: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const mesh = new T.Mesh(geo, mat)
  mesh.renderOrder = 9
  return mesh
}

export function makeForcePlunger() {
  const g = new T.Group()
  const mat = new T.MeshStandardMaterial({
    color: 0xffb85c,
    emissive: 0x662800,
    emissiveIntensity: 0.45,
    roughness: 0.35,
  })
  const shaft = new T.Mesh(new T.CylinderGeometry(0.38, 0.38, 5.5, 12).translate(0, 5.2, 0), mat)
  const tip = new T.Mesh(
    new T.ConeGeometry(1.15, 2.6, 14).rotateX(Math.PI).translate(0, 1.3, 0),
    mat,
  )
  g.add(shaft, tip)
  return {
    group: g,
    mat,
    dispose() {
      shaft.geometry.dispose()
      tip.geometry.dispose()
      mat.dispose()
    },
  }
}
