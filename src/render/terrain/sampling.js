// @ts-check
// Match the diagonal of the two rendered triangles in each PlaneGeometry cell.
export function meshHeight(mesh, x, z) {
  const { width, height, widthSegments: w, heightSegments: h } = mesh.geometry.parameters
  const u = ((x - mesh.position.x + width / 2) * w) / width,
    v = ((z - mesh.position.z + height / 2) * h) / height
  if (u < 0 || v < 0 || u > w || v > h) return -Infinity
  const i = Math.min(w - 1, Math.floor(u)),
    j = Math.min(h - 1, Math.floor(v))
  const a = u - i,
    b = v - j,
    k = j * (w + 1) + i,
    p = mesh.geometry.attributes.position
  return (
    mesh.position.y +
    (a + b <= 1
      ? p.getY(k) * (1 - a - b) + p.getY(k + 1) * a + p.getY(k + w + 1) * b
      : p.getY(k + w + 2) * (a + b - 1) + p.getY(k + 1) * (1 - b) + p.getY(k + w + 1) * (1 - a))
  )
}

export function backdropHeight(backdrop, x, z, N, R) {
  const geo = backdrop.geometry
  const a = x - backdrop.position.x,
    b = z - backdrop.position.z
  const radius = Math.hypot(a, b)
  if (radius < 1 || radius > 1111) return -Infinity
  // Locate the sector of the radial backdrop without raycasting its
  // entire mesh. Interpolate within the ring's two triangles.
  const sector = ((Math.atan2(a, -b) / (2 * Math.PI) + 1) * N) % N
  const i = Math.floor(sector),
    angle = (2 * Math.PI) / N
  const left = (radius * Math.sin((i + 1 - sector) * angle)) / Math.sin(angle)
  const right = (radius * Math.sin((sector - i) * angle)) / Math.sin(angle)
  const r = left + right
  const j = Math.min(R - 1, Math.floor(R * (Math.max(0, r - 1) / 1110) ** (1 / 2.32)))
  const lo = 1 + 1110 * (j / R) ** 2.32,
    hi = 1 + 1110 * ((j + 1) / R) ** 2.32
  const t = (r - lo) / (hi - lo),
    k = j * N + i,
    l = j * N + ((i + 1) % N)
  const p = geo.attributes.position
  const y =
    right <= lo * (1 - t)
      ? p.getY(k) * (1 - t - right / lo) + (p.getY(l) * right) / lo + p.getY(k + N) * t
      : p.getY(l) * (1 - t) + (p.getY(k + N) * left) / hi + p.getY(l + N) * (t - left / hi)
  return y + backdrop.position.y
}
