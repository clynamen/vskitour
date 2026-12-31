import * as T from 'three'
import { debugDefaults } from '../sim/debug-state.js'

// Effects live in the tangent plane, moving with the same snow as the skis.
export function powder(scene, debugState = debugDefaults) {
  const group = new T.Group()
  scene.add(group)
  const particles = 360
  const pos = new Float32Array(particles * 3),
    vel = new Float32Array(pos.length)
  // In ascent the two skis can be on different slopes. Keep particle
  // height above the local surface separate from world-space elevation.
  const clearance = new Float32Array(particles)
  const points = new T.BufferGeometry()
  points.setAttribute('clearance', new T.BufferAttribute(clearance, 1))
  points.setAttribute('position', new T.BufferAttribute(pos, 3))
  const plume = new T.Points(
    points,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `attribute float clearance;varying float alpha;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*p;
        float seed=fract(float(gl_VertexID)*.618034);
        float radius=mix(5.,30.,seed*seed);
        gl_PointSize=clamp(radius/max(.1,-p.z),1.,20.);
        alpha=smoothstep(.0,.045,clearance)*(.94-.51*seed);
      }`,
      fragmentShader: `varying float alpha;
      void main(){
        float r=length(gl_PointCoord-.5);
        gl_FragColor=sRGBTransferEOTF(vec4(.95,.98,1.,alpha*(1.-smoothstep(.09,.5,r))));
        #include <colorspace_fragment>
      }`,
    }),
  )
  plume.frustumCulled = false
  group.add(plume)
  const previous = new T.Quaternion(),
    rotation = new T.Quaternion(),
    point = new T.Vector3()
  let next = 0,
    budget = 0
  return {
    reset(enabled) {
      group.visible = enabled
      pos.fill(0)
      clearance.fill(0)
      points.attributes.clearance.needsUpdate = true
      group.quaternion.identity()
      budget = 0
    },
    climb(contact, height, dt, dx, dz, walking, phase, impact = 0) {
      if (!debugState.powderEnabled) {
        group.visible = false
        return
      }
      if (!walking && !impact && !group.visible) return
      let live = 0
      for (let j = 0; j < particles; j++) {
        if (clearance[j] <= 0) continue
        const i = 3 * j
        pos[i] += dx + vel[i] * dt
        pos[i + 2] += dz + vel[i + 2] * dt
        clearance[j] += (vel[i + 1] -= 9.81 * dt) * dt
        if (clearance[j] > 0) {
          live++
          pos[i + 1] = height(pos[i], pos[i + 2]) + clearance[j]
        }
      }
      if (walking) budget += Math.hypot(dx, dz) * 215
      budget += Math.min(particles, impact * 47)
      while (budget >= 1) {
        budget--
        const j = next++ % particles,
          i = j * 3
        // The gliding foot throws powder while the other skin grips.
        const { x, y, z, w } = contact[impact ? j % 2 : Math.sin(phase) > 0 ? 0 : 1]
        const side = Math.random() < 0.5 ? -1 : 1
        const along = impact ? Math.random() * 1.4 - 0.7 : 0.13 + 0.51 * Math.random(),
          across = 0.056 * side
        const toss = side * (0.06 + (0.49 + Math.min(1.6, 0.42 * impact)) * Math.random())
        pos[i] = x + z * along - w * across
        pos[i + 2] = y + w * along + z * across
        clearance[j] = 0.014
        pos[i + 1] = height(pos[i], pos[i + 2]) + clearance[j]
        vel[i] = 0.16 * z - w * toss
        vel[i + 1] = 0.28 + (0.86 + Math.min(1.5, 0.38 * impact)) * Math.random()
        vel[i + 2] = 0.16 * w + z * toss
        live++
      }
      group.visible = live > 0
      points.attributes.clearance.needsUpdate = points.attributes.position.needsUpdate = true
    },
    advance(run, dt, dx, flight = false, impact = 0) {
      if (!debugState.powderEnabled) {
        group.visible = false
        return
      }
      const { pitch, angle, pressure, lag, dz, speed } = run
      previous.copy(group.quaternion)
      group.rotation.set(pitch, run.yaw, 0, 'YXZ')
      // Re-express existing spray in the new tangent frame.
      rotation.copy(group.quaternion).invert().multiply(previous)
      if (Math.abs(rotation.w) < 0.9999999999) {
        for (let j = 0; j < pos.length; j += 3)
          if (pos[j + 1] > 0) {
            point.fromArray(pos, j).applyQuaternion(rotation).toArray(pos, j)
            point.fromArray(vel, j).applyQuaternion(rotation).toArray(vel, j)
          }
      }
      const lateral = Math.sin(angle),
        forward = Math.cos(angle)
      budget += flight ? Math.min(particles, impact * 47) : dt * speed * (5 + 120 * pressure)
      while (budget >= 1) {
        budget--
        const i = (next++ % particles) * 3
        const side = Math.random() < 0.5 ? -1 : 1
        const spray = (Math.random() - 0.5) * (1.3 + Math.min(4, impact)) + lateral * 1.5
        const along = impact ? Math.random() * 1.4 - 0.7 : -0.48
        pos[i] = lag + along * lateral + side * 0.156 * forward
        pos[i + 1] = 0.028
        pos[i + 2] = along * forward - side * 0.156 * lateral
        vel[i] = spray * forward
        vel[i + 1] = 0.36 + Math.random() * (0.65 + 1.54 * pressure + Math.min(1.6, 0.4 * impact))
        vel[i + 2] = -lateral * spray
      }
      for (let i = 0; i < pos.length; i += 3) {
        if (pos[i + 1] <= 0) {
          clearance[i / 3] = 0
          continue
        }
        pos[i] += vel[i] * dt - dx
        pos[i + 1] += (vel[i + 1] -= 9.81 * dt) * dt
        pos[i + 2] += vel[i + 2] * dt - dz
        clearance[i / 3] = pos[i + 1]
      }
      points.attributes.clearance.needsUpdate = points.attributes.position.needsUpdate = true
    },
  }
}
