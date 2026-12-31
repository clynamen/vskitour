// @ts-check
import { span, joint } from './skier-rig-math.js'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createSkierContacts } from './skier-contacts.js'
import { createRagdoll } from './skier-ragdoll.js'
import { descentTarget, kickTurnTarget } from './skier-pose.js'
import { debugDefaults } from '../sim/debug-state.js'
import { halfStance, skiTravel } from '../sim/slope.js'
import { looks } from '../sim/outfits.js'
import { V, up, right, fabric, wardrobe, add, group, fits, buildRigTemplate } from './skier-rig.js'
// The shared tourer.glb load: started on the first tourer() call that passes
// no explicit model and reused by every later default call. Hoisted out of
// the parameter default into an explicit lazy loader so the module-level
// cache is visible instead of hidden inside the signature (same semantics:
// load once, share the promise).
let libraryPromise
function loadLibrary() {
  return (libraryPromise ??= new GLTFLoader().loadAsync('assets/tourer.glb'))
}
export async function tourer(scene, model = loadLibrary(), debugState = debugDefaults) {
  const { scene: library } = await model
  const { base, body, head, bag, hat, parts, sides, dress } = assembleRig(
    scene,
    library,
    debugState,
  )
  let look = looks[0]
  const descent = { cross: 0, flex: 0 }
  const center = V()
  function pose(t, state, fall = 0, slipDistance = 0, fit = fits[look.sex]) {
    const { rise, bank, heading } = state
    // Solve the joints in the skier’s frame before turning onto the contour.
    base.position.set(0, 0, 0)
    base.rotation.set(0, 0, 0)
    body.scale.y = fit.height
    const bob = Math.cos(2 * t)
    body.position.set(
      0.03 * Math.sin(t) - 0.05 * bank,
      0.999 - 0.078 * Math.abs(bank) - 0.085 * rise - 0.017 * bob - (0.485 - 0.105 * rise) * fall,
      0.017 + 0.124 * fall,
    )
    body.rotation.set(
      -0.245 - 0.34 * rise + 0.024 * Math.sin(2 * t) - (0.77 - 0.35 * rise) * fall,
      0.122 * Math.cos(t),
      0.037 * Math.sin(t) + 0.14 * bank,
    )
    head.rotation.set(
      0.29 + 0.38 * rise + 0.021 * Math.sin(t * 2),
      -0.105 * Math.cos(t) + 0.09 * Math.sin(t * 0.23),
      0,
    )
    const pivot = state.pivot
    if (pivot) {
      const load = pivot.inside + pivot.outside
      body.position.x += 0.094 * pivot.shift
      body.position.y -= 0.036 * load + 0.094 * bank * pivot.shift
      body.rotation.y += 0.5 * pivot.spread - 0.065 * pivot.side * load
      body.rotation.z -= 0.105 * pivot.shift
      head.rotation.y -= 0.135 * pivot.side * load
    }
    const run = state.run
    if (run) {
      descentTarget(run, descent)
      const { pitch, angle, edge, pressure } = run
      const { cross, flex } = descent
      body.position.set(-0.19 * cross - 0.32 * edge, 0.88 - flex, 0.087 + 0.12 * pressure)
      body.rotation.set(
        (run.tuck ? -0.72 : -0.43) - 0.13 * pressure + 0.45 * pitch * Math.cos(angle),
        -0.45 * angle,
        0.23 * cross + 0.21 * edge,
      )
      head.rotation.set(0.35, -0.32 * angle, -0.16 * edge)
      if (run.push) {
        const weight = run.push * run.pushSide
        body.position.x -= 0.106 * weight
        body.position.y -= 0.079 * run.push
        body.rotation.x -= 0.115 * run.push
        body.rotation.y -= 0.18 * weight
        body.rotation.z += 0.13 * weight
        head.rotation.y += 0.14 * weight
      }
    }
    const turn = state.turn
    if (turn) {
      const { blend, lean, from, yaw } = turn
      kickTurnTarget(turn, center)
      center.applyAxisAngle(up, -yaw)
      // Start the low-pass from the walking pose so the blend-in glides too.
      // A new turn rewinds time, which re-initializes; unrelated poses between
      // turns leave the target untouched so rigs given the same turn history
      // stay in sync. A paused turn (time not advancing) keeps its target.
      if (!smoothCenter || turn.time < smoothTime) smoothCenter = body.position.clone()
      else if (turn.time > smoothTime) {
        const dtFrame = Math.min(0.1, (turn.time - smoothTime) * turn.duration)
        smoothCenter.lerp(center, 1 - Math.exp(-4.5 * dtFrame))
      }
      smoothTime = turn.time
      body.position.lerp(smoothCenter, blend)
      const mix = (a, b) => T.MathUtils.lerp(a, b, blend)
      body.rotation.set(
        mix(body.rotation.x, -0.24 - 0.05 * Math.abs(lean)),
        mix(body.rotation.y, from * 0.17),
        mix(body.rotation.z, -0.07 * lean),
      )
      head.rotation.set(
        mix(head.rotation.x, 0.31),
        mix(head.rotation.y, from * 0.32),
        mix(head.rotation.z, 0),
      )
    }
    if (state.jump) {
      const { flex } = state.jump
      body.position.y -= 0.2 * flex
      body.position.z += 0.09 * flex
      body.rotation.x -= 0.33 * flex
      head.rotation.x += 0.26 * flex
    }
    const reachDrop = Math.max(...sides.map((side) => side.placeSki(t, state, fall, fit)))
    if (reachDrop > 0) body.position.y -= reachDrop
    sides.forEach((side) => side.articulate(t, state, fall, fit))
    base.position.set(0, -state.grade * slipDistance, slipDistance)
    if (run) {
      base.position.set(run.lag, 0, 0)
      base.rotation.set(run.pitch, run.yaw, 0, 'YXZ')
      base.rotateY(Math.PI + run.angle)
    } else {
      base.rotation.y = (state.terrainYaw || 0) + (turn ? turn.yaw : (-heading * Math.PI) / 2)
      if (state.terrainYaw) base.position.applyAxisAngle(up, state.terrainYaw)
    }
    if (state.jump) base.position.y += state.jump.height
    return base.position
  }
  // Keep the entry stance for the get-up blend.
  const last = { t: 0, state: null }
  // Pelvis target low-pass during kick turns: the support point swings between
  // the wide-stance skis as each lift ramps, and chasing it raw reads as a
  // jump. Smoothing is in turn time, so it is frame-rate independent. Legs are
  // re-solved by IK from the hips to the fixed ski placements, so this cannot
  // stretch legs or move skis.
  let smoothCenter = null,
    smoothTime = 0
  function stride(t, state, fall = 0, offset = 0) {
    last.t = t
    last.state = state
    return pose(t, state, fall, offset)
  }
  const rig = { base, sides, hat, head, body, bag }
  const contacts = createSkierContacts(rig, last, debugState)
  function recoverPose() {
    const { t, state } = last
    const run = state.run
      ? { ...state.run, speed: 0, edge: 0, pressure: 0, push: 0, lift: 0, tuck: false }
      : null
    pose(t, { ...state, run, jump: null, pace: 0 })
  }
  stride.ragdoll = (kick, onImpact, snow) =>
    createRagdoll(rig, fits[look.sex], kick, onImpact, snow, stride.capture, recoverPose)
  // Capture articulated transforms, before changing stance.
  stride.capture = () => {
    const joints = []
    base.traverse((o) => {
      if (o.isGroup || o.isMesh)
        joints.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()])
    })
    return (progress) => {
      if (progress >= 1) return
      for (const [o, p, q, s] of joints) {
        o.position.lerp(p, 1 - progress)
        o.quaternion.slerp(q, 1 - progress)
        o.scale.lerp(s, 1 - progress)
      }
      const lift = Math.sin(progress * Math.PI)
      base.position.y += 0.09 * lift
    }
  }
  // A detached rig solves one stride at a time in local coordinates.
  // Copies share merged geometries and only need the moving joints transferred.
  stride.setLook = (next) => {
    look = next
    dress(parts, look)
    body.scale.y = fits[look.sex].height
  }
  stride.companion = (color) => createCompanion(color, look, base, dress, pose, contacts)
  bindRigDebug(stride, parts, base)
  stride.root = base
  return Object.assign(stride, contacts)
}

// Each side owns its joints and scratch vectors for the lifetime of the rig.
function createRigSide(s, base, body, template, attachMerged, debugState) {
  const ski = group(base, s * halfStance, 0, 0)
  attachMerged(ski, template.bones['ski_' + s])
  const boot = group(ski, 0, 0.072, -0.144)
  attachMerged(boot, template.bones['boot_' + s])
  const thigh = group(base),
    shin = group(base)
  attachMerged(thigh, template.bones['thigh_' + s])
  attachMerged(shin, template.bones['shin_' + s])
  const kneecap = group(base)
  attachMerged(kneecap, template.bones['kneecap_' + s])
  const arm = group(base),
    fore = group(base)
  attachMerged(arm, template.bones['arm_' + s])
  attachMerged(fore, template.bones['fore_' + s])
  const hand = group(base)
  attachMerged(hand, template.bones['hand_' + s])
  const pole = group(base)
  attachMerged(pole, template.bones['pole_' + s])
  const ankle = V(),
    kneeAxis = V()
  let airborne = false
  function placeSki(t, { rise, bank, reach, run, turn, pivot, jump, pace = 1 }, fall, fit) {
    airborne = jump?.height > 0
    const phase = t + (s < 0 ? Math.PI : 0)
    const z = reach * skiTravel(phase) * (1 - fall) * pace
    const x = s * (halfStance + 0.045 * fall)
    const edge = Math.atan(bank) * 0.72
    ski.position.set(x, -rise * z - bank * x + 0.014 * Math.abs(bank), z)
    ski.rotation.set(Math.atan(rise), 0, -edge, 'XYZ')
    boot.rotation.x = -(0.29 + 0.48 * rise) * Math.max(0, Math.sin(phase - 1.6)) * (1 - fall) * pace
    if (run) {
      const { angle, edge } = run
      // Lock both heels, edge the parallel skis and lead with the uphill foot.
      ski.position.set(s * 0.156, 0.046 * Math.abs(Math.sin(edge)), -s * 0.066 * Math.sin(angle))
      ski.rotation.set(0, 0, edge)
      boot.rotation.x = 0
      if (run.push) {
        const pushing = s === run.pushSide
        const reach = run.push * (pushing ? 1 : -0.32)
        // Open the pushing ski, roll onto the inside edge, then lift it
        // clear on recovery. The supporting ski glides under the hips.
        ski.position.x += s * 0.235 * reach
        ski.position.z += 0.24 * reach
        ski.rotation.y = -s * run.push * (pushing ? 0.36 : 0.09)
        if (pushing) {
          ski.rotation.z += s * 0.28 * run.push
          ski.position.y += 0.015 * run.push + 0.116 * run.lift
          ski.rotation.x += 0.06 * run.lift
          airborne = airborne || run.lift > 0.12
        }
      }
    }
    kneeAxis.set(0.045 * s - (run?.edge ?? 0) * 0.62, 0, -1)
    if (pivot) {
      // The base follows the leading ski. Counter-rotate the other foot
      // about the skier's centre, keeping its binding fixed in world space.
      const first = s === pivot.side
      const yaw = first ? 0 : pivot.spread
      const lift = first ? pivot.inside : pivot.outside
      const sin = Math.sin(yaw),
        cos = Math.cos(yaw)
      const grade = rise * cos + bank * sin,
        cross = bank * cos - rise * sin
      ski.position.set(x * cos, -cross * x + 0.014 * Math.abs(cross) + 0.105 * lift, -x * sin)
      ski.rotation.set(Math.atan(grade) + 0.044 * lift, yaw, -0.72 * Math.atan(cross), 'YXZ')
      kneeAxis.applyAxisAngle(up, yaw)
      boot.rotation.x = -0.1 * lift
      airborne = airborne || lift > 0
    }
    if (turn) {
      const { grade, yaw, blend } = turn
      const leg = turn.leg(s)
      // Transform from slope coordinates into the pelvis frame for IK.
      const target = V(leg.x, -grade * leg.z + leg.height, leg.z).applyAxisAngle(up, -yaw)
      const pitch = Math.atan(grade * Math.cos(leg.skiYaw))
      const bank = -grade * Math.sin(leg.skiYaw)
      const orientation = new T.Quaternion()
        .setFromAxisAngle(up, leg.skiYaw - yaw)
        .multiply(new T.Quaternion().setFromAxisAngle(right, pitch))
        .multiply(new T.Quaternion().setFromAxisAngle(V(0, 0, 1), -0.72 * Math.atan(bank)))
        .multiply(new T.Quaternion().setFromAxisAngle(right, leg.kick))
      ski.position.lerp(target, blend)
      ski.quaternion.slerp(orientation, blend)
      boot.rotation.x = T.MathUtils.lerp(boot.rotation.x, -0.14 * leg.lift, blend)
      kneeAxis.applyAxisAngle(up, (leg.skiYaw - yaw) * blend * 0.77)
      // A swung ski is off the snow: break its groove like a pivot lift.
      airborne = airborne || leg.lift > 0
    }
    // The base and lower sidewall cut into the powder. Keep tip rocker,
    // raised kickturns and skating recovery clear of the surface.
    ski.position.y -= debugState.skiSink
    boot.localToWorld(ankle.set(0, 0.122, 0.216))
    if (turn) {
      const leg = turn.leg(s)
      const groundW = 1 - T.MathUtils.smoothstep(leg.lift, 0, 0.25)
      if (groundW > 0) {
        const h = body.localToWorld(V(fit.hip * s, -0.038, 0))
        const horizontal = (ankle.x - h.x) ** 2 + (ankle.z - h.z) ** 2
        const reachY = Math.sqrt(Math.max(0, 0.853 ** 2 - horizontal))
        return Math.max(0, h.y - ankle.y - reachY) * turn.blend * groundW
      }
    }
    return 0
  }
  function articulate(t, { rise, bank, reach, run, turn, pivot, jump, pace = 1 }, fall, fit) {
    const p = ((t + (s < 0 ? Math.PI : 0)) % (2 * Math.PI)) / (2 * Math.PI)
    const hip = body.localToWorld(V(fit.hip * s, -0.038, 0))
    const knee = joint(ankle, hip, kneeAxis, 0.43, 0.433)
    kneecap.position.copy(knee)
    span(shin, ankle, knee, 0.42)
    span(thigh, knee, hip, 0.433)
    const q = (p + 0.5) % 1
    const slide = pace * (q < 0.5 ? 4 * q - 1 : Math.cos((q - 0.5) * 2 * Math.PI))
    const lift = (0.12 + 0.05 * rise) * Math.max(0, -Math.sin(q * Math.PI * 2)) * (1 - fall) * pace
    const poleX = s * (0.385 + 0.12 * fall)
    const poleZ = (0.036 + reach * slide) * (1 - fall) - 0.28 * fall
    const tip = V(poleX, -rise * poleZ - bank * poleX - 0.047 + lift, poleZ)
    if (pivot) {
      const first = s === pivot.side
      const yaw = first ? 0 : pivot.spread
      const lift = first ? pivot.inside : pivot.outside
      tip.applyAxisAngle(up, yaw)
      tip.y = -rise * tip.z - bank * tip.x - 0.047 + 0.14 * lift
    }
    const shoulder = body.localToWorld(V(s * fit.shoulder, 0.449, 0))
    const grip = V(s * 0.323, 0, shoulder.z - 0.296 + 0.17 * slide)
    // Let the uphill hand choke down on the shaft during a traverse.
    const length = 1.22 + 0.28 * bank * s - 0.15 * rise
    grip.y =
      tip.y + Math.sqrt(Math.max(0.01, length ** 2 - (tip.x - grip.x) ** 2 - (tip.z - grip.z) ** 2))
    // Brace uphill as the tips drag along the snow behind the skier.
    const brace = V(0.405 * s, 0.68 * rise + 0.16, -0.68)
    const trail = Math.sqrt(length ** 2 - 0.16 ** 2) / Math.hypot(1, rise)
    tip.lerp(V(0.48 * s, (0.68 - trail) * rise, -0.68 + trail), fall)
    grip.lerp(brace, fall)
    if (run) {
      // Reach with the inside hand at the edge change, then trail the pole.
      const plant = Math.max(0, s * Math.sin(run.phase)) ** 8 * Math.min(1, run.speed / 2)
      grip.copy(shoulder).add(V(s * 0.188, -0.275 - 0.06 * plant, -0.312 - 0.108 * plant))
      if (run.push) {
        grip.z += s * run.pushSide * 0.29 * run.push
        grip.y -= 0.055 * run.push
      }
      const lift = 0.12 * (1 - plant)
      const height = grip.y - lift
      const reach = Math.sqrt(Math.max(0.01, 1.21 ** 2 - height ** 2))
      const swing = 0.25 + 1.46 * plant
      tip.set(grip.x + s * reach * Math.sin(swing), lift, grip.z + reach * Math.cos(swing))
    }
    if (jump) {
      // Swing the baskets back when unweighting, keeping the poles rigid.
      const lift = Math.min(1, jump.height * 3)
      grip.copy(shoulder).add(V(s * (0.19 + 0.085 * lift), -0.25 + 0.08 * lift, -0.31))
      tip.copy(grip).add(V(0.16 * s, -0.94 + 0.34 * lift, 0.63 + 0.34 * lift).setLength(1.21))
    }
    if (turn) {
      const { yaw, grade, shift, blend, from, transfer } = turn
      const replant = s === from ? transfer : 0
      const plantZ = s === from ? 0.23 - 0.64 * replant : -0.43
      const plant = V(0.68 * s, -grade * (plantZ + shift) - 0.035, plantZ + shift).applyAxisAngle(
        up,
        -yaw,
      )
      plant.y += 0.15 * Math.sin(Math.PI * replant)
      const handTarget = shoulder.clone().add(V(s * 0.14, -0.24, -0.26))
      // Brace with the poles and keep the hands close to the torso.
      handTarget.lerp(plant.clone().setY(handTarget.y), 0.24)
      handTarget.y += 0.045 * (1 - 2 * transfer) * s * from
      tip.lerp(plant, blend)
      grip.lerp(handTarget, blend)
    }
    const elbowAxis = V(0.49 * s, -1, 0.86)
    const elbow = joint(grip, shoulder, elbowAxis, 0.315, 0.315)
    span(arm, elbow, shoulder, 0.307)
    span(fore, grip, elbow, 0.283)
    hand.position.copy(grip)
    span(pole, tip, grip, 1.24)
    pole.scale.y = turn
      ? tip.distanceTo(grip) / 1.24
      : run || jump
        ? 1.21 / 1.24
        : T.MathUtils.lerp(length, tip.distanceTo(grip), fall) / 1.24
  }
  return {
    s,
    shin,
    thigh,
    arm,
    fore,
    pole,
    ski,
    boot,
    hand,
    kneecap,
    placeSki,
    articulate,
    get airborne() {
      return airborne
    },
  }
}

function assembleRig(scene, library, debugState) {
  const template = buildRigTemplate(library, 'male')
  const initial = wardrobe(looks[0])
  const parts = []
  function attachMerged(parent, entries) {
    for (const { geometry, kind, key, index, detailOnly } of entries) {
      const m = add(parent, new T.Mesh(geometry, initial[kind]))
      Object.assign(m.userData, { key, index, kind, detailOnly })
      parts.push(m)
    }
  }
  function dress(meshes, look) {
    const { bones } = buildRigTemplate(library, look.sex)
    const materials = wardrobe(look)
    for (const m of meshes) {
      const { key, index, kind } = m.userData
      m.geometry = bones[key][index].geometry
      m.material = materials[kind]
    }
  }
  const base = group(scene),
    body = group(base),
    head = group(body, 0, 0.564, -0.032)
  const bag = group(body, 0, -0.017, 0.222)
  const hat = group(head, 0, 0.188, 0)
  hat.rotation.x = -0.04
  hat.scale.setScalar(0.91)
  bag.userData.locator = hat.userData.locator = true
  attachMerged(body, template.bones.body)
  attachMerged(head, template.bones.head)
  const sides = [-1, 1].map((s) => createRigSide(s, base, body, template, attachMerged, debugState))
  return { base, body, head, bag, hat, parts, sides, dress }
}

function createCompanion(color, look, base, dress, pose, contacts) {
  const jacket = color === undefined ? null : fabric(color, 0.075, looks[0].outfit)
  const joints = [],
    details = [],
    meshes = []
  let appearance = look
  function copy(source) {
    const node = source.clone(false)
    if (jacket && source.userData.kind === 'shell') node.material = jacket
    if (source.isMesh) meshes.push(node)
    if (source.userData.detailOnly) details.push(node)
    if (source.isGroup || source.parent === base) joints.push([source, node])
    for (const child of source.children) {
      if (child.userData.locator) continue
      node.add(copy(child))
    }
    return node
  }
  const root = new T.Group()
  root.add(copy(base))
  let shadowEnabled = true
  function setShadow(enabled) {
    const on = !!enabled
    if (on === shadowEnabled) return
    shadowEnabled = on
    for (const mesh of meshes) mesh.castShadow = on
  }
  return {
    root,
    setShadow,
    setLook(next) {
      appearance = next
      dress(meshes, appearance)
    },
    update(phase, state, height, near = true) {
      pose(phase, state, 0, 0, fits[appearance.sex])
      if (height && !state.turn) contacts.settle(height)
      for (const [from, to] of joints) {
        to.position.copy(from.position)
        to.quaternion.copy(from.quaternion)
        to.scale.copy(from.scale)
      }
      for (const part of details) part.visible = !!near
    },
  }
}

function bindRigDebug(stride, parts, base) {
  // Debug visual aids (Menu → Settings → Debug). Color-coded materials
  // highlight specific body parts; visibility toggle isolates the skier
  // from the environment. Original materials are preserved for reversibility.
  const debugMaterials = {
    ski: new T.MeshBasicMaterial({ color: 0xff00ff }), // magenta
    boot: new T.MeshBasicMaterial({ color: 0xff8800 }), // orange
    pole: new T.MeshBasicMaterial({ color: 0xffff00 }), // yellow
    body: new T.MeshBasicMaterial({ color: 0x00ffff }), // cyan
    head: new T.MeshBasicMaterial({ color: 0xff0000 }), // red
    limb: new T.MeshBasicMaterial({ color: 0x00ff00 }), // green
  }
  const allOriginalMaterials = new Map(parts.map((m) => [m, m.material]))
  const skiMeshes = parts.filter((m) => m.userData.key?.startsWith('ski_'))
  let debugColorActive = false
  let allDebugColorActive = false
  let shadowsActive = true

  function materialForKey(key) {
    if (key?.startsWith('ski_')) return debugMaterials.ski
    if (key?.startsWith('boot_')) return debugMaterials.boot
    if (key?.startsWith('pole_')) return debugMaterials.pole
    if (key === 'body') return debugMaterials.body
    if (key === 'head') return debugMaterials.head
    return debugMaterials.limb
  }

  stride.setDebugColor = (enabled) => {
    const on = !!enabled
    if (on === debugColorActive) return
    debugColorActive = on
    for (const mesh of skiMeshes) {
      mesh.material = on ? debugMaterials.ski : allOriginalMaterials.get(mesh)
    }
  }
  stride.setAllDebugColor = (enabled) => {
    const on = !!enabled
    if (on === allDebugColorActive) return
    allDebugColorActive = on
    for (const mesh of parts) {
      mesh.material = on ? materialForKey(mesh.userData.key) : allOriginalMaterials.get(mesh)
    }
  }
  stride.setVisible = (enabled) => {
    base.visible = !!enabled
  }
  stride.setShadows = (enabled) => {
    const on = !!enabled
    if (on === shadowsActive) return
    shadowsActive = on
    for (const mesh of parts) mesh.castShadow = on
  }
}
