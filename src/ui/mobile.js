// @ts-check
// Phone/compact layout: moves panels into the phone bar, sprint latch switch,
// enlarged-map toggle and double-click teleport menu.
import { mapToWorld } from './minimap.js'
import { t as tr } from '../i18n/i18n.js'
import { $, button$, output$ } from './dom.js'
import { compact } from './media-query.js'

// Re-exported for existing importers (main.js, composition.js); the query is
// defined once in media-query.js, which windows.js shares.
export { compact }

const portrait = matchMedia('(orientation:portrait)')

/**
 * @param {import('./controls.js').DriveController} drive
 * @param {(x: number, z: number) => boolean} onTeleport returns whether the teleport ran
 */
export function mobileControls(drive, onTeleport) {
  const panel = /** @type {HTMLElement} */ (document.querySelector('aside')),
    body = document.body
  const top = $('phoneBar'),
    map = $('mapFrame'),
    menu = $('teleportMenu')
  /** @type {(() => void)[]} restores moved elements to their original place */
  const placements = []
  /** @type {{x: number, z: number} | null} teleport target pending confirmation */
  let pending = null
  function hideMenu() {
    menu.hidden = true
    pending = null
  }
  /**
   * @param {HTMLElement} el
   * @param {HTMLElement} parent
   */
  function move(el, parent) {
    const placeholder = document.createComment(el.id)
    el.before(placeholder)
    parent.append(el)
    placements.push(() => placeholder.replaceWith(el))
  }
  /** @param {string} [view] panel to open; omitted or '' hides every panel */
  function setOpenPanel(view = '') {
    drive.clear()
    body.classList.toggle('settingsOpen', view === 'settings')
    body.classList.toggle('mapOpen', view === 'map')
    $('shade').hidden = !view
    $('settingsButton').setAttribute('aria-expanded', String(view === 'settings'))
    map.setAttribute('aria-expanded', String(view === 'map'))
    if (view === 'settings') panel.scrollTop = 0
    if (view !== 'map') hideMenu()
  }
  // Static HTML contract: [data-drive] appears only on <button> elements.
  const pad = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-drive]')])
  const desktopText = pad.map((b) => b.textContent)
  // Portrait phones have no keyboard, so sprint (hold J on desktop) becomes
  // a latching switch. The latch is released whenever the switch is hidden.
  const sprintBtn = button$('sprint')
  function syncSprint() {
    sprintBtn.setAttribute('aria-pressed', String(drive.sprintLatched()))
  }
  sprintBtn.onclick = () => {
    drive.toggleSprint()
    syncSprint()
  }
  function setup() {
    setOpenPanel()
    while (placements.length) placements.pop()()
    const active = compact.matches
    body.classList.toggle('phone', active)
    pad.forEach((b, i) => (b.textContent = active ? ['↑', '‹', '■', '›'][i] : desktopText[i]))
    // Sprint switch only exists on portrait phones; elsewhere it stays
    // hidden and any latch is released so no invisible sprint survives
    // a rotation or a switch back to desktop.
    const sprintOn = active && portrait.matches
    sprintBtn.hidden = !sprintOn
    if (!sprintOn) drive.resetSprintLatch()
    syncSprint()
    if (!active) {
      map.removeAttribute('aria-label')
      map.removeAttribute('role')
      map.removeAttribute('tabindex')
      map.removeAttribute('aria-expanded')
      return
    }
    move($('mode'), top)
    move($('play'), top)
    move($('reset'), $('phoneStats'))
    move($('kick'), $('drive'))
    for (const node of /** @type {HTMLElement[]} */ ([
      ...$('drive').querySelectorAll('nav,#distance,label,input'),
    ]))
      move(node, $('phoneOptions'))
    move($('freeCamera'), panel)
    move($('tutorialBtn'), panel)
    move($('menuButton'), panel)
    // Portrait phones keep the player list under the minimap instead of
    // top-center; landscape and desktop keep the fixed top-center badge.
    if (portrait.matches) move($('mpBadge'), $('navigator'))
    map.setAttribute('role', 'button')
    map.tabIndex = 0
    map.setAttribute('aria-label', tr('mobile.toggleMap'))
  }
  $('settingsButton').onclick = () => {
    // The avalanche panel mutates snowpack/wind mid-round; keep it closed
    // while a Buried Search scenario is running.
    if (body.classList.contains('buried-search')) return
    setOpenPanel('settings')
  }
  $('closeSettings').onclick = $('shade').onclick = () => setOpenPanel()
  // Click shows the enlarged map on desktop (close via shade or Escape);
  // phones keep the tap toggle. Double-click on the shown map offers a teleport.
  map.onclick = () => {
    if (compact.matches) {
      setOpenPanel(body.classList.contains('mapOpen') ? '' : 'map')
      return
    }
    if (body.classList.contains('tutorial')) return
    if (body.classList.contains('mapOpen')) hideMenu()
    else setOpenPanel('map')
  }
  map.addEventListener('dblclick', (e) => {
    if (!body.classList.contains('mapOpen') || body.classList.contains('tutorial')) return
    const p = mapToWorld(e.clientX, e.clientY)
    if (!p) return
    pending = { x: p.x, z: p.z }
    // #teleportMenu sits inside the screen-fixed #mapFrame, so place it at the
    // click's frame-space coordinates rather than the unrotated map fractions.
    menu.style.left = p.frameX * 100 + '%'
    menu.style.top = p.frameY * 100 + '%'
    menu.style.transform =
      p.frameY < 0.35 ? 'translate(-50%,12px)' : 'translate(-50%,calc(-100% - 12px))'
    menu.hidden = false
    e.preventDefault()
  })
  menu.addEventListener('click', (e) => e.stopPropagation())
  $('teleportBtn').onclick = (e) => {
    e.stopPropagation()
    const target = pending
    hideMenu()
    if (target && onTeleport && onTeleport(target.x, target.z)) setOpenPanel()
  }
  map.onkeydown = (e) => {
    if (compact.matches && ['Enter', ' '].includes(e.key)) {
      e.preventDefault()
      e.stopPropagation()
      map.click()
    }
  }
  for (const id of [
    'release',
    'restart',
    'generate',
    'manual',
    'demo',
    'autoFollow',
    'freeCamera',
    'tutorialBtn',
    'startTutorial',
  ])
    $(id).addEventListener('click', () => {
      if (compact.matches) setOpenPanel()
    })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setOpenPanel()
  })
  window.addEventListener('orientationchange', drive.clear)
  compact.addEventListener('change', setup)
  portrait.addEventListener('change', setup)
  setup()
  return {
    get covered() {
      return !$('shade').hidden
    },
    /**
     * @param {boolean} downhill
     * @param {boolean} manual
     * @param {boolean} running
     * @param {boolean} following
     */
    update(downhill, manual, running, following) {
      if (!compact.matches) return
      // Sprint only multiplies ascent pace; grey the switch out downhill.
      sprintBtn.disabled = downhill
      const info = [
        output$('angle').value + tr('mobile.slope'),
        downhill
          ? $('speed').textContent + ' km/h'
          : following
            ? tr('mobile.autoFollow')
            : manual
              ? tr('drive.manual')
              : tr('drive.demo'),
        output$('rate').value,
      ]
      if (!$('riskPanel').hidden) info.push(output$('chance').value)
      const stats = info.join(' · ')
      const text = !running
        ? tr('mobile.paused')
        : $('event').hidden
          ? $('status').textContent
          : $('event').textContent
      if ($('phoneInfo').textContent !== stats) $('phoneInfo').textContent = stats
      if ($('phoneNote').textContent !== text) $('phoneNote').textContent = text
      const labels = downhill
        ? [
            pad[0].getAttribute('aria-label'),
            tr('mobile.steerLeft'),
            tr('drive.brake'),
            tr('mobile.steerRight'),
          ]
        : [
            tr('mobile.forward'),
            tr('mobile.rotateLeft'),
            tr('drive.back'),
            tr('mobile.rotateRight'),
          ]
      pad.forEach((b, i) => {
        if (b.dataset.label !== labels[i]) b.dataset.label = labels[i]
      })
    },
  }
}
