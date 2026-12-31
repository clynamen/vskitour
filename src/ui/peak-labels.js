// @ts-check
// Screen-space summit & named-hut labels. This is a DOM/HUD concern, so it
// lives in the UI layer rather than in render/horizon.js: it creates and
// positions label elements, reads viewport size and HUD panel rectangles, and
// writes element styles. The render layer supplies the inputs it consumes —
// the panorama region (peaks, visibility sightlines, curvature) on
// `tour.panorama`, the hut footprints via render/buildings.js `profile`, and
// the camera from the render loop. The peak loop and the hut loop share one
// placeLabels() helper so their bounds/collision placement cannot drift.
import * as T from 'three'
import { profile } from '../render/buildings.js'

// Place up to maxCount labels from items into pool. project(item) returns the
// screen anchor {x, y} or null when the item is behind the camera, outside the
// safe frame, or under a visible HUD panel; colliding anchors (against the
// shared `placed` list) are skipped too, so huts avoid peaks placed before
// them. Unused pool slots are hidden. Pure placement given its arguments.
function placeLabels(items, pool, maxCount, placed, project, text) {
  let count = 0
  for (const item of items) {
    if (count === maxCount) break
    const p = project(item)
    if (!p) continue
    if (placed.some((q) => Math.abs(q.x - p.x) < 178 && Math.abs(q.y - p.y) < 62)) continue
    const el = pool[count]
    const label = text(item)
    if (el.textContent !== label) el.textContent = label
    el.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px) translate(-50%,-100%)'
    el.hidden = false
    placed.push(p)
    count++
  }
  for (let i = count; i < pool.length; i++) pool[i].hidden = true
}

// Cache terrain visibility while orbiting. Projection still runs every frame.
export function peakLabels(container, toggle) {
  const pool = Array.from({ length: 5 }, () => {
    const el = document.createElement('span')
    container.append(el)
    return el
  })
  const hutPool = Array.from({ length: 3 }, () => {
    const el = document.createElement('span')
    el.className = 'hut'
    container.append(el)
    return el
  })
  // These selectors match HTML elements in index.html; cast so @ts-check
  // accepts the HTMLElement-only `.hidden` read below.
  const panels = /** @type {HTMLElement[]} */ ([
    ...document.querySelectorAll('aside,#navigator,#drive,#peakMarker,#phoneBar'),
  ])
  const eye = new T.Vector3(),
    last = new T.Vector3(),
    target = new T.Vector3()
  let previous = null,
    candidates = [],
    visibleHuts = [],
    hutTour = null,
    hutAnchors = []
  toggle.onclick = () =>
    toggle.setAttribute('aria-checked', toggle.getAttribute('aria-checked') !== 'true')
  return (tour, offset, camera) => {
    const region = tour?.panorama
    container.hidden = !region || !camera || toggle.getAttribute('aria-checked') !== 'true'
    if (container.hidden) return
    camera.updateMatrixWorld()
    const base = tour.sample(-offset.x, -offset.y)
    eye.copy(camera.position)
    eye.x -= offset.x
    eye.z -= offset.y
    eye.y += base
    if (hutTour !== tour) {
      hutTour = tour
      // Named huts anchor at their roof ridge above the rendered footprint.
      hutAnchors = (tour.resort?.huts ?? [])
        .map(([name, index, ele]) => {
          const footprint = tour.resort.buildings[index]
          if (!footprint) return null
          const { eaves, rise, floor } = profile(tour.sample, footprint)
          // Prebuilt models anchor at their baked bounding-box top instead.
          const top = tour.hutModels?.get(index)?.top
          return {
            name,
            x: footprint[0],
            z: footprint[1],
            y: top != null ? floor + top : eaves + rise,
            ele,
          }
        })
        .filter(Boolean)
    }
    if (previous !== region || eye.distanceToSquared(last) > 4) {
      previous = region
      last.copy(eye)
      candidates = region.peaks
        .filter((p) => region.visible(eye, p))
        .sort(
          (a, b) =>
            Math.hypot(a.x - eye.x, a.z - eye.z) / a.alt -
            Math.hypot(b.x - eye.x, b.z - eye.z) / b.alt,
        )
      visibleHuts = hutAnchors
        .filter((h) => region.visible(eye, h))
        .sort((a, b) => Math.hypot(a.x - eye.x, a.z - eye.z) - Math.hypot(b.x - eye.x, b.z - eye.z))
    }
    const placed = [],
      mobile = innerWidth < 760
    const blocked = panels
      .filter((el) => !el.hidden)
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width)
    // Project a world point to a screen anchor {x, y}, or null when it is
    // behind the camera, outside the safe frame, or under a visible HUD panel.
    function project(wx, wy, wz) {
      target.set(wx, wy, wz)
      target.applyMatrix4(camera.matrixWorldInverse)
      if (target.z >= 0) return null
      target.applyMatrix4(camera.projectionMatrix)
      const x = ((1 + target.x) * innerWidth) / 2,
        y = ((1 - target.y) * innerHeight) / 2
      if (x < 85 || x > innerWidth - 85 || y < 72 || y > innerHeight - 65) return null
      if (
        blocked.some((r) => x + 84 > r.left && x - 84 < r.right && y > r.top && y - 44 < r.bottom)
      )
        return null
      return { x, y }
    }
    placeLabels(
      candidates,
      pool,
      mobile ? 2 : pool.length,
      placed,
      (peak) => {
        const dx = peak.x - eye.x,
          dz = peak.z - eye.z
        return project(
          peak.x + offset.x,
          peak.y - base - region.curvature(peak.x, peak.z, dx * dx + dz * dz),
          peak.z + offset.y,
        )
      },
      (peak) => peak.name + ' · ' + peak.alt + ' m',
    )
    // Named huts share the toggle and collision space with their own markers.
    placeLabels(
      visibleHuts,
      hutPool,
      mobile ? 1 : hutPool.length,
      placed,
      (hut) => project(hut.x + offset.x, hut.y - base, hut.z + offset.y),
      (hut) => (hut.ele != null ? hut.name + ' · ' + hut.ele + ' m' : hut.name),
    )
  }
}
