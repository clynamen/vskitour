// @ts-check
import * as T from 'three'

function tileTemplate(tile, segments, skirtDepth) {
  const side = segments + 1,
    gridVerts = side * side
  const ring = []
  if (skirtDepth > 0) {
    for (let c = 0; c < segments; c++) ring.push(c)
    for (let r = 0; r < segments; r++) ring.push(r * side + segments)
    for (let c = segments; c > 0; c--) ring.push(segments * side + c)
    for (let r = segments; r > 0; r--) ring.push(r * side)
  }
  const totalVerts = gridVerts + ring.length
  const lx = new Float32Array(gridVerts),
    lz = new Float32Array(gridVerts)
  const uvArr = new Float32Array(totalVerts * 2)
  for (let r = 0; r <= segments; r++) {
    const v = r / segments,
      z = (v - 0.5) * tile
    for (let c = 0; c <= segments; c++) {
      const u = c / segments,
        k = r * side + c
      lx[k] = (u - 0.5) * tile
      lz[k] = z
      uvArr[k * 2] = u
      uvArr[k * 2 + 1] = 1 - v
    }
  }
  for (let e = 0; e < ring.length; e++) {
    const top = ring[e],
      bot = gridVerts + e
    uvArr[bot * 2] = uvArr[top * 2]
    uvArr[bot * 2 + 1] = uvArr[top * 2 + 1]
  }
  const gridIdx = new Uint16Array(segments * segments * 6)
  let ptr = 0
  for (let r = 0; r < segments; r++)
    for (let c = 0; c < segments; c++) {
      const a = r * side + c,
        b = a + side,
        d = a + 1,
        e = b + 1
      gridIdx[ptr++] = a
      gridIdx[ptr++] = b
      gridIdx[ptr++] = d
      gridIdx[ptr++] = b
      gridIdx[ptr++] = e
      gridIdx[ptr++] = d
    }
  const gridIndex = new T.Uint16BufferAttribute(gridIdx, 1)
  let fullIndex = gridIndex
  if (skirtDepth > 0) {
    const fullIdx = new Uint16Array(gridIdx.length + ring.length * 6)
    fullIdx.set(gridIdx)
    let p = gridIdx.length
    for (let e = 0; e < ring.length; e++) {
      const next = (e + 1) % ring.length
      const t0 = ring[e],
        t1 = ring[next],
        b0 = gridVerts + e,
        b1 = gridVerts + next
      fullIdx[p++] = t0
      fullIdx[p++] = t1
      fullIdx[p++] = b0
      fullIdx[p++] = t1
      fullIdx[p++] = b1
      fullIdx[p++] = b0
    }
    fullIndex = new T.Uint16BufferAttribute(fullIdx, 1)
  }
  return {
    gridVerts,
    totalVerts,
    lx,
    lz,
    ring,
    skirtDepth,
    uv: new T.Float32BufferAttribute(uvArr, 2),
    gridIndex,
    fullIndex,
  }
}

function tileGeometry(tmpl, sample, cx, cy, cz) {
  const { gridVerts, totalVerts, lx, lz, ring, skirtDepth, uv, gridIndex, fullIndex } = tmpl
  const pos = new Float32Array(totalVerts * 3)
  for (let k = 0; k < gridVerts; k++) {
    const x = lx[k],
      z = lz[k]
    pos[k * 3] = x
    pos[k * 3 + 1] = sample(cx + x, cz + z) - cy
    pos[k * 3 + 2] = z
  }
  for (let e = 0; e < ring.length; e++) {
    const top = ring[e] * 3,
      bot = (gridVerts + e) * 3
    pos[bot] = pos[top]
    pos[bot + 1] = pos[top + 1] - skirtDepth
    pos[bot + 2] = pos[top + 2]
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', uv)
  // Compute surface normals on the grid alone so downward skirts keep the exact
  // edge normal and never introduce shading creases or steep-slope artifacts.
  g.setIndex(gridIndex)
  g.computeVertexNormals()
  if (skirtDepth > 0) {
    const norm = g.attributes.normal.array
    for (let e = 0; e < ring.length; e++) {
      const top = ring[e] * 3,
        bot = (gridVerts + e) * 3
      norm[bot] = norm[top]
      norm[bot + 1] = norm[top + 1]
      norm[bot + 2] = norm[top + 2]
    }
    g.setIndex(fullIndex)
  }
  g.computeBoundingSphere()
  return g
}

export function buildTerrainTiles(tour, surface) {
  const group = new T.Group()
  const { ox, oz, size, spacing, sample } = tour
  const tile = 200,
    segments = tile / spacing
  const lod1Seg = Math.max(4, Math.min(segments, 20))
  const lod2Seg = Math.max(4, Math.min(lod1Seg, 8))
  const templates = [
    { tmpl: tileTemplate(tile, segments, 0), distance: 0, receiveShadow: true },
    { tmpl: tileTemplate(tile, lod1Seg, 2.5), distance: 420, receiveShadow: false },
    { tmpl: tileTemplate(tile, lod2Seg, 4), distance: 1100, receiveShadow: false },
  ]
  const count = size / tile
  for (let i = 0; i < count; i++)
    for (let j = 0; j < count; j++) {
      const cx = (i + 0.5) * tile - ox,
        cz = (j + 0.5) * tile - oz,
        cy = sample(cx, cz)
      const lod = new T.LOD()
      lod.position.set(cx, cy, cz)
      for (const { tmpl, distance, receiveShadow } of templates) {
        const mesh = new T.Mesh(tileGeometry(tmpl, sample, cx, cy, cz), surface)
        mesh.receiveShadow = receiveShadow
        lod.addLevel(mesh, distance)
      }
      group.add(lod)
    }
  return group
}
