// @ts-check
// Legal contact display, Impressum/License dialog tabs, and telemetry opt-out sync.
import { LEGAL_OPERATOR } from './legal.js'
import { dialog$, input$ } from './dom.js'

/**
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} telemetry
 */
export function initLegalAndTelemetryUI(telemetry) {
  for (const el of document.querySelectorAll('[data-legal-contact]')) {
    el.textContent = ''
    // Keep street/postal addresses out of both legal panels.
    const lines = [LEGAL_OPERATOR.name]
    lines.forEach((line, i) => {
      if (i) el.append(document.createElement('br'))
      el.append(document.createTextNode(line))
    })
    if (LEGAL_OPERATOR.email) {
      el.append(document.createElement('br'), document.createTextNode('E-Mail: '))
      if (!LEGAL_OPERATOR.email.includes('[') && LEGAL_OPERATOR.email.includes('@')) {
        const a = document.createElement('a')
        a.href = 'mailto:' + LEGAL_OPERATOR.email
        a.textContent = LEGAL_OPERATOR.email
        el.append(a)
      } else {
        el.append(document.createTextNode(LEGAL_OPERATOR.email))
      }
    }
  }

  function setLegalTab(name) {
    for (const tab of /** @type {NodeListOf<HTMLElement>} */ (
      document.querySelectorAll('[data-legal-tab]')
    )) {
      tab.setAttribute('aria-selected', String(tab.dataset.legalTab === name))
    }
    for (const panel of /** @type {NodeListOf<HTMLElement>} */ (
      document.querySelectorAll('[data-legal-panel]')
    )) {
      panel.hidden = panel.dataset.legalPanel !== name
    }
    const dlg = dialog$('aboutDialog')
    if (dlg) dlg.scrollTop = 0
  }

  for (const tab of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-legal-tab]')
  )) {
    tab.addEventListener('click', () => setLegalTab(tab.dataset.legalTab))
  }
  for (const btn of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-open-dialog]')
  )) {
    btn.addEventListener('click', () => {
      const dlg = dialog$(btn.dataset.openDialog)
      if (dlg && !dlg.open) {
        const menuDialog = dialog$('menuDialog')
        if (menuDialog?.open) menuDialog.close()
        setLegalTab('about')
        dlg.showModal()
      }
    })
  }
  for (const btn of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-close-dialog]')
  )) {
    btn.addEventListener('click', () => dialog$(btn.dataset.closeDialog)?.close())
  }
  for (const dlg of /** @type {NodeListOf<HTMLDialogElement>} */ (
    document.querySelectorAll('.legalDialog')
  )) {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close()
    })
  }

  const optOutBox = input$('telemetryOptOut')
  const loadTelBox = input$('loadTelemetryBox')
  function syncTelemetryBoxes() {
    const optedOut = telemetry.isOptedOut()
    if (optOutBox) optOutBox.checked = optedOut
    if (loadTelBox) loadTelBox.checked = !optedOut
  }
  syncTelemetryBoxes()
  optOutBox?.addEventListener('change', () => {
    telemetry.setOptOut(optOutBox.checked)
    syncTelemetryBoxes()
  })
  loadTelBox?.addEventListener('change', () => {
    telemetry.setOptOut(!loadTelBox.checked)
    syncTelemetryBoxes()
  })
}
