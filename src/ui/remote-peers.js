// @ts-check
import * as T from 'three'
import { halfStance, motion, wrapQuarterTurns } from '../sim/slope.js'
import { beginKick, kickDuration, sampleKick } from '../sim/kickturn.js'
import { contactPitch, wrapAngle, fallLine } from '../sim/descent.js'
import { looks } from '../sim/outfits.js'

export const PLAYER_COLORS = [
  0xe85a4f, 0x16a085, 0xf39c12, 0x3b82f6, 0xa855f7, 0xec4899, 0x84cc16, 0x06b6d4, 0xf97316,
  0x6366f1,
]
export const PLAYER_HEX = PLAYER_COLORS.map((c) => '#' + c.toString(16).padStart(6, '0'))

function makeNameTag(name, colorHex) {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 72
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.font = '600 26px -apple-system,BlinkMacSystemFont,sans-serif'
  const text = String(name || 'Skier').slice(0, 20)
  const textW = Math.min(248, ctx.measureText(text).width)
  const padX = 18,
    dotR = 7,
    gap = 10
  const pillW = Math.min(canvas.width - 8, Math.ceil(padX * 2 + dotR * 2 + gap + textW))
  const pillH = 46
  const x = (canvas.width - pillW) / 2,
    y = (canvas.height - pillH) / 2,
    r = pillH / 2
  ctx.fillStyle = 'rgba(11,29,46,0.84)'
  ctx.strokeStyle = 'rgba(255,255,255,0.34)'
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.roundRect(x, y, pillW, pillH, r)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = colorHex || '#72e8d2'
  ctx.beginPath()
  ctx.arc(x + padX + dotR, canvas.height / 2, dotR, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#f4f9ff'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(text, x + padX + dotR * 2 + gap, canvas.height / 2 + 1, 248)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.minFilter = T.LinearFilter
  const mat = new T.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  })
  const sprite = new T.Sprite(mat)
  sprite.position.set(0, 2.22, 0)
  sprite.renderOrder = 4
  return { sprite, tex, mat }
}

function disposeTag(tag) {
  if (!tag) return
  tag.tex.dispose()
  tag.mat.dispose()
}

/**
 * Per-peer remote state (one entry of the `remotes` map). Wire-field names
 * (`x`, `z`, `h`, `m`, `p`, `ph`, `sp`, `an`, `ed`, `pu`, `ps`, `li`, `tk`,
 * `j`, `kt`, `look`) are protocol — do not rename them.
 *
 * Interpolated pairs: the `t`-prefixed field is the **target mirror** — the
 * latest value received on the wire, written by `applyState`. The unprefixed
 * twin is the **current** value that `update` advances toward the target each
 * frame: `x`/`tx`, `z`/`tz`, `h`/`th`, `p`/`tp`, `ph`/`tph`, `an`/`tan`,
 * `ed`/`ted`, `pu`/`tpu`, `li`/`tli` (and `height`/`flex` toward the `jump`
 * mirror). Single fields (`m`, `sp`, `ps`, `tk`, `jump`) are used as
 * received, without interpolation.
 *
 * @typedef {object} RemotePeer
 * @property {string} id peer id (room-scoped)
 * @property {string} name display name
 * @property {number} color PLAYER_COLORS slot index
 * @property {any} rig companion rig facade
 * @property {{sprite: any, tex: any, mat: any} | null} tag name-tag sprite resources
 * @property {boolean} hasPose whether any pose has been received yet
 * @property {number} x current world x (m)
 * @property {number} z current world z (m)
 * @property {number} tx target world x (m)
 * @property {number} tz target world z (m)
 * @property {number} h current heading (quarter turns, or yaw radians in mode `d`)
 * @property {number} th target heading
 * @property {string} m latest wire mode (`a`|`d`|`k`|`f`)
 * @property {number} p current pace
 * @property {number} tp target pace
 * @property {number} ph current stride phase (radians)
 * @property {number} tph target stride phase (radians)
 * @property {number} sp downhill speed (m/s, used as received)
 * @property {number} an current steering angle (radians)
 * @property {number} tan target steering angle (radians)
 * @property {number} ed current ski edge
 * @property {number} ted target ski edge
 * @property {number} pu current skating push
 * @property {number} tpu target skating push
 * @property {number} ps pushing ski side (-1|0|1, used as received)
 * @property {number} li current lifted-ski amount
 * @property {number} tli target lifted-ski amount
 * @property {number} tk tuck flag 0|1 (used as received)
 * @property {import('../sim/kickturn.js').KickTurn | null} kick re-simulated kick turn
 * @property {number} kickYaw kick-turn axis yaw (radians)
 * @property {number} kickEl locally advanced kick elapsed (s)
 * @property {number} kickTargetEl wire kick elapsed target (s)
 * @property {number} trackId ski-track pair id
 * @property {number} fallT seconds since the fall started
 * @property {number} fallAng current tip-over angle (radians)
 * @property {{x: number, z: number}} fallDir fall-line direction
 * @property {boolean} wasFallen previous frame's fallen flag
 * @property {{x: number, z: number} | null} lastPrint last imprinted track position
 * @property {number} lastSeen performance.now() of the last received pose
 * @property {number} [look] outfit index from the wire
 * @property {boolean} [bound] whether snow.lights.bind ran on the rig
 * @property {{h: number, f: number} | undefined} [jump] latest wire jump mirror
 * @property {number} [height] current interpolated jump height
 * @property {number} [flex] current interpolated jump flex
 */
export function createRemotePeers(scene, companionRig) {
  const group = new T.Group()
  scene.add(group)
  const remotes = new Map() // id -> remote state + 3D rig
  const fallAxis = new T.Vector3()
  let nextTrackId = 16 // NPC walkers use 1..8, local skier 0

  function removeRemote(id) {
    const r = remotes.get(id)
    if (!r) return
    group.remove(r.rig.root)
    disposeTag(r.tag)
    remotes.delete(id)
  }

  function clearRemotes() {
    for (const id of [...remotes.keys()]) removeRemote(id)
  }

  function ensureRemote(info) {
    let r = remotes.get(info.id)
    const colorIdx =
      (((info.color | 0) % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length
    if (!r) {
      const rig = companionRig.companion(PLAYER_COLORS[colorIdx])
      const tag = makeNameTag(info.name, PLAYER_HEX[colorIdx])
      if (tag) rig.root.add(tag.sprite)
      rig.root.visible = false
      group.add(rig.root)
      r = /** @type {RemotePeer} */ ({
        id: info.id,
        name: info.name || 'Skier',
        color: colorIdx,
        rig,
        tag,
        hasPose: false,
        x: 0,
        z: 0,
        tx: 0,
        tz: 0,
        h: 0,
        th: 0,
        m: 'a',
        p: 0,
        tp: 0,
        ph: 0,
        tph: 0,
        sp: 0,
        an: 0,
        tan: 0,
        ed: 0,
        ted: 0,
        pu: 0,
        tpu: 0,
        ps: 0,
        li: 0,
        tli: 0,
        tk: 0,
        kick: null,
        kickYaw: 0,
        kickEl: 0,
        kickTargetEl: 0,
        trackId: nextTrackId++,
        fallT: 0,
        fallAng: 0,
        fallDir: { x: 0, z: 1 },
        wasFallen: false,
        lastPrint: null,
        lastSeen: performance.now(),
      })
      remotes.set(info.id, r)
    } else if (info.name && info.name !== r.name) {
      r.name = info.name
      if (r.tag) {
        r.rig.root.remove(r.tag.sprite)
        disposeTag(r.tag)
      }
      r.tag = makeNameTag(r.name, PLAYER_HEX[r.color])
      if (r.tag) r.rig.root.add(r.tag.sprite)
    }
    if (info.s) applyState(r, info.s)
    return r
  }

  function applyState(r, s) {
    if (!s) return
    if (Number.isInteger(s.look) && looks[s.look] && s.look !== r.look) {
      r.look = s.look
      r.rig.setLook(looks[s.look])
      r.bound = false
    }
    r.lastSeen = performance.now()
    const jump = !r.hasPose || Math.hypot(s.x - r.x, s.z - r.z) > 25
    r.tx = s.x
    r.tz = s.z
    r.th = s.h
    r.m = s.m || 'a'
    r.jump = s.j
    r.tp = s.p || 0
    r.tph = s.ph || 0
    r.sp = s.sp || 0
    r.tan = s.an || 0
    r.ted = s.ed || 0
    r.tpu = s.pu || 0
    r.ps = s.ps || 0
    r.tli = s.li || 0
    r.tk = s.tk ? 1 : 0
    if (jump) {
      r.x = s.x
      r.z = s.z
      r.h = s.h
      r.p = r.tp
      r.ph = r.tph
      r.an = r.tan
      r.ed = r.ted
      r.pu = r.tpu
      r.li = r.tli
      r.hasPose = true
    }
    if (s.m === 'k' && s.kt) {
      if (
        !r.kick ||
        Math.abs(r.kick.relative - s.kt.rel) > 0.02 ||
        Math.abs(r.kickYaw - s.kt.y) > 0.05 ||
        s.kt.el < r.kickEl - 0.25
      ) {
        r.kick = beginKick(s.kt.rel, s.kt.gr, 0)
        r.kick.yaw = s.kt.y
        r.kickYaw = s.kt.y
        r.kickEl = s.kt.el
      }
      r.kickTargetEl = s.kt.el
    } else {
      r.kick = null
    }
  }

  // Advance the interpolated (current) fields toward their target mirrors.
  function interpolateRemote(r, kPos, kAng) {
    r.x = T.MathUtils.lerp(r.x, r.tx, kPos)
    r.z = T.MathUtils.lerp(r.z, r.tz, kPos)
    if (r.m === 'd') r.h += wrapAngle(r.th - r.h) * kAng
    else r.h += wrapQuarterTurns(r.th - r.h) * kAng
    r.p = T.MathUtils.lerp(r.p, r.tp, kPos)
    // The room wraps the stride phase into [0, 2π). Interpolate through the
    // wrap on the shortest arc instead of lerping across the boundary (which
    // would run the gait backward), and force the arc into the direction of
    // travel for ascents so large advances at high playback never reverse.
    let dph = wrapAngle(r.tph - r.ph)
    if (r.m === 'a') {
      if (r.tp > 0.02 && dph < 0) dph += 2 * Math.PI
      else if (r.tp < -0.02 && dph > 0) dph -= 2 * Math.PI
    }
    r.ph += dph * kPos
    r.an += wrapAngle(r.tan - r.an) * kAng
    r.ed = T.MathUtils.lerp(r.ed, r.ted, kAng)
    r.pu = T.MathUtils.lerp(r.pu, r.tpu, kPos)
    r.li = T.MathUtils.lerp(r.li, r.tli, kPos)
    r.height = T.MathUtils.lerp(r.height ?? 0, r.jump?.h ?? 0, kPos)
    r.flex = T.MathUtils.lerp(r.flex ?? 0, r.jump?.f ?? 0, kPos)
  }

  // Fall tip-over animation: the pose stream carries mode 'f' while the owner
  // is caught or slipping, and its x/z already include the avalanche
  // transport (the owner's world scrolls), so the rig glides down with the
  // pose lerp above. Here we only tip the rig over along the fall line and
  // stand it back up when the player recovers. Returns true while the peer is
  // in the fall path, so the caller skips the rest of the per-peer update.
  function updateFallAnimation(r, dt, tour, snow, view) {
    const fallen = r.m === 'f'
    if (fallen && !r.wasFallen) {
      r.fallT = 0
      r.fallAng = 0
      const yaw = fallLine(tour.slope(r.x, r.z))
      r.fallDir = { x: Math.sin(yaw), z: Math.cos(yaw) }
      r.lastPrint = null
      if (snow?.tracks) snow.tracks.pair(r.trackId).interrupt()
    }
    r.wasFallen = fallen
    if (fallen || r.fallAng > 0) {
      if (fallen) {
        r.fallT += dt
        r.fallAng = Math.min(1, r.fallT / 0.65) * ((Math.PI / 2) * 0.94)
      } else {
        r.fallAng = Math.max(0, r.fallAng - dt * 5)
      }
      const fx = r.x + snow.offset.x,
        fz = r.z + snow.offset.y
      const fallDist = Math.hypot(view.position.x - fx, view.position.z - fz)
      r.rig.root.visible = fallDist < 320
      if (r.rig.root.visible) {
        r.rig.root.position.set(fx, snow.height(fx, fz), fz)
        fallAxis.set(r.fallDir.z, 0, -r.fallDir.x).normalize()
        r.rig.root.quaternion.setFromAxisAngle(fallAxis, r.fallAng)
      }
      if (r.tag) r.tag.sprite.visible = false
      return true
    }
    r.rig.root.quaternion.identity()
    return false
  }

  // Distance culling against the camera. Returns the render-space position
  // and camera distance, or null when the peer is culled (caller skips it).
  function cullByDistance(r, snow, view) {
    const sx = r.x + snow.offset.x,
      sz = r.z + snow.offset.y
    const dist = Math.hypot(view.position.x - sx, view.position.z - sz)
    r.rig.root.visible = dist < 320
    return r.rig.root.visible ? { sx, sz, dist } : null
  }

  // Kick-turn re-simulation: advance the local kick clock toward the wire
  // target and sample the maneuver pose.
  function kickTurnPose(r, dt) {
    const dur = kickDuration(r.kick)
    r.kickEl = Math.min(dur, r.kickEl + dt)
    const drift = r.kickTargetEl - r.kickEl
    if (Math.abs(drift) > 0.18) r.kickEl += drift * Math.min(1, dt * 8)
    r.kick.elapsed = T.MathUtils.clamp(r.kickEl, 0, dur)
    const turnPose = sampleKick(r.kick)
    const dir = turnPose.time < 0.5 ? r.kick.relative : -r.kick.relative
    return {
      ...motion((Math.atan(r.kick.grade) * 180) / Math.PI, dir),
      terrainYaw: r.kickYaw,
      turn: turnPose,
      pace: 0,
    }
  }

  // Downhill run mapping: the wire carries the run presentation fields.
  function downhillPose(r, deg, slope) {
    const pitch = contactPitch(deg, slope, r.h)
    return {
      ...motion(deg, 0),
      run: {
        lag: 0,
        pitch,
        yaw: r.h,
        angle: r.an,
        edge: r.ed,
        pressure: Math.min(1, Math.abs(r.ed) * 1.15),
        speed: r.sp,
        phase: r.ph,
        push: r.pu,
        pushSide: r.ps,
        lift: r.li,
        tuck: !!r.tk,
      },
    }
  }

  // Ascent pose mapping from the interpolated heading and pace.
  function ascentPose(r, deg, slope) {
    const a = (r.h * Math.PI) / 2
    const poseState = motion(deg, r.h)
    poseState.rise = slope.dx * Math.sin(a) - slope.dz * Math.cos(a)
    poseState.bank = -slope.dx * Math.cos(a) - slope.dz * Math.sin(a)
    poseState.pace = r.m === 'f' ? 0 : Math.abs(r.p)
    return poseState
  }

  // Map the interpolated wire state onto a rig pose state, positioning the
  // rig on the surface first. Returns the pose state and the surface height.
  function buildPoseState(r, tour, snow, sx, sz, dt) {
    const sy = snow.height(sx, sz)
    r.rig.root.position.set(sx, sy, sz)
    const slope = tour.slope(r.x, r.z)
    const deg = slope.angle ?? (Math.atan(Math.hypot(slope.dx, slope.dz)) * 180) / Math.PI
    let poseState
    if (r.m === 'k' && r.kick) poseState = kickTurnPose(r, dt)
    else if (r.m === 'd') poseState = downhillPose(r, deg, slope)
    else poseState = ascentPose(r, deg, slope)
    if ((r.m === 'a' || r.m === 'd') && (r.jump || r.height > 0.005 || r.flex > 0.01)) {
      poseState.jump = { height: r.height > 0.005 ? r.height : 0, flex: r.flex }
      poseState.pace = 0
    }
    return { poseState, sy }
  }

  // Ski-track imprinting: imprint both skis into the shared track texture so
  // every client sees where each player has been. Grooves break while
  // airborne, kicking or fallen, like the local skier's.
  function imprintTracks(r, snow) {
    if (snow?.tracks) {
      const tr = snow.tracks.pair(r.trackId)
      const onSnow = (r.m === 'a' || r.m === 'd') && (r.height ?? 0) < 0.06
      const moved = !r.lastPrint || Math.hypot(r.x - r.lastPrint.x, r.z - r.lastPrint.z) > 0.02
      if (onSnow && moved) {
        let fx, fz, rx, rz
        if (r.m === 'd') {
          const s = Math.sin(r.h),
            c = Math.cos(r.h)
          fx = s
          fz = c
          rx = c
          rz = -s
        } else {
          const a = (r.h * Math.PI) / 2,
            s = Math.sin(a),
            c = Math.cos(a)
          fx = s
          fz = -c
          rx = c
          rz = s
        }
        for (let i = 0; i < 2; i++) {
          const across = i ? halfStance : -halfStance
          tr.imprint(i, r.x + rx * across, r.z + rz * across, fx, fz, r.m === 'd' ? 0.075 : 0.05)
        }
        r.lastPrint = { x: r.x, z: r.z }
      } else if (!onSnow) {
        tr.interrupt()
        r.lastPrint = null
      }
    }
  }

  // Name-tag scaling with camera distance.
  function updateNameTag(r, dist) {
    if (r.tag) {
      const scale = T.MathUtils.clamp(0.95 + dist * 0.024, 0.95, 5.2)
      r.tag.sprite.scale.set(scale * 1.55, scale * 0.35, 1)
      r.tag.sprite.visible = dist < 220
    }
  }

  function update(dt, tour, snow, view) {
    group.visible = !!tour && !tour.tutorial
    if (!group.visible) return
    const kPos = 1 - Math.exp(-11 * dt)
    const kAng = 1 - Math.exp(-13 * dt)
    // Remote previews can run without the lighting rig used by tour-party.js.
    const shadowReach = snow?.lights
      ? (snow.lights.far?.visible
          ? snow.lights.far.shadow.camera.right
          : (snow.lights.near?.shadow?.camera?.right ?? 43)) + 5
      : 48
    for (const r of remotes.values()) {
      if (!r.hasPose) {
        r.rig.root.visible = false
        continue
      }
      interpolateRemote(r, kPos, kAng)
      if (updateFallAnimation(r, dt, tour, snow, view)) continue

      const visible = cullByDistance(r, snow, view)
      if (!visible) continue
      const { sx, sz, dist } = visible

      const { poseState, sy } = buildPoseState(r, tour, snow, sx, sz, dt)
      if (!r.bound && snow?.lights?.bind) {
        snow.lights.bind(r.rig.root)
        r.bound = true
      }
      if (r.rig.setShadow) r.rig.setShadow(Math.hypot(sx, sz) < shadowReach)
      r.rig.update(r.ph, poseState, (a, b) => snow.height(sx + a, sz + b) - sy, dist < 40)
      imprintTracks(r, snow)
      updateNameTag(r, dist)
    }
  }

  function applyPose(id, pose) {
    const remote = remotes.get(id)
    if (remote) applyState(remote, pose)
  }

  function dispose() {
    clearRemotes()
    scene.remove(group)
  }

  return {
    ensure: ensureRemote,
    remove: removeRemote,
    clear: clearRemotes,
    get: (id) => remotes.get(id),
    values: () => remotes.values(),
    applyPose,
    update,
    dispose,
  }
}
