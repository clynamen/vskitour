// @ts-check
// Per-window visibility switches in the Menu dialog (Menu → Windows).
// Session-only: states are not persisted across reloads.
// Each switch toggles a body class that hides its panel (see slope.css);
// aria-checked="true" means the window is shown. The classes compose with
// body.scenic (the H "hide panels" mode), which hides panels via its own class.
//
// The compact query is shared with mobile.js through media-query.js (a leaf
// module, so this module stays free of DOM-heavy import chains).
import { $ } from './dom.js'
import { compact } from './media-query.js'

const ASIDE = ['winAside', 'hide-aside']
const SWITCHES = [
  ['winNavigator', 'hide-navigator'],
  ASIDE,
  ['winDrive', 'hide-drive'],
  ['winHeader', 'hide-header'],
  ['winLod', 'hide-lod'],
]

export function createWindowSwitches() {
  /**
   * @param {string[]} sw [button id, body class]
   * @param {boolean} on whether the window is shown
   */
  const apply = ([id, cls], on) => {
    const btn = $(id)
    if (!btn) return
    btn.setAttribute('aria-checked', String(on))
    document.body.classList.toggle(cls, !on)
  }
  for (const sw of SWITCHES) {
    const btn = $(sw[0])
    if (!btn) continue
    // Apply the markup's initial state so a switch defaulting to off (like
    // the Tree LOD window) hides its panel from boot; the loading overlay
    // covers the viewport until then, so nothing flashes.
    apply(sw, btn.getAttribute('aria-checked') === 'true')
    btn.addEventListener('click', () => apply(sw, btn.getAttribute('aria-checked') !== 'true'))
  }
  // On compact layouts the Menu button lives inside the aside panel, so the
  // aside must never stay hidden there (it would lock the user out of the
  // Menu). Force its switch back on whenever compact mode activates.
  compact.addEventListener('change', () => {
    if (compact.matches) apply(ASIDE, true)
  })
}
