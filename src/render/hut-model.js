// @ts-check
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { hutHorizons, hutModelMaterials } from './hut-materials.js'

// Prebuilt hut models (e.g. the Gnifetti reconstruction, authored by
// source/gnifetti-model.mjs) are GLB assets whose per-part shader data is
// baked into vertex attributes. This module loads them and places them on
// their resort footprints, dressing the merged geometry with the shared hut
// materials from hut-materials.js (hutModelMaterials).
//
// Baked attributes (GLTFLoader lowercases and underscore-prefixes custom
// glTF attributes, so names are normalised defensively on load):
//   uv          faceUV, part-local metres
//   hutPartUV   partUV, position within the part face, [-0.5, 0.5]
//   hutSpan     span, part face dimensions in metres
//   hutSeed     per-part random seed
//   hutKind     finish kind (procedural finish constants)
//   color       albedo (vertex colors)
// Placement bakes three more, which need the terrain and map frame:
//   hutClearance  height above the local snow plane (damp line shader)
//   hutSkyRow     row of the hut horizon texture for reflections
//   hutSnowXZ     map-space XZ for the roof snow shader (snow material only)

const attributeNames = {
  hutpartuv: 'hutPartUV',
  hutspan: 'hutSpan',
  hutseed: 'hutSeed',
  hutkind: 'hutKind',
}

function normalizeAttributes(geometry) {
  for (const name of Object.keys(geometry.attributes)) {
    const canonical = attributeNames[name.replace(/^_+/, '').toLowerCase()]
    if (canonical && name !== canonical) {
      geometry.setAttribute(canonical, geometry.attributes[name])
      geometry.deleteAttribute(name)
    }
  }
}

// Normalise a parsed glTF scene: canonical attribute names, shadow flags and
// the model height above the floor (y = 0 in model space) for label anchors.
export function prepareHutModel(scene) {
  scene.traverse((o) => {
    if (!o.isMesh) return
    normalizeAttributes(o.geometry)
    o.castShadow = o.receiveShadow = true
  })
  const bounds = new T.Box3().setFromObject(scene)
  return { scene, top: bounds.max.y }
}

// Load a prebuilt hut model from an asset URL.
export async function loadHutModel(url) {
  const gltf = await new GLTFLoader().loadAsync(url)
  return prepareHutModel(gltf.scene)
}

// Only successful overrides suppress the procedural building for their row.
export async function loadHutModels(paths, onProgress, load = loadHutModel) {
  const entries = Object.entries(paths ?? {})
  const models = new Map()
  let completed = 0
  if (!entries.length) onProgress(1)
  await Promise.all(
    entries.map(async ([row, path]) => {
      try {
        const model = await load('assets/' + path)
        if (!Number.isFinite(model.top)) throw new Error('Empty hut geometry')
        models.set(Number(row), model)
      } catch (error) {
        console.warn('Using procedural hut for ' + path, error)
      }
      onProgress(++completed / entries.length)
    }),
  )
  return models.size ? models : null
}

// Place a loaded model on its footprint. `profile` is the footprint profile
// from buildings.js (passed in to keep the module graph acyclic); the model
// is authored with y = 0 at the floor level. Materials are swapped by the
// GLB material name (stone, wood, plaster, metal, glass, snow).
export function placeHutModel(model, tour, footprint, row, profile, materials) {
  const [x, z, w, d, a] = footprint
  const group = model.scene.clone(true)
  group.position.set(x, profile.floor, z)
  group.rotation.y = -a
  group.updateMatrixWorld(true)
  const base = tour.sample(x, z),
    dx = (tour.sample(x + w / 2, z) - tour.sample(x - w / 2, z)) / w,
    dz = (tour.sample(x, z + d / 2) - tour.sample(x, z - d / 2)) / d,
    skyRow = (row + 0.5) / tour.resort.buildings.length
  const v = new T.Vector3()
  group.traverse((o) => {
    if (!o.isMesh) return
    // Clone geometry so the baked placement attributes stay per-instance.
    o.geometry = o.geometry.clone()
    const geometry = o.geometry,
      name = o.material.name
    o.material = materials[name] ?? materials.wood
    const pos = geometry.attributes.position,
      count = pos.count,
      clearance = new Float32Array(count),
      skyRows = new Float32Array(count).fill(skyRow),
      snowXZ = name === 'snow' ? new Float32Array(count * 2) : null
    for (let i = 0; i < count; i++) {
      // matrixWorld is the map-frame transform: the group is not yet added
      // to the scene, so it composes only the placement and glTF nodes.
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
      clearance[i] = v.y - base - dx * (v.x - x) - dz * (v.z - z)
      if (snowXZ) {
        snowXZ[i * 2] = v.x
        snowXZ[i * 2 + 1] = v.z
      }
    }
    geometry.setAttribute('hutClearance', new T.Float32BufferAttribute(clearance, 1))
    geometry.setAttribute('hutSkyRow', new T.Float32BufferAttribute(skyRows, 1))
    if (snowXZ) geometry.setAttribute('hutSnowXZ', new T.Float32BufferAttribute(snowXZ, 2))
    geometry.computeBoundingSphere()
  })
  group.name = 'hut-model-' + row
  return group
}

// Place a loaded model for an isolated preview (Development Studio) standing
// on a flat ground plane `lift` metres below the model origin. The fake tour
// keeps the terrain bake neutral — clearance becomes height above the ground
// plane, so the damp line sits exactly at the ground contact — and
// hutHorizons falls back to its stand-in landscape when a tour has no
// panorama. Footprint dimensions are irrelevant on a flat sample. The default
// lift buries every foundation and lands the external stairs on the ground.
export function placeHutModelPreview(model, maps, lift = 4.5) {
  const tour = { sample: () => 0, resort: { buildings: [[0, 0, 1, 1, 0]] } }
  const group = placeHutModel(
    model,
    tour,
    [0, 0, 1, 1, 0],
    0,
    { floor: lift },
    hutModelMaterials(maps, hutHorizons(tour)),
  )
  group.name = 'hut-model-preview'
  return group
}
