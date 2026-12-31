import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { buildBackpackPreview, wardrobe } from '../src/render/skier-rig.js'
import { looks } from '../src/sim/outfits.js'

test('backpack Studio preview bakes both fits with grounded finite geometry and wardrobe materials', () => {
  for (const sex of ['male', 'female']) {
    const look = looks.find((l) => l.sex === sex)
    const model = buildBackpackPreview(look)
    assert.equal(model.userData.feature, 'ski-touring-backpack-preview')
    const meshes = []
    model.traverse((o) => {
      if (o.isMesh) meshes.push(o)
    })
    assert.deepEqual(meshes.map((m) => m.userData.kind).sort(), ['cloth', 'solid'])
    for (const mesh of meshes) {
      const { kind } = mesh.userData
      assert.equal(mesh.material, wardrobe(look)[kind])
      assert.ok(mesh.castShadow && mesh.receiveShadow)
      const { position, normal, kitSlot } = mesh.geometry.attributes
      assert.ok(kitSlot)
      assert.ok(position.array.every(Number.isFinite))
      assert.ok(normal.array.every(Number.isFinite))
      for (let i = 0; i < normal.count; i++)
        assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 0.02)
      if (kind === 'cloth') {
        assert.ok(mesh.geometry.attributes.clothLoad)
        assert.ok(mesh.geometry.attributes.shade)
      } else assert.ok(mesh.geometry.attributes.surface)
    }
    model.updateMatrixWorld(true)
    const bounds = new T.Box3().setFromObject(model),
      size = bounds.getSize(new T.Vector3())
    assert.ok(Math.abs(bounds.min.y) < 1e-6)
    assert.ok(size.y > 0.55)
    assert.ok(size.x > 0.35)
    assert.ok(size.z > 0.5)
    assert.ok(Math.abs(model.userData.frame.targetY - size.y * 0.5) < 1e-6)
    assert.ok(model.userData.frame.width >= Math.max(size.x, size.z) - 1e-6)
  }
})
