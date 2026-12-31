// @ts-check
import * as T from 'three'
import { snowPatch } from '../snow-patch.js'

export function createDepth({
  scene,
  patchMaterial,
  ledger,
  surfaceNormal,
  patchRadius,
  patchCenter,
  progress,
  mountainMesh,
  scar,
  fracture,
  baseHeight,
  getTour,
}) {
  // Replace only the nearby surface after snow moves. The original 5 m DEM
  // is too coarse to show a narrow crown or a skier-sized mound.
  const patch = new T.Mesh(
    new T.PlaneGeometry(76, 76, 152, 152).rotateX(-Math.PI / 2),
    patchMaterial,
  )
  patch.frustumCulled = false
  patch.receiveShadow = true
  patch.visible = false
  scene.add(patch)
  const patchState = snowPatch(patch.geometry, ledger, surfaceNormal)
  function resetDepth() {
    ledger.reset()
    patchRadius.value = 0
    patchCenter.value.set(0, 0)
    patch.visible = false
    patchState.reset()
  }
  function refreshDepth(focusX, focusZ) {
    const creeping = scar.value.w > 0 && fracture.value.w > 0.001
    if (!ledger.bed.size && !creeping) {
      if (patch.visible) {
        patch.visible = false
        patchRadius.value = 0
      }
      return
    }
    const tour = getTour()
    const radius = tour ? 36 : 20
    const x = progress.value.x,
      z = progress.value.y
    const tx = focusX !== undefined ? focusX : -x,
      tz = focusZ !== undefined ? focusZ : -z
    const snap = surfaceNormal ? tour.spacing : 0.5
    const oI = Math.round(tx / snap) * snap * 2,
      oJ = Math.round(tz / snap) * snap * 2
    const ox = oI * 0.5,
      oz = oJ * 0.5
    patch.position.set(ox + x, tour ? mountainMesh.position.y : 0, oz + z)
    patchCenter.value.set(ox + x, oz + z)
    const visible = patchState.refresh(
      oI,
      oJ,
      radius,
      tour ? ox : x,
      tour ? oz : z,
      tour ? tour.sample : (a, b) => baseHeight(a + x, b + z),
      !!tour,
      creeping,
    )
    if (visible === null) return
    patch.visible = visible
    patchRadius.value = visible ? radius : 0
  }
  return { patch, resetDepth, refreshDepth }
}
