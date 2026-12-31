// @ts-check
import * as T from 'three'
import { lodDefaults, lodRanges } from '../../sim/graphics.js'
import { fir, firTrunk, snag } from './geometry.js'
import { firBarkMaterial, firMaterial, firSnowMaterial } from './materials.js'
import { pushDataAttribute } from './push.js'

// Rebuild the small set of visible instances only after travelling 8 m.
// A fixed 8 m planting grid bounds the number of trees in each radius.
export function treeBatches(group, tour, nearbyFirs, grid, lodQuality = lodDefaults) {
  const midMaterial = firMaterial(false, false, null, lodQuality)
  const distantMaterial = firMaterial(false, true, midMaterial.map, lodQuality)
  const closeMaterial = firMaterial(true, false, null, lodQuality)
  const snowMat = firSnowMaterial()
  const barkMat = firBarkMaterial()
  const trunk = firTrunk()
  // Instance capacity is preallocated for the largest slider radii so the
  // Settings sliders can retune switch distances live without a rebuild.
  const capacityFor = (lod) => (Math.ceil((2 * lodRanges.radii.max[lod]) / 8) + 2) ** 2
  // Stem geometries are shared between detail levels; size their zero-filled
  // pushData by the largest capacity of the levels that draw them (slider
  // radii are not guaranteed to stay ordered).
  const sharedCapacity = (a, b) => Math.max(capacityFor(a), capacityFor(b))
  for (const stem of trunk.stems)
    stem.setAttribute('pushData', pushDataAttribute(sharedCapacity(0, 1)))
  for (const stem of trunk.simpleStems)
    stem.setAttribute('pushData', pushDataAttribute(sharedCapacity(2, 3)))
  trunk.snagStem.setAttribute('pushData', pushDataAttribute(sharedCapacity(0, 1)))
  trunk.snagSimpleStem.setAttribute('pushData', pushDataAttribute(sharedCapacity(2, 3)))
  const levels = lodRanges.radii.max.map((_, lod) => {
    const capacity = capacityFor(lod)
    const mat = lod === 0 ? closeMaterial : lod === 1 ? midMaterial : distantMaterial
    return [0, 1, 2, 3].map((variant) => {
      // Variant 3 is a dead snag: broken stubs on a blunt stem, no crown.
      const dead = variant === 3
      const geometry = dead ? snag(lod) : fir(variant, lod, lodQuality)
      // Branch push data (push.js): live on crowns, zero-filled on every
      // other geometry sharing the sway programs.
      geometry.setAttribute('pushData', pushDataAttribute(capacity))
      // Snags are all wood; LOD 0 crowns carry snow (group 1) and branch
      // bark (group 2) alongside the needle sprays.
      const materials = dead ? barkMat : geometry.groups.length ? [mat, snowMat, barkMat] : mat
      const mesh = new T.InstancedMesh(geometry, materials, capacity)
      const stems = new T.InstancedMesh(
        dead
          ? lod < 2
            ? trunk.snagStem
            : trunk.snagSimpleStem
          : lod < 2
            ? trunk.stems[variant]
            : trunk.simpleStems[variant],
        trunk.material,
        capacity,
      )
      stems.instanceMatrix = mesh.instanceMatrix
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.castShadow = stems.castShadow = lod < 2
      mesh.receiveShadow = stems.receiveShadow = lod < 2
      mesh.add(stems)
      group.add(mesh)
      return mesh
    })
  })
  const batches = levels.flat()
  const tree = new T.Object3D(),
    tint = new T.Color()
  let lastX = Infinity,
    lastZ = Infinity
  // Detail hysteresis: a tree drops a level once its distance crosses a
  // switch radius, but only regains the finer level well inside that radius,
  // so trees grazing a boundary no longer flicker between two levels across
  // the 8 m rebuilds. Snow-load effects still read nearbyFirs (LOD 0), whose
  // rejoin radius covers their 26 m sampling range at the default tuning.
  const lodMemory = new WeakMap()
  function update(x, z) {
    if ((x - lastX) ** 2 + (z - lastZ) ** 2 < 64) return
    lastX = x
    lastZ = z
    nearbyFirs.length = 0
    for (const mesh of batches) mesh.count = 0
    // Switch radii and hysteresis are live tuning params (Settings sliders).
    const radii = lodQuality.radii,
      rejoin = lodQuality.rejoin
    const r0sq = radii[0] ** 2,
      r1sq = radii[1] ** 2,
      r2sq = radii[2] ** 2,
      r3sq = radii[3] ** 2
    grid.forEachInBox(-x, -z, radii[3], (fir) => {
      const offsetX = fir.x + x,
        offsetZ = fir.z + z
      if (Math.abs(offsetX) > radii[3] || Math.abs(offsetZ) > radii[3]) return
      const d = offsetX * offsetX + offsetZ * offsetZ
      if (d > r3sq) return
      let lod = lodMemory.get(fir) ?? (d < r0sq ? 0 : d < r1sq ? 1 : d < r2sq ? 2 : 3)
      while (lod < 3 && d > radii[lod] ** 2) lod++
      while (lod > 0 && d < (radii[lod - 1] * rejoin) ** 2) lod--
      lodMemory.set(fir, lod)
      // ~2% of trees are dead standing snags (deterministic per map tree).
      const variant = fir.rotation < 0.13 ? 3 : Math.floor((fir.rotation * 3) / (2 * Math.PI))
      const mesh = levels[lod][variant]
      const spread = fir.h * (0.94 + 0.16 * Math.sin(fir.x * 5.2 + fir.z))
      tree.position.set(fir.x, tour.sample(fir.x, fir.z), fir.z)
      tree.scale.set(spread, fir.h, spread)
      tree.rotation.y = fir.rotation * 3
      tree.updateMatrix()
      if (lod === 0)
        nearbyFirs.push({
          matrix: tree.matrix.clone(),
          loads: mesh.geometry.userData.snowLoads,
          mesh,
          index: mesh.count,
          // Canopy profile for branch-push contact detection (tour-collisions).
          variant,
          spread,
          h: fir.h,
        })
      const exposure = 0.91 + 0.2 * Math.sin(fir.x * 0.13 + fir.z * 0.32)
      // Per-tree hue from a deterministic position hash: cool blue-green
      // through warm yellow-green, plus ~5% stressed, yellowing trees.
      const h1 = Math.sin(fir.x * 12.9898 + fir.z * 78.233) * 43758.5453
      const tone = h1 - Math.floor(h1)
      const h2 = Math.sin(fir.x * 39.3467 + fir.z * 11.135) * 24634.6345
      const hue = h2 - Math.floor(h2)
      let r = exposure * 0.99 * (0.9 + 0.2 * hue),
        g = exposure,
        b = (exposure * 0.88 + 0.12) * (1.1 - 0.2 * hue)
      if (tone > 0.96) {
        r *= 1.15
        g *= 0.98
        b *= 0.8
      }
      mesh.setColorAt(mesh.count, tint.setRGB(r, g, b))
      mesh.setMatrixAt(mesh.count++, tree.matrix)
    })
    for (const mesh of batches) {
      const stems = mesh.children[0]
      mesh.visible = mesh.count > 0
      stems.count = mesh.count
      if (!mesh.visible) continue
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
      mesh.instanceMatrix.needsUpdate = true
      mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingSphere()
      stems.computeBoundingSphere()
    }
  }
  // Force the next frame to reassign detail levels (radii/hysteresis moved).
  update.invalidate = () => {
    lastX = lastZ = Infinity
  }
  // Regenerate the LOD 2/3 crowns after density/width slider moves. LOD 0/1
  // geometry and the snag stubs do not depend on the tuning params.
  update.refreshGeometry = () => {
    for (const lod of [2, 3])
      for (let variant = 0; variant < 3; variant++) {
        const mesh = levels[lod][variant],
          previous = mesh.geometry
        mesh.geometry = fir(variant, lod, lodQuality)
        mesh.geometry.setAttribute('pushData', pushDataAttribute(capacityFor(lod)))
        previous.dispose()
      }
  }
  return update
}
