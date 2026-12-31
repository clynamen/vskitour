// Run from the repository root. Read only the registered local map assets.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { maps, realTerrain } from '../../../../src/render/real.js'
import { panorama } from '../../../../src/render/horizon.js'
import { trail } from '../../../../src/sim/navigation.js'

const id = process.argv[2]
const entries = maps.filter((m) => m.id === id)
assert.equal(entries.length, 1, 'Pass exactly one registered map ID')
assert.match(id, /^[a-z0-9_-]{1,43}$/, 'Use an ID that fits a real: multiplayer key')
const map = entries[0],
  { size, spacing, hasResort } = map
assert.ok(
  size > 0 && size % 200 === 0 && spacing > 0 && 25 % spacing === 0,
  'Check terrain tiles and ring alignment',
)
assert.ok(Number.isFinite(map.east) && Number.isFinite(map.north), 'Missing projected origin')

const base = 'assets/' + id + '/'
function bytes(name, length) {
  const data = readFileSync(base + name)
  if (length !== undefined) assert.equal(data.length, length, name + ' byte count')
  return data
}
function grid(name, count) {
  const data = bytes(name, 2 * count)
  return new Uint16Array(data.buffer, data.byteOffset, count)
}
const track = JSON.parse(bytes('route.json'))
assert.ok(track.length > 1, 'Need a route')
for (const [i, p] of track.entries()) {
  assert.ok(p.length === 3 && p.every(Number.isFinite), 'Invalid fix ' + i)
  assert.ok(p[0] >= 0 && p[0] < size && p[1] >= 0 && p[1] < size, 'Out of bounds fix ' + i)
}
const cells = size / 4
const png = bytes('cover.png')
assert.equal(png.toString('ascii', 1, 4), 'PNG')
assert.deepEqual(
  [png.readUInt32BE(16), png.readUInt32BE(20)],
  [cells, cells],
  'cover.png dimensions',
)
const resort = hasResort ? JSON.parse(bytes('resort.json')) : null
const zones = hasResort ? bytes('zones.bin', cells * cells) : null
const features = {}
if (hasResort) {
  assert.ok(
    zones.every((v) => v <= 3),
    'Invalid zone code',
  )
  for (const key of ['buildings', 'lifts', 'pistes', 'lakes']) {
    assert.ok(Array.isArray(resort[key]), 'Missing ' + key)
    features[key] = resort[key].length
  }
}
const tour = realTerrain(
  map,
  track,
  grid('height.bin', (size / spacing + 1) ** 2),
  bytes('forest.bin', cells * cells),
  resort,
  zones,
)
const path = trail(tour)
assert.ok(path.total > 0, 'No distinct fixes')
for (const [i, [x, z]] of tour.route.entries()) {
  assert.ok(
    x + tour.ox >= 0 && x + tour.ox < size && z + tour.oz >= 0 && z + tour.oz < size,
    'Invalid guide point ' + i,
  )
  if (i) assert.equal(tour.hit(...tour.route[i - 1], x, z), null, 'Tree on route at leg ' + i)
}
const summits = JSON.parse(readFileSync((map.localSummits ? base : 'assets/') + 'summits.json'))
assert.ok(
  summits.length && summits.every(([name, e, n, h]) => name && [e, n, h].every(Number.isFinite)),
  'Invalid peak data',
)
const region = panorama(tour, grid('horizon.bin', 5 * 301 * 301), summits)
const nearby = region.peaks.filter((p) => Math.hypot(p.x - region.cx, p.z - region.cz) < 59000)
assert.ok(nearby.length, 'No peaks in range. Check projection and localSummits.')
const errors = track.map(([x, z, h]) => Math.abs(tour.sample(x - tour.ox, z - tour.oz) - h))
console.log(
  JSON.stringify(
    {
      id,
      fixes: track.length,
      guidePoints: tour.route.length,
      guideMetres: Math.round(path.total),
      startMetres: Math.round(tour.sample(0, 0)),
      finishMetres: Math.round(tour.summit),
      meanAbsoluteErrorMetres:
        Math.round((100 * errors.reduce((a, b) => a + b, 0)) / errors.length) / 100,
      peaksInRange: nearby.length,
      ...features,
    },
    null,
    2,
  ),
)
