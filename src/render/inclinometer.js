import * as T from 'three'

// 3D inclinometer planted at the climber's feet and billboarded to face the
// camera frontally (like its 2D number). The horizontal reference arm is the
// 0° line at the bottom of the dial: the needle lies on it at 0° and rises
// ABOVE it for positive angles. The arc segment from 0° to the current angle
// is filled solid in the reading's color (yellow at 20° → red at 30° and
// beyond, same scale as the needle and the number); the rest of the dial —
// the full-quarter track, the 20°/30° ticks and the arm — stays dim. The
// reading is the pitch along the ski, the angle the slide check compares
// against the 30° limit. Shown only from 20° up. Drawn without depth test so
// the snow never clips the gauge. update() returns the world anchor above the
// dial for the frontal 2D number, or null when hidden.
const MIN = 20,
  MAX = 30
const YELLOW = new T.Color(0xffd23e),
  RED = new T.Color(0xff3b30),
  DIM = new T.Color(0x8fa8bd)
const R = 0.32,
  LIFT = 0.15
const SEGS = 64 // angular segments of the quarter dial; ring indices are ordered by angle
const hue = (t) => YELLOW.clone().lerp(RED, Math.min(1, Math.max(0, (t - MIN) / (MAX - MIN))))
export const gaugeColor = (t) => '#' + hue(t).getHexString()

function flat(color, order, extra = {}) {
  const material = new T.MeshBasicMaterial({
    color,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.94,
    toneMapped: false,
    side: T.DoubleSide,
    ...extra,
  })
  const mesh = new T.Mesh(undefined, material)
  mesh.renderOrder = order
  mesh.frustumCulled = false
  return mesh
}

export function inclinometer() {
  const group = new T.Group()
  group.visible = false
  // Dim full-quarter track (0–90°) behind the colored segment.
  const track = flat(DIM, 20)
  track.geometry = new T.RingGeometry(R * 0.8, R, SEGS, 1, 0, Math.PI / 2)
  group.add(track)
  // Colored arc from 0° to the current angle: same ring, truncated with
  // drawRange (indices are ordered by angle) and filled with the reading color.
  const sector = flat(YELLOW.clone(), 21)
  sector.geometry = new T.RingGeometry(R * 0.8, R, SEGS, 1, 0, Math.PI / 2)
  group.add(sector)
  // Horizontal 0° reference arm and dim ticks at 20° and 30°.
  const arm = flat(DIM, 22)
  arm.geometry = new T.BoxGeometry(R, 0.012, 0.012).translate(R / 2, 0, 0)
  group.add(arm)
  for (const deg of [MIN, MAX]) {
    const tick = flat(DIM, 22)
    tick.geometry = new T.BoxGeometry(0.05, 0.014, 0.014)
    const a = (deg * Math.PI) / 180
    tick.position.set(R * Math.cos(a), R * Math.sin(a), 0)
    tick.rotation.z = a
    group.add(tick)
  }
  // Needle pivoting at the dial centre, plus the hub.
  const pivot = new T.Group()
  const needle = flat(YELLOW.clone(), 23)
  needle.geometry = new T.BoxGeometry(R * 0.94, 0.02, 0.02).translate(R * 0.47, 0, 0)
  pivot.add(needle)
  group.add(pivot)
  const hub = flat(DIM, 23)
  hub.geometry = new T.CylinderGeometry(0.022, 0.022, 0.024, 16).rotateX(Math.PI / 2)
  group.add(hub)
  const anchor = new T.Vector3()
  function update(feet, degrees, show, camera) {
    group.visible = show && degrees >= MIN
    if (!group.visible) return null
    group.position.set(feet.x, feet.y + LIFT, feet.z)
    group.lookAt(camera.position)
    // Needle rises above the horizontal arm; the colored arc follows it.
    pivot.rotation.z = (degrees * Math.PI) / 180
    const color = hue(degrees)
    needle.material.color.copy(color)
    sector.material.color.copy(color)
    const segs = Math.min(SEGS, Math.max(1, Math.ceil((degrees / 90) * SEGS)))
    sector.geometry.setDrawRange(0, segs * 6)
    return anchor.set(feet.x, feet.y + LIFT + R + 0.1, feet.z)
  }
  return { group, update }
}
