import * as T from 'three'
import { landscape } from './terrain.js'
import { fir } from './trees.js'
import { avalanche } from './avalanche.js'
import { evaluatePress } from '../sim/likelihood.js'
import { fallLine } from '../sim/descent.js'
import { makeRandom } from '../sim/random.js'

export function pathSandbox(scene) {
  const geometry = new T.PlaneGeometry(2000, 2000, 500, 500).rotateX(-Math.PI / 2)
  // Barycentric interpolation on the same triangle used by the visible mesh.
  function surfaceNormal(x, z, normals, index) {
    const u = (x + 1000) / tour.spacing,
      v = (z + 1000) / tour.spacing
    const col = Math.floor(u),
      row = Math.floor(v)
    const a = u - col,
      b = v - row,
      stride = geometry.parameters.widthSegments + 1
    const k = row * stride + col
    const source = geometry.attributes.normal.array
    for (let i = 0; i < 3; i++) {
      const origin = 3 * (a + b <= 1 ? k : k + stride + 1) + i
      normals.array[3 * index + i] =
        source[origin] * Math.abs(1 - a - b) +
        source[3 * (k + 1) + i] * (a + b <= 1 ? a : 1 - b) +
        source[3 * (k + stride) + i] * (a + b <= 1 ? b : 1 - a)
    }
  }
  const snow = landscape(scene, { surfaceNormal })
  const fx = avalanche(scene, snow)
  scene.fog.density = 0.00021
  const terrain = snow.mountainMesh

  // Mark the boundary between the playable square and surrounding scenery.
  const border = new T.LineLoop(
    new T.BufferGeometry(),
    new T.LineDashedMaterial({
      color: 0x365574,
      dashSize: 7,
      gapSize: 5,
      transparent: true,
      opacity: 0.65,
    }),
  )
  scene.add(border)
  const forest = new T.InstancedMesh(
    fir(0, 3),
    new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide, color: 0x698c92 }),
    4000,
  )
  forest.count = 0
  scene.add(forest)
  let tour,
    trial,
    elapsed = 0,
    slide,
    started = false
  function mountain(next) {
    tour = next
    const positions = geometry.attributes.position
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i),
        z = positions.getZ(i)
      positions.setY(i, tour.height(x, z))
    }
    positions.needsUpdate = true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    snow.pathSurface(tour, geometry)
    const edge = []
    for (let side = 0; side < 4; side++) {
      for (let d = -500; d < 500; d += tour.spacing) {
        const x = [d, 500, -d, -500][side],
          z = [-500, d, 500, -d][side]
        edge.push(new T.Vector3(x, tour.sample(x, z) + 0.6, z))
      }
    }
    border.geometry.setFromPoints(edge)
    border.geometry.computeBoundingSphere()
    border.computeLineDistances()
    const random = makeRandom(tour.seed)
    const tree = new T.Object3D()
    forest.count = 0
    for (let i = 0; i < 20000 && forest.count < forest.instanceMatrix.count; i++) {
      const x = random() * 1000 - 500,
        z = random() * 1000 - 500
      if (!tour.forest(x, z)) continue
      tree.position.set(x, tour.sample(x, z) - 1, z)
      tree.rotation.y = random() * Math.PI * 2
      tree.scale.setScalar(9 + random() * 15)
      tree.updateMatrix()
      forest.setMatrixAt(forest.count++, tree.matrix)
    }
    forest.instanceMatrix.needsUpdate = true
    forest.computeBoundingSphere()
  }
  function paint(layer, forecast) {
    if (forecast) snow.pathForecast(forecast.riskMap, forecast.snow)
    snow.show(!layer ? 0 : layer === 'slope' ? 1 : 2)
    if (layer && layer !== 'slope') snow.setRiskLayer(layer, 1)
  }
  function reset() {
    fx.stop()
    snow.resetDepth()
    trial = null
    slide = null
    elapsed = 0
    started = false
  }
  function replay() {
    const previous = trial
    reset()
    trial = previous
  }
  function press(point, forecast, force) {
    reset()
    const wind = forecast.riskMap.wind
    const { local, remote, total, slope } = evaluatePress(tour, point, forecast.snow, {
      wind,
      force,
      riskMap: forecast.riskMap,
    })
    const roll = Math.random()
    const uphill = roll >= local.probability && roll < total
    const origin = uphill ? remote.target : point
    trial = {
      point,
      origin,
      force,
      total,
      uphill,
      path: uphill ? remote.path : [],
      slope: uphill ? origin.slope : slope,
      released: roll < total,
      options: {
        scenario: forecast.snow,
        kind: 'slab',
        terrain: true,
        wind,
        seed: Math.floor(Math.random() * 4294967296),
      },
    }
    return trial
  }
  function advance(dt) {
    if (!trial) return false
    elapsed += dt
    const { origin, slope, options, uphill } = trial
    if (!started && elapsed >= (uphill ? 0.72 : 0.22)) {
      started = true
      if (trial.released) {
        slide = fx.trigger(
          slope.angle,
          new T.Vector3(origin.x, 0, origin.z),
          fallLine(slope),
          options,
        )
        trial.released = !!slide
      }
    }
    if (slide) {
      fx.advance(dt)
      const yaw = fallLine(slope)
      const mid = slide.dist * 0.45
      snow.refreshDepth(origin.x + mid * Math.sin(yaw), origin.z + mid * Math.cos(yaw))
      if (!fx.flow) slide = null
    }
    return !!slide || elapsed < 1.1
  }
  return {
    terrain,
    mountain,
    paint,
    press,
    replay,
    reset,
    advance,
    ready: snow.ready,
    get trial() {
      return trial
    },
    get elapsed() {
      return elapsed
    },
  }
}
