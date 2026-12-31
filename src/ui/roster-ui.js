// @ts-check
// Top-center multiplayer badge and expandable player roster HUD.
import { t as tr } from '../i18n/i18n.js'
import { $ } from './dom.js'

function mpMapTitle(tour) {
  if (!tour || tour.tutorial) return ''
  return tour.real ? tour.name || tour.id : tr('mp.mountain', { seed: tour.seed })
}

export function createRosterUI(getTour) {
  const badge = $('mpBadge'),
    toggle = $('mpToggle'),
    count = $('mpCount')
  const roster = $('mpRoster'),
    mapLabel = $('mpMapLabel'),
    list = $('mpList')

  function setOpen(open) {
    if (!roster || !toggle) return
    roster.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
  }

  if (toggle)
    toggle.onclick = (e) => {
      e.stopPropagation()
      setOpen(roster.hidden)
    }
  document.addEventListener('click', (e) => {
    // e.target is EventTarget; contains() needs a Node — documented downcast,
    // optional chaining preserved for non-Node targets.
    if (roster && !roster.hidden && !badge?.contains(/** @type {Node | null} */ (e.target)))
      setOpen(false)
  })

  function render(info) {
    if (!badge) return
    const tour = getTour()
    const show = Boolean(
      (info.connected || info.full) &&
        tour &&
        !tour.tutorial &&
        !document.body.classList.contains('inspecting'),
    )
    badge.hidden = !show
    if (!show) {
      setOpen(false)
      return
    }
    badge.classList.toggle('full', !!info.full)
    if (info.full) {
      count.textContent = tr('roster.mapFull', { max: info.max })
    } else {
      const n = info.players.length
      count.textContent = tr('roster.players', {
        n,
        max: info.max,
        label: n === 1 ? tr('mp.player') : tr('mp.players'),
      })
    }
    mapLabel.textContent =
      mpMapTitle(tour) + (info.full ? ' · ' + tr('roster.full') : ' · ' + tr('roster.live'))
    list.textContent = ''
    if (info.full) {
      const li = document.createElement('li')
      li.textContent = tr('mp.maxReached', { max: info.max })
      list.appendChild(li)
      return
    }
    for (const p of info.players) {
      const li = document.createElement('li')
      const dot = document.createElement('span')
      dot.className = 'mpSwatch'
      dot.style.background = p.hex
      const nameEl = document.createElement('span')
      nameEl.className = 'mpName'
      nameEl.textContent = p.name
      li.append(dot, nameEl)
      if (p.self) {
        const tag = document.createElement('span')
        tag.className = 'mpSelf'
        tag.textContent = tr('mp.you')
        li.appendChild(tag)
      }
      list.appendChild(li)
    }
  }

  return { render, setOpen }
}
