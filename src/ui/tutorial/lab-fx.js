// @ts-check
import * as T from 'three'
import { makeRing } from '../../render/tutorial-diorama.js'

// Only the wave, crack line and spark have private geometry and material here.
function discard(mesh) {
  mesh.removeFromParent()
  mesh.geometry.dispose()
  mesh.material.dispose()
}
export function createLabFx(scene, onRemote) {
  let wave = null
  let fracture = null
  function clear() {
    if (wave) {
      discard(wave.ring)
      wave = null
    }
    if (fracture) {
      discard(fracture.line)
      discard(fracture.spark)
      fracture = null
    }
  }
  function press(tour, baseY, probe, color) {
    clear()
    const ring = makeRing(tour, baseY, probe.x, probe.z, 2.5, color)
    scene.add(ring)
    wave = { ring, t: 0, duration: 0.75 }
  }
  function crack(tour, baseY, remote, detail) {
    // Remote propagation replaces the pressure wave and releases the plunger.
    clear()
    const pts = remote.path.map(
      (p) => new T.Vector3(p.x, tour.sample(p.x, p.z) - baseY + 0.45, p.z),
    )
    const geo = new T.BufferGeometry().setFromPoints(pts)
    const mat = new T.LineBasicMaterial({
      color: 0xff9a44,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    })
    const line = new T.Line(geo, mat)
    line.renderOrder = 11
    const spark = new T.Mesh(
      new T.SphereGeometry(1.1, 10, 10),
      new T.MeshBasicMaterial({ color: 0xfff0a6, depthTest: false }),
    )
    spark.renderOrder = 12
    spark.position.copy(pts[0])
    scene.add(line, spark)
    fracture = {
      line,
      spark,
      pts,
      t: 0,
      duration: 0.55,
      fired: false,
      target: remote.target,
      detail,
    }
  }
  function lift(elapsed) {
    return wave
      ? Math.max(0, 3.8 * (1 - Math.sin(Math.min(1, wave.t / 0.32) * Math.PI)))
      : 2.2 + 0.5 * Math.sin(elapsed * 3.2)
  }
  function advance(seconds, probe) {
    if (wave) {
      wave.t += seconds
      const k = T.MathUtils.clamp(wave.t / wave.duration, 0, 1)
      const scale = 1 + k * 4.2
      wave.ring.scale.set(scale, 1, scale)
      wave.ring.position.set(probe.x * (1 - scale), 0, probe.z * (1 - scale))
      wave.ring.material.opacity = 1 - k
      if (wave.t >= wave.duration) clear()
    }
    if (!fracture) return
    const fx = fracture
    fx.t += seconds
    const k = T.MathUtils.clamp(fx.t / fx.duration, 0, 1)
    fx.spark.position.copy(fx.pts[Math.floor(k * (fx.pts.length - 1))])
    fx.line.material.opacity = Math.max(0, 1 - Math.max(0, fx.t - fx.duration) * 1.2)
    if (k >= 1 && !fx.fired) {
      fx.fired = true
      onRemote(fx.target, fx.detail)
    }
    if (fx.t > fx.duration + 0.85 && fracture === fx) clear()
  }
  return { clear, press, crack, lift, advance }
}
