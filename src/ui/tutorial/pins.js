// @ts-check
import * as T from 'three'
import { t as tr } from '../../i18n/i18n.js'
import { makeRing, makeSlopeArrow } from '../../render/tutorial-diorama.js'
const { clamp } = T.MathUtils
const toneColors = { risk: 0xff7a59, safe: 0x5ef0d6, warn: 0xffd166 }

export function createTutorialPins(scene, pinsEl, card) {
  let rings = null
  let probeRing = null
  const currentPins = []
  const proj = new T.Vector3()
  const placed = []
  function clearPins() {
    if (rings) {
      scene.remove(rings)
      for (const pin of currentPins) {
        pin.ring.geometry.dispose()
        pin.ring.material.dispose()
      }
      rings = null
    }
    placed.length = 0
    currentPins.length = 0
    pinsEl.replaceChildren()
  }
  function clearProbe() {
    if (!probeRing) return
    scene.remove(probeRing)
    probeRing.geometry.dispose()
    probeRing.material.dispose()
    probeRing = null
  }
  function clear() {
    clearPins()
    clearProbe()
  }
  function setProbe(tour, baseY, { x, z }) {
    clearProbe()
    probeRing = makeRing(tour, baseY, x, z, 3.4, 0xffffff)
    scene.add(probeRing)
  }
  function rebuild(tour, baseY, pinList) {
    clearPins()
    rings = new T.Group()
    for (const p of pinList) {
      const pt = p.at ? tour.landmarks[p.at] : p
      const color = toneColors[p.tone] || 0x5ef0d6
      const radius = p.radius || 8.5
      const ring = p.axis
        ? makeSlopeArrow(tour, baseY, pt.x, pt.z, radius, color, p.axis)
        : makeRing(tour, baseY, pt.x, pt.z, radius, color)
      rings.add(ring)
      const el = document.createElement('div')
      el.className = `tutPin ${p.tone || 'safe'}`
      const strong = document.createElement('strong')
      strong.dataset.i18n = p.labelKey
      strong.textContent = tr(p.labelKey)
      const detail = document.createElement('span')
      detail.dataset.i18n = p.detailKey
      detail.textContent = tr(p.detailKey)
      el.append(strong, detail)
      pinsEl.append(el)
      currentPins.push({
        x: pt.x,
        y: tour.sample(pt.x, pt.z) - baseY + 1.6,
        z: pt.z,
        el,
        ring,
        r: radius,
      })
    }
    scene.add(rings)
  }

  function points(tour, baseY, probe) {
    const pts = currentPins.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r || 8.5 }))
    if (probeRing) {
      pts.push({ x: probe.x, y: tour.sample(probe.x, probe.z) - baseY + 1.6, z: probe.z, r: 3.4 })
    }

    return pts
  }
  function render(view, elapsed) {
    const pulse = 0.6 + 0.4 * Math.sin(elapsed * 4.2)
    for (const p of currentPins) if (p.ring.isLine) p.ring.material.opacity = 0.55 + 0.45 * pulse
    if (probeRing) probeRing.material.opacity = 0.65 + 0.35 * Math.sin(elapsed * 6)

    if (!currentPins.length) return
    const w = innerWidth
    const h = innerHeight
    const asideRect = document.querySelector('aside')?.getBoundingClientRect()
    const cardRect = card.getBoundingClientRect()
    const rightBound =
      asideRect && asideRect.width > 0 && asideRect.left > w * 0.5 ? asideRect.left - 12 : w - 16
    placed.length = 0
    for (const p of currentPins) {
      proj.set(p.x, p.y, p.z).project(view)
      const visible =
        proj.z >= -1 && proj.z <= 1 && Math.abs(proj.x) < 0.98 && Math.abs(proj.y) < 0.96
      p.el.hidden = !visible
      if (visible) {
        const hw = Math.max(64, (p.el.offsetWidth || 140) * 0.5)
        const sx = clamp((proj.x * 0.5 + 0.5) * w, hw + 12, Math.max(hw + 16, rightBound - hw))
        const aboveCard = cardRect.height > 0 && sx - hw < cardRect.right && sx + hw > cardRect.left
        const bottomBound = aboveCard ? cardRect.top - 12 : h - 16
        const gap = p.ring.isMesh ? 8 : 0
        let sy = clamp((-proj.y * 0.5 + 0.5) * h - gap, 56, Math.max(80, bottomBound))
        for (const prev of placed) {
          if (Math.abs(sx - prev.sx) < hw + prev.hw + 8 && Math.abs(sy - prev.sy) < 44) {
            sy = Math.max(56, prev.sy - 46)
          }
        }
        p.sx = sx
        p.sy = sy
        p.hw = hw
        placed.push(p)
        p.el.style.left = `${sx}px`
        p.el.style.top = `${sy}px`
      }
    }
  }
  return { clearPins, clear, setProbe, rebuild, points, render }
}
