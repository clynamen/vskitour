import { t as tr } from '../../i18n/i18n.js'
import { CH_TYPES, CH_LAB } from './content.js'
import { $ } from '../dom.js'

export function clearSpotlights() {
  for (const el of document.querySelectorAll('.tutSpot')) el.classList.remove('tutSpot')
}

function applySpotlights(selectors = []) {
  clearSpotlights()
  let first = null
  for (const sel of selectors) {
    const el = document.querySelector(sel)
    if (!el) continue
    el.classList.add('tutSpot')
    if (!first) first = el
  }
  if (first?.closest('aside')) first.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

export function renderStepCard(chapter, steps, index, api, onJump, nextLabel) {
  const step = steps[index]
  $('tutStep').textContent = `${index + 1} / ${steps.length}`
  $('tutBadge').textContent = tr(step.badgeKey)
  $('tutTitle').textContent = tr(step.titleKey)
  $('tutBody').textContent = tr(step.bodyKey)

  const factsEl = $('tutFacts')
  factsEl.hidden = !step.facts?.length
  factsEl.replaceChildren(
    ...(step.facts || []).map(([k, v]) => {
      const row = document.createElement('div')
      const dt = document.createElement('dt')
      dt.textContent = tr(k)
      const dd = document.createElement('dd')
      dd.textContent = tr(v)
      row.append(dt, dd)
      return row
    }),
  )

  const moreBtn = $('tutMoreBtn')
  const detailsEl = $('tutDetails')
  const hasDetails = !!step.details?.length
  moreBtn.hidden = !hasDetails
  detailsEl.hidden = true
  moreBtn.setAttribute('aria-expanded', 'false')
  moreBtn.textContent = tr('tut.moreDetails')
  detailsEl.replaceChildren(
    ...(step.details || []).map((d) => {
      const sec = document.createElement('section')
      sec.className = 'tutDetail'
      const h4 = document.createElement('h4')
      h4.textContent = tr(d.headingKey)
      const p = document.createElement('p')
      p.textContent = tr(d.textKey)
      sec.append(h4, p)
      return sec
    }),
  )
  detailsEl.scrollTop = 0
  // Back/Next (and dots/keyboard) land here via the go* routers: reset the
  // text scroll so the step title is visible; the nav bar stays pinned.
  $('tutScroll').scrollTop = 0
  $('tutFeedback').hidden = true
  $('tutFeedback').textContent = ''

  const dots = $('tutDots')
  dots.replaceChildren(
    ...steps.map((_, i) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = i === index ? 'tutDot current' : 'tutDot'
      btn.dataset.i = String(i)
      btn.setAttribute('aria-label', tr('tut.step', { n: i + 1 }))
      btn.onclick = () => onJump(i)
      return btn
    }),
  )

  const actBtn = $('tutAction')
  const secBtn = $('tutAction2')
  actBtn.hidden = !step.action
  if (step.action) {
    // labelKey is translated here; label is an already-translated string
    // (used by the chapter-5 step view, whose labels depend on state).
    actBtn.textContent = step.action.labelKey ? tr(step.action.labelKey) : (step.action.label ?? '')
    actBtn.onclick = () => {
      const msg = step.action.run(api)
      if (msg) {
        $('tutFeedback').textContent = msg
        $('tutFeedback').hidden = false
      }
    }
  }
  secBtn.hidden = !step.secondaryAction
  if (step.secondaryAction) {
    secBtn.textContent = step.secondaryAction.labelKey
      ? tr(step.secondaryAction.labelKey)
      : (step.secondaryAction.label ?? '')
    secBtn.onclick = () => {
      const msg = step.secondaryAction.run(api)
      if (msg) {
        $('tutFeedback').textContent = msg
        $('tutFeedback').hidden = false
      }
    }
  }

  $('tutPrev').disabled = index === 0 && chapter === CH_TYPES
  $('tutNext').textContent = nextLabel
  applySpotlights(step.spotlights)
}

export function setCardCollapsed(card, collapsed) {
  card.classList.toggle('collapsed', collapsed)
  const btn = $('tutCollapse')
  if (!btn) return
  btn.setAttribute('aria-expanded', String(!collapsed))
  btn.textContent = collapsed ? '▴' : '▾'
  const label = collapsed ? tr('tut.expand') : tr('tut.minimize')
  btn.title = label
  btn.setAttribute('aria-label', label)
}

export function syncCardDisclaimer(card, acknowledged, chapter) {
  const disc = $('tutDisclaimer')
  if (!disc) return
  const waiting = !acknowledged
  disc.hidden = !waiting
  card.classList.toggle('awaiting-ack', waiting)
  for (const b of document.querySelectorAll('#tutParts button')) b.disabled = waiting
  const stepEl = $('tutStep')
  if (stepEl) stepEl.hidden = waiting
  if (waiting) {
    $('tutPart1Body').hidden = true
    $('tutPart2Body').hidden = true
    $('tutNav').hidden = true
    $('labNav').hidden = true
  } else {
    $('tutPart1Body').hidden = chapter === CH_LAB
    $('tutPart2Body').hidden = chapter !== CH_LAB
    $('tutNav').hidden = chapter === CH_LAB
    $('labNav').hidden = chapter !== CH_LAB
  }
}
