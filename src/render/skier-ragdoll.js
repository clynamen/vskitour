// @ts-check
import { span } from './skier-rig-math.js'
import * as T from 'three'
import { V, up } from './skier-rig.js'

export function createRagdoll(
  { base, sides, body, hat, head },
  fit,
  { kickX, kickZ, spin = 0, launch = 0 },
  onImpact,
  snow,
  capture,
  recoverPose,
) {
  const particles = [],
    links = []
  base.updateMatrixWorld(true)
  function point(part, x, y, z, radius, mass) {
    const p = V(x, y, z).applyMatrix4(part.matrixWorld)
    const lever = p.y - 0.66
    const lift = launch ? launch - kickX * p.x - kickZ * p.z : 0
    const v = V(kickX * lever + spin * p.z, lift, -spin * p.x + kickZ * lever).clampLength(0, 10)
    const node = { p, v, old: p.clone(), radius, inv: 1 / mass }
    particles.push(node)
    return node
  }
  function link(a, b, min = a.p.distanceTo(b.p), max = min) {
    links.push({ a, b, min, max, ratio: a.inv / (a.inv + b.inv) })
  }
  const pelvis = point(body, 0, 0, 0, 0.175, 15)
  const helmet = point(hat, 0, 0, 0, 0.145, 5)
  const trunk = [pelvis]
  const limbs = sides.map((side) => {
    const { s, hand, kneecap, boot, ski, arm, pole } = side
    const hip = point(body, s * fit.hip, -0.038, 0, 0.13, 4)
    const shoulder = point(body, s * fit.shoulder, 0.449, 0, 0.14, 9)
    trunk.push(hip, shoulder)
    const knee = point(kneecap, 0, 0, 0, 0.09, 5)
    const foot = point(boot, 0, 0.122, 0.216, 0.13, 3)
    const toe = point(ski, 0, 0.02, -0.79, 0.02, 1)
    const tail = point(ski, 0, 0.02, 0.72, 0.02, 1)
    const elbow = point(arm, 0, 0, 0, 0.07, 2)
    const grip = point(hand, 0, 0, 0, 0.06, 1)
    const tip = point(pole, 0, 0, 0, 0.01, 0.3)
    link(hip, knee, 0.433)
    link(knee, foot, 0.43)
    link(hip, foot, 0.32, 0.858)
    link(shoulder, elbow, 0.315)
    link(elbow, grip, 0.315)
    link(shoulder, grip, 0.19, 0.625)
    link(grip, tip)
    link(toe, tail)
    link(foot, toe)
    link(foot, tail)
    link(knee, toe, 0.54, 1.18)
    link(helmet, shoulder, 0.32, 0.39)
    link(grip, helmet, 0.21, 1)
    return { side, hip, shoulder, knee, foot, toe, tail, elbow, grip, tip }
  })
  for (let i = 0; i < trunk.length; i++) for (let j = 0; j < i; j++) link(trunk[i], trunk[j])
  link(helmet, pelvis, 0.69, 0.76)
  link(limbs[0].knee, limbs[1].knee, 0.17, 0.78)
  link(limbs[0].foot, limbs[1].foot, 0.16, 1.25)
  const normal = V(),
    delta = V(),
    center = V()
  const mass = particles.reduce((total, node) => total + 1 / node.inv, 0)
  const slide = V(),
    axis = V(),
    tangent = V()
  function step(h, wall) {
    // Couple downhill travel to angular velocity around the centre of
    // mass. Ground friction drives the roll, losing grip as speed falls.
    const speed = slide.length()
    if (speed > 0.4) {
      center.set(0, 0, 0)
      let grounded = false
      for (const { p, inv, radius } of particles) {
        center.addScaledVector(p, 1 / (mass * inv))
        if (inv < 1 && p.dot(normal) < radius + 0.045) grounded = true
      }
      axis.crossVectors(normal, slide).normalize()
      let inertia = 0,
        momentum = 0
      for (const { p, v, inv } of particles) {
        tangent.subVectors(p, center).crossVectors(axis, tangent)
        inertia += tangent.lengthSq() / inv
        momentum += v.dot(tangent) / inv
      }
      // Contact drives angular momentum toward a rolling speed. In the
      // air, compensate only for damping of the internal joint velocities.
      const omega = momentum / Math.max(0.001, inertia)
      const change = grounded ? (Math.min(7, speed) - omega) * (1 - Math.exp(-11 * h)) : omega * h
      for (const { p, v } of particles) {
        tangent.subVectors(p, center).crossVectors(axis, tangent)
        v.addScaledVector(tangent, change)
      }
    }
    for (const { p, v, old } of particles) {
      old.copy(p)
      v.multiplyScalar(Math.exp(-1.3 * h))
      if (launch) v.y -= 9.81 * h
      else v.addScaledVector(normal, -9.81 * normal.y * h)
      p.addScaledVector(v, h)
    }
    for (let pass = 0; pass < 8; pass++) {
      for (const { a, b, min, max, ratio } of links) {
        delta.subVectors(b.p, a.p)
        const d = delta.length()
        if (d < 1e-8 || (d >= min && d <= max)) continue
        delta.multiplyScalar(1 - T.MathUtils.clamp(d, min, max) / d)
        a.p.addScaledVector(delta, ratio)
        b.p.addScaledVector(delta, ratio - 1)
      }
      for (const node of particles) {
        const { p, radius } = node
        if (wall?.base !== undefined) {
          // A rounded rock has an upward contact normal near its crest.
          // Project penetrations out of the expanded ellipsoid, then let
          // gravity pull the joints back down on the far side.
          const r = wall.radius + radius,
            b = wall.height + radius
          const x = p.x - wall.x,
            z = p.z - wall.z,
            y = p.y - wall.base + 0.13 * wall.height
          const d = (x * x + z * z) / (r * r) + (y * y) / (b * b)
          if (d < 1 && launch && wall.crossing) {
            p.y = wall.base - 0.13 * wall.height + b * Math.sqrt(1 - (x * x + z * z) / (r * r))
          } else if (d < 1) {
            delta.set(x / (r * r), y / (b * b), z / (r * r))
            p.addScaledVector(
              delta,
              Math.min(0.2, ((1 - d) * 0.5) / Math.max(1e-6, delta.lengthSq())),
            )
          }
        } else if (wall && p.y < wall.height + radius) {
          const x = p.x - wall.x,
            z = p.z - wall.z,
            r = wall.radius + radius
          const d = Math.hypot(x, z)
          if (d < r && d > 1e-6) {
            p.x += x * (r / d - 1)
            p.z += z * (r / d - 1)
          }
        }
        const depth = radius - p.dot(normal)
        // One impulse on first body contact. Ignore already planted skis,
        // pole tips and the subsequent bounces of a sliding skier.
        if (onImpact && depth > 0 && (trunk.includes(node) || node === helmet)) {
          const inward = Math.max(0, -node.v.dot(normal))
          onImpact(p.x, p.z, inward)
          onImpact = null
        }
        p.addScaledVector(normal, Math.max(0, depth))
      }
    }
    center.set(0, 0, 0)
    for (const { p, inv } of particles) center.addScaledVector(p, 1 / (mass * inv))
    // On the crest follow the horizontal path. Recentring along the
    // incline here would push the body back into the rock every step.
    if (launch) center.setY(0).clampLength(0, h * 10)
    else center.projectOnPlane(normal).clampLength(0, h * 1.6)
    for (const { p, old, v, radius } of particles) {
      p.sub(center)
      v.subVectors(p, old)
        .multiplyScalar(1 / h)
        .clampLength(0, 12)
      // Moving the obstacle through the skier frame is a positional
      // correction. Do not convert the full correction into launch speed.
      if (wall?.base !== undefined) {
        const upward = launch ? v.y : v.dot(normal)
        const limit = 2.4 + Math.min(1, launch * 0.3)
        if (upward > limit) v.addScaledVector(launch ? up : normal, limit - upward)
      }
      if (p.dot(normal) <= radius + 0.001) {
        // A grounded limb lags the moving centre, generating rolling torque.
        v.multiplyScalar(Math.exp(-14 * h)).addScaledVector(slide, -4 * h)
      }
    }
  }
  const x = V(),
    y = V(),
    z = V(),
    basis = new T.Matrix4()
  function renderBody() {
    base.position.set(0, 0, 0)
    base.quaternion.identity()
    body.position.copy(pelvis.p)
    x.subVectors(limbs[1].shoulder.p, limbs[0].shoulder.p).normalize()
    y.addVectors(limbs[1].shoulder.p, limbs[0].shoulder.p).multiplyScalar(0.5).sub(pelvis.p)
    z.crossVectors(x, y).normalize()
    y.crossVectors(z, x)
    body.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, z))
    delta.subVectors(helmet.p, pelvis.p).applyQuaternion(body.quaternion.clone().invert())
    delta.sub(head.position).normalize()
    head.quaternion
      .setFromUnitVectors(up, delta)
      .rotateTowards(new T.Quaternion(), Math.max(0, up.angleTo(delta) - 0.6))
    for (const { side, hip, shoulder, knee, foot, toe, tail, elbow, grip, tip } of limbs) {
      const { ski, boot, shin, thigh, kneecap, arm, fore, hand, pole } = side
      z.subVectors(tail.p, toe.p).normalize()
      y.subVectors(foot.p, toe.p).projectOnPlane(z).normalize()
      x.crossVectors(y, z)
      ski.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, z))
      ski.position.copy(foot.p).addScaledVector(y, -0.194).addScaledVector(z, -0.072)
      boot.rotation.x = 0
      kneecap.position.copy(knee.p)
      span(shin, foot.p, knee.p, 0.42)
      span(thigh, knee.p, hip.p, 0.433)
      span(arm, elbow.p, shoulder.p, 0.307)
      span(fore, grip.p, elbow.p, 0.283)
      hand.position.copy(grip.p)
      span(pole, tip.p, grip.p, 1.24)
    }
  }
  // Sweep each grounded body part independently in fixed snow coordinates.
  // Break the stroke on lift-off, even when another limb stays planted.
  function traceFall() {
    for (const node of particles) {
      const { p, radius } = node
      if (p.dot(normal) > radius + 0.001) {
        node.markX = node.markZ = undefined
        continue
      }
      const x = p.x - snow.offset.x
      const z = p.z - snow.offset.y
      const sweep = node.markX !== undefined && Math.hypot(x - node.markX, z - node.markZ) < 2
      snow.tracks.groove(
        sweep ? node.markX : x,
        sweep ? node.markZ : z,
        x,
        z,
        radius < 0.02 ? 0.025 : Math.max(0.05, radius),
      )
      node.markX = x
      node.markZ = z
    }
  }
  let blend,
    remaining = 0
  return (dt, slope, recover, wall, velocity) => {
    if (!blend) {
      normal.set(-slope.dx, 1, -slope.dz).normalize()
      if (velocity)
        slide.set(velocity.vx, velocity.vx * slope.dx + velocity.vz * slope.dz, velocity.vz)
      remaining += dt
      while (remaining >= 1 / 120) {
        step(1 / 120, wall)
        remaining -= 1 / 120
      }
      if (snow && dt > 0) traceFall()
      renderBody()
      if (recover > 0) blend = capture()
    }
    if (blend) {
      recoverPose()
      blend(recover)
    }
    return base.position
  }
}
