// @ts-check
// Optional Buried Search learning aids: a 2D strength gradient draped over the
// settled snow with projected field curves, 2D isolines of equal estimated
// range (carrying the antenna distortion), and 3D flux lines traced through
// the near field. Geometry is built in absolute world coordinates on demand
// and re-anchored each frame by shifting one group, so orbiting or skiing
// keeps the overlay glued to the terrain. 'off' builds nothing and draws
// nothing. All views share one strength→colour scale.
import * as T from 'three'
import { contourLevels } from '../sim/lvs-isolines.js'
import { estimatedRange, fieldStrength, fieldVector } from '../sim/lvs.js'

const { clamp } = T.MathUtils

// Strength→colour: map the estimated range (inverse cube root of strength)
// onto a cool→warm ramp. Strong (near) reads warm and opaque, weak (far) cool
// and faint. Shared by the 2D gradient and the 3D flux lines. Returns the
// normalised 0..1 strength and writes the colour into `out`.
const FAR_RANGE = 22
function strengthColor(strength, out, farRange = FAR_RANGE) {
  const range = strength > 1e-12 ? Math.cbrt(1 / strength) : Infinity
  const t = clamp(1 - range / farRange, 0, 1)
  // cool teal → warm amber → hot red
  const r = t < 0.5 ? 0.1 + t * 0.6 : 0.4 + (t - 0.5) * 1.2
  const g = t < 0.5 ? 0.5 + t * 0.9 : 0.95 - (t - 0.5) * 1.3
  const b = t < 0.5 ? 0.6 - t * 0.9 : 0.15 - (t - 0.5) * 0.3
  out.setRGB(clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1))
  return t
}

export function createBuriedField({ scene }) {
  const group = new T.Group()
  group.visible = false
  group.frustumCulled = false
  scene.add(group)

  /** @type {{position:{x:number,y:number,z:number}, axis:{x:number,y:number,z:number}}|null} */
  let transmitter = null
  /** @type {((x:number,z:number)=>number)|null} absolute settled surface elevation */
  let surfaceHeight = null
  let view = 'off'
  // Built overlays, cached per view. (Three.js is intentionally untyped here.)
  const VIEWS = ['2d', '3d', 'iso']
  const built = { '2d': null, '3d': null, iso: null }
  const color = new T.Color()

  function clearView(name) {
    const obj = built[name]
    if (!obj) return
    group.remove(obj)
    obj.traverse((n) => {
      if (n.geometry) n.geometry.dispose()
      if (n.material) {
        for (const m of Array.isArray(n.material) ? n.material : [n.material]) m.dispose()
      }
    })
    built[name] = null
  }

  // --- 2D: strength gradient draped over the settled surface + field curves ---
  function build2d() {
    const tx = transmitter.position
    const root = new T.Group()
    const half = 18,
      step = 1.5,
      n = Math.round((half * 2) / step) + 1
    const positions = new Float32Array(n * n * 3)
    const colors = new Float32Array(n * n * 3)
    const indices = []
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const wx = tx.x - half + i * step
        const wz = tx.z - half + j * step
        const y = surfaceHeight(wx, wz)
        const k = (j * n + i) * 3
        positions[k] = wx
        positions[k + 1] = y + 0.06 // float just above the snow to avoid z-fight
        positions[k + 2] = wz
        // Sample the field a little above the surface (device height).
        const strength = fieldStrength(transmitter.position, transmitter.axis, {
          x: wx,
          y: y + 0.4,
          z: wz,
        })
        strengthColor(strength, color)
        colors[k] = color.r
        colors[k + 1] = color.g
        colors[k + 2] = color.b
      }
    }
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i,
          b = a + 1,
          c = a + n,
          d = c + 1
        indices.push(a, c, b, b, c, d)
      }
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.BufferAttribute(positions, 3))
    geo.setAttribute('color', new T.BufferAttribute(colors, 3))
    geo.setIndex(indices)
    const mesh = new T.Mesh(
      geo,
      new T.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    mesh.renderOrder = 2
    root.add(mesh)

    // Projected field curves: trace the horizontal field direction across the
    // surface from a ring of seed points around the antenna.
    const curvePositions = []
    const curveColors = []
    const seeds = 10
    for (let s = 0; s < seeds; s++) {
      const angle = (s / seeds) * Math.PI * 2
      let px = tx.x + Math.cos(angle) * 2.5
      let pz = tx.z + Math.sin(angle) * 2.5
      for (let step2 = 0; step2 < 90; step2++) {
        const y = surfaceHeight(px, pz)
        const b = fieldVector(transmitter.position, transmitter.axis, { x: px, y: y + 0.4, z: pz })
        const horizontal = Math.hypot(b.x, b.z)
        const strength = Math.hypot(b.x, b.y, b.z)
        if (horizontal < 1e-9 || strength < 1e-9) break
        strengthColor(strength, color)
        // Step along the horizontal flux direction (both ways from the seed).
        const dir = step2 % 2 === 0 ? 1 : -1
        const nx = px + (b.x / horizontal) * 0.6 * dir
        const nz = pz + (b.z / horizontal) * 0.6 * dir
        curvePositions.push(px, y + 0.08, pz, nx, surfaceHeight(nx, nz) + 0.08, nz)
        curveColors.push(color.r, color.g, color.b, color.r, color.g, color.b)
        px = nx
        pz = nz
        if (Math.hypot(px - tx.x, pz - tx.z) > half) break
      }
    }
    if (curvePositions.length) {
      const cgeo = new T.BufferGeometry()
      cgeo.setAttribute('position', new T.Float32BufferAttribute(curvePositions, 3))
      cgeo.setAttribute('color', new T.Float32BufferAttribute(curveColors, 3))
      const lines = new T.LineSegments(
        cgeo,
        new T.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8 }),
      )
      lines.renderOrder = 3
      root.add(lines)
    }
    return root
  }

  // --- 3D: flux lines traced through the near field in both directions ---
  function build3d() {
    const root = new T.Group()
    const tx = transmitter.position
    const positions = []
    const colors = []
    const seeds = 12
    const maxSteps = 120
    const stepLen = 0.35
    for (let s = 0; s < seeds; s++) {
      // Seed points on a small sphere around the antenna.
      const phi = Math.acos(1 - (2 * (s + 0.5)) / seeds)
      const theta = Math.PI * (1 + Math.sqrt(5)) * s
      const sx = tx.x + Math.sin(phi) * Math.cos(theta) * 0.6
      const sy = tx.y + Math.cos(phi) * 0.6
      const sz = tx.z + Math.sin(phi) * Math.sin(theta) * 0.6
      for (const dir of [1, -1]) {
        let px = sx,
          py = sy,
          pz = sz
        for (let step2 = 0; step2 < maxSteps; step2++) {
          const b = fieldVector(transmitter.position, transmitter.axis, { x: px, y: py, z: pz })
          const mag = Math.hypot(b.x, b.y, b.z)
          if (mag < 1e-9) break
          strengthColor(mag, color)
          const nx = px + (b.x / mag) * stepLen * dir
          const ny = py + (b.y / mag) * stepLen * dir
          const nz = pz + (b.z / mag) * stepLen * dir
          // Stop when the line leaves the searchable area or dives deep.
          if (Math.hypot(nx - tx.x, nz - tx.z) > 20 || ny < surfaceHeight(nx, nz) - 3) break
          positions.push(px, py, pz, nx, ny, nz)
          colors.push(color.r, color.g, color.b, color.r, color.g, color.b)
          px = nx
          py = ny
          pz = nz
        }
      }
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    // Depth testing stays on so snow and terrain occlude buried sections.
    const lines = new T.LineSegments(
      geo,
      new T.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }),
    )
    lines.renderOrder = 3
    root.add(lines)
    return root
  }

  // --- 2D isolines: contours of equal estimated range draped over the snow ---
  // The sampled range is what the receiver would display at device height, so
  // the lines carry the antenna-orientation distortion (they are not circles).
  function buildIso() {
    const tx = transmitter.position
    const root = new T.Group()
    const half = 38 // covers the 30 m cutoff line even on axial directions
    const levels = [5, 10, 15, 20, 25, 30]
    const DEVICE_HEIGHT = 1.0 // matches the receiver pose used by the UI
    const sample = (x, z) =>
      estimatedRange(transmitter, { x, y: surfaceHeight(x, z) + DEVICE_HEIGHT, z })
    const contours = contourLevels(sample, { cx: tx.x, cz: tx.z, half, step: 1, levels })
    const positions = []
    const colors = []
    // WebGL ignores LineBasicMaterial.linewidth (lines are always 1 px), so
    // each contour segment becomes a thin ribbon quad draped on the surface:
    // clearly visible from the default camera without any post-processing.
    const DRAPE = 0.12
    for (const { level, segments } of contours) {
      if (!segments.length) continue
      let halfWidth = 0.18
      if (level >= 30) {
        // The outermost line marks the no-signal cutoff in warning red.
        color.setRGB(1, 0.36, 0.3)
        halfWidth = 0.25
      } else {
        // Colour by level on the shared ramp, normalized to the 30 m cutoff.
        strengthColor(1 / (level * level * level), color, 30)
      }
      for (let i = 0; i < segments.length; i += 4) {
        const x1 = segments[i],
          z1 = segments[i + 1],
          x2 = segments[i + 2],
          z2 = segments[i + 3]
        const dx = x2 - x1,
          dz = z2 - z1
        const len = Math.hypot(dx, dz)
        if (len < 1e-9) continue
        const ux = dx / len,
          uz = dz / len
        // Side offset (perpendicular in the XZ plane) and end extension so
        // consecutive segments join without gaps.
        const nx = -uz * halfWidth,
          nz = ux * halfWidth
        const ex = ux * halfWidth,
          ez = uz * halfWidth
        const ax = x1 - ex + nx,
          az = z1 - ez + nz
        const bx = x1 - ex - nx,
          bz = z1 - ez - nz
        const cx = x2 + ex + nx,
          cz = z2 + ez + nz
        const qx = x2 + ex - nx,
          qz = z2 + ez - nz
        positions.push(
          ax,
          surfaceHeight(ax, az) + DRAPE,
          az,
          bx,
          surfaceHeight(bx, bz) + DRAPE,
          bz,
          cx,
          surfaceHeight(cx, cz) + DRAPE,
          cz,
          bx,
          surfaceHeight(bx, bz) + DRAPE,
          bz,
          qx,
          surfaceHeight(qx, qz) + DRAPE,
          qz,
          cx,
          surfaceHeight(cx, cz) + DRAPE,
          cz,
        )
        for (let k = 0; k < 6; k++) colors.push(color.r, color.g, color.b)
      }
    }
    if (positions.length) {
      const geo = new T.BufferGeometry()
      geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
      geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
      const ribbons = new T.Mesh(
        geo,
        new T.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 1,
          side: T.DoubleSide,
        }),
      )
      ribbons.renderOrder = 3
      root.add(ribbons)
    }
    return root
  }

  function rebuild() {
    for (const name of VIEWS) {
      const obj = built[name]
      if (obj) obj.visible = name === view
    }
    if (view === 'off' || !transmitter || !surfaceHeight) {
      group.visible = false
      return
    }
    if (!built[view]) {
      built[view] = view === '2d' ? build2d() : view === '3d' ? build3d() : buildIso()
      group.add(built[view])
    }
    for (const name of VIEWS) {
      if (built[name]) built[name].visible = name === view
    }
    group.visible = true
  }

  return {
    /**
     * @param {{position:{x:number,y:number,z:number}, axis:{x:number,y:number,z:number}}} tx absolute world transmitter
     * @param {(x:number,z:number)=>number} surfaceFn absolute settled surface elevation
     */
    setScenario(tx, surfaceFn) {
      transmitter = tx
      surfaceHeight = surfaceFn
      for (const name of VIEWS) clearView(name)
      rebuild()
    },
    /** @param {'off'|'2d'|'3d'|'iso'} next */
    setView(next) {
      view = next
      rebuild()
    },
    /** Re-anchor the overlay to the moving terrain offset. */
    update(offsetX, offsetZ, refY) {
      if (!group.visible) return
      group.position.set(offsetX, -refY, offsetZ)
    },
    get view() {
      return view
    },
    dispose() {
      for (const name of VIEWS) clearView(name)
      scene.remove(group)
      transmitter = null
      surfaceHeight = null
      view = 'off'
    },
  }
}
