// @ts-check
// Start Tour map picker: a dialog of square snapshot buttons, one per
// available Real Tour map plus randomly generated terrain. Snapshots are
// 45° top-down renders cached by map-snapshots.js so each is only
// generated once.
import { t as tr } from '../i18n/i18n.js'
import { maps } from '../render/real.js'
import { pregenerateSnapshots } from './map-snapshots.js'
import { $, dialog$ } from './dom.js'

/**
 * @param {object} deps
 * @param {(id: string) => void} deps.onSelect map id ('random' or a real map id)
 */
export function createMapSelect({ onSelect }) {
  const dialog = dialog$('mapSelectDialog')
  const grid = $('mapSelectGrid')
  const dismiss = $('mapSelectDismiss')
  let built = false
  let snapshotsReady = null

  function buildButtons() {
    if (built) return
    built = true
    const entries = [
      { id: 'random', name: tr('menu.randomTerrain') },
      ...maps.map((m) => ({ id: m.id, name: m.name })),
    ]
    for (const { id, name } of entries) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'mapSelectBtn'
      btn.dataset.mapId = id
      const img = document.createElement('img')
      img.alt = ''
      img.draggable = false
      const label = document.createElement('span')
      label.className = 'mapSelectLabel'
      label.textContent = name
      btn.append(img, label)
      btn.addEventListener('click', () => {
        dialog.close()
        onSelect(id)
      })
      grid.appendChild(btn)
    }
  }

  async function ensureSnapshots() {
    snapshotsReady ??= pregenerateSnapshots((id, url) => {
      const btn = grid.querySelector(`[data-map-id="${id}"]`)
      const img = /** @type {HTMLImageElement | null} */ (btn?.querySelector('img'))
      if (!img) return
      if (url) {
        img.src = url
        btn.classList.remove('loading')
      } else {
        btn.classList.add('noSnapshot')
        btn.classList.remove('loading')
      }
    })
    return snapshotsReady
  }

  function open() {
    buildButtons()
    for (const btn of grid.children) btn.classList.add('loading')
    dialog.showModal()
    ensureSnapshots()
  }

  dismiss?.addEventListener('click', () => dialog.close())
  dialog?.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close()
  })

  return { open }
}
