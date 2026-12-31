import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { stripComments } from '../source/text-utils.mjs'
import { walkJsFiles } from '../source/walk.mjs'

// Runtime-verified DOM contracts: the typed helpers in src/ui/dom.js (input$,
// dialog$, output$, select$, button$) cast getElementById(id) to a specific
// element kind via JSDoc alone — no runtime check. These tests parse the real
// index.html and verify every cast, plus the data-* value domains that
// controls.js, lazy-features.js, studio.js and legal-ui.js assume.
//
// Expectations are derived by scanning src/ (never a curated map) so the
// contracts stay correct as code changes. Zero dependencies: regex-based
// parsing only, consistent with test/contracts.test.js.

// Remove inline <script>/<style>/comment blocks so JS comparison operators
// (e.g. `i<notices.length`) inside them cannot false-positive as HTML tags.
function stripNonMarkup(html) {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/<style\b[\s\S]*?<\/style>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
}

// Parse every opening tag in index.html into structured records.
// Returns tagById (id → lowercase tag name) and per-attribute element lists.
function parseHtml(html) {
  const clean = stripNonMarkup(html)
  const tagById = new Map()
  const dataDrive = []
  const dataOpen = []
  const dataScene = []
  const dataOpenDialog = []
  const dataCloseDialog = []
  const dataLegalTab = []
  const dataLegalPanel = []

  for (const m of clean.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g)) {
    const tag = m[1].toLowerCase()
    const attrs = m[2]
    const id = attrs.match(/\bid="([^"]+)"/)?.[1]
    if (id) tagById.set(id, tag)
    const drive = attrs.match(/\bdata-drive="([^"]+)"/)?.[1]
    if (drive !== undefined) dataDrive.push({ value: drive, tag })
    const open = attrs.match(/\bdata-open="([^"]+)"/)?.[1]
    if (open !== undefined) dataOpen.push({ value: open, tag })
    const scene = attrs.match(/\bdata-scene="([^"]+)"/)?.[1]
    if (scene !== undefined) dataScene.push({ value: scene, tag })
    const openDlg = attrs.match(/\bdata-open-dialog="([^"]+)"/)?.[1]
    if (openDlg !== undefined) dataOpenDialog.push({ value: openDlg, tag })
    const closeDlg = attrs.match(/\bdata-close-dialog="([^"]+)"/)?.[1]
    if (closeDlg !== undefined) dataCloseDialog.push({ value: closeDlg, tag })
    const legalTab = attrs.match(/\bdata-legal-tab="([^"]+)"/)?.[1]
    if (legalTab !== undefined) dataLegalTab.push({ value: legalTab, tag })
    const legalPanel = attrs.match(/\bdata-legal-panel="([^"]+)"/)?.[1]
    if (legalPanel !== undefined) dataLegalPanel.push({ value: legalPanel, tag })
  }

  return {
    tagById,
    dataDrive,
    dataOpen,
    dataScene,
    dataOpenDialog,
    dataCloseDialog,
    dataLegalTab,
    dataLegalPanel,
  }
}

// Map each casted DOM helper to the HTML tag its JSDoc cast asserts.
const HELPER_TAG = {
  input$: 'input',
  dialog$: 'dialog',
  output$: 'output',
  select$: 'select',
  button$: 'button',
}

// Scan all of src/ for casted-helper calls and build id → expected tag.
// Handles three call shapes:
//   1. string-literal:  input$('pitch')                    → { pitch: 'input' }
//   2. lod-settings SLIDERS array: input$(id) / output$(id + 'Out')
//      where id comes from the exported SLIDERS tuple list
//   3. tutorial-bridge setSliderValue('pitch', …) which calls input$(id)
async function scanHelperCasts() {
  const casts = new Map() // id → { tag, sources: [] }
  const add = (id, tag, source) => {
    if (!casts.has(id)) casts.set(id, { tag, sources: [] })
    casts.get(id).sources.push(source)
  }

  for (const file of await walkJsFiles('src', 'src')) {
    if (file === 'src/ui/dom.js') continue // the helpers themselves
    const clean = stripComments(await readFile(file, 'utf8'))

    // Shape 1: string-literal helper calls
    for (const m of clean.matchAll(
      /(input\$|dialog\$|output\$|select\$|button\$)\(\s*'([^']+)'\s*\)/g,
    )) {
      add(m[2], HELPER_TAG[m[1]], file)
    }

    // Shape 2: lod-settings.js SLIDERS tuple list → input$(id) + output$(id + 'Out')
    if (file === 'src/ui/lod-settings.js') {
      const slidersBlock = clean.match(/SLIDERS\s*=\s*\[([\s\S]*?)\n\]/)?.[1] ?? ''
      for (const m of slidersBlock.matchAll(/\['([a-zA-Z0-9_-]+)'/g)) {
        add(m[1], 'input', `${file} (SLIDERS)`)
        add(`${m[1]}Out`, 'output', `${file} (SLIDERS)`)
      }
    }

    // Shape 3: tutorial/bridge.js setSliderValue('id', …) → input$(id)
    if (file === 'src/ui/tutorial/bridge.js') {
      for (const m of clean.matchAll(/setSliderValue\(\s*'([^']+)'/g)) {
        add(m[1], 'input', `${file} (setSliderValue)`)
      }
    }
  }

  return casts
}

// Extract the DriveAction string-literal union from controls.js JSDoc.
// Reads the raw file (not stripComments) because the typedef lives inside a
// /** ... */ block that comment-stripping would remove.
async function scanDriveActions() {
  const raw = await readFile('src/ui/controls.js', 'utf8')
  const typedef = raw.match(/@typedef\s*\{([^}]*)\}\s*DriveAction/)?.[1] ?? ''
  return [...typedef.matchAll(/'([^']+)'/g)].map((m) => m[1])
}

// Extract the values of the `directions` map in controls.js (keyboard code →
// DriveAction). The map is module-private, so we parse its object literal.
async function scanDirectionsValues() {
  const clean = stripComments(await readFile('src/ui/controls.js', 'utf8'))
  const block = clean.match(/const directions\s*=\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  return [...block.matchAll(/:\s*'([^']+)'/g)].map((m) => m[1])
}

// ---------------------------------------------------------------------------
// Contract A: every casted-helper id maps to the expected element tag
// ---------------------------------------------------------------------------

test('every id queried via a casted DOM helper (input$/dialog$/output$/select$/button$) has the matching tag in index.html', async () => {
  const html = await readFile('index.html', 'utf8')
  const { tagById } = parseHtml(html)
  const casts = await scanHelperCasts()

  assert.ok(casts.size > 0, 'expected at least one casted-helper call in src/')

  const missing = []
  const wrongTag = []
  for (const [id, { tag, sources }] of casts) {
    const actual = tagById.get(id)
    if (actual === undefined) {
      missing.push(`#${id} (${tag}$) referenced in ${sources.join(', ')} but not in index.html`)
    } else if (actual !== tag) {
      wrongTag.push(
        `#${id} is <${actual}> in index.html but ${sources.join(', ')} cast(s) it to ${tag}$ (<${tag}>)`,
      )
    }
  }
  assert.deepEqual(missing, [], 'casted-helper ids missing from index.html')
  assert.deepEqual(wrongTag, [], 'casted-helper element-kind casts do not match index.html tags')
})

// ---------------------------------------------------------------------------
// Contract B: data-drive value domain
// ---------------------------------------------------------------------------

test('every data-drive value in index.html is a valid DriveAction and a directions-map value in controls.js', async () => {
  const html = await readFile('index.html', 'utf8')
  const { dataDrive } = parseHtml(html)
  const driveActions = await scanDriveActions()
  const directionsValues = await scanDirectionsValues()

  assert.ok(driveActions.length > 0, 'DriveAction typedef not found in controls.js')
  assert.ok(directionsValues.length > 0, 'directions map not found in controls.js')
  assert.ok(dataDrive.length > 0, 'no [data-drive] elements found in index.html')

  // Every data-drive value is a valid DriveAction literal
  const invalidAction = dataDrive.filter((d) => !driveActions.includes(d.value))
  assert.deepEqual(
    invalidAction.map((d) => `data-drive="${d.value}"`),
    [],
    'data-drive values outside the DriveAction union',
  )

  // Every data-drive value is produced by the directions map (keyboard codes
  // and on-screen buttons must agree on the action vocabulary)
  const notInDirections = dataDrive.filter((d) => !directionsValues.includes(d.value))
  assert.deepEqual(
    notInDirections.map((d) => `data-drive="${d.value}"`),
    [],
    'data-drive values not present as directions-map values in controls.js',
  )

  // Conversely, every directions-map value is a valid DriveAction
  const invalidDirections = directionsValues.filter((v) => !driveActions.includes(v))
  assert.deepEqual(
    [...new Set(invalidDirections)],
    [],
    'directions-map values outside the DriveAction union',
  )
})

test('every [data-drive] element in index.html is a <button> (static HTML contract assumed by controls.js and mobile.js)', async () => {
  const html = await readFile('index.html', 'utf8')
  const { dataDrive } = parseHtml(html)
  const nonButton = dataDrive.filter((d) => d.tag !== 'button')
  assert.deepEqual(
    nonButton.map((d) => `<${d.tag} data-drive="${d.value}">`),
    [],
    '[data-drive] must appear only on <button> elements',
  )
})

// ---------------------------------------------------------------------------
// Contract C: data-open / data-scene studio scene buttons
// ---------------------------------------------------------------------------

test('every [data-open] and [data-scene] element is a <button> and both attribute sets reference the same studio scenes', async () => {
  const html = await readFile('index.html', 'utf8')
  const { dataOpen, dataScene } = parseHtml(html)

  assert.ok(dataOpen.length > 0, 'no [data-open] elements found in index.html')
  assert.ok(dataScene.length > 0, 'no [data-scene] elements found in index.html')

  const nonButtonOpen = dataOpen.filter((d) => d.tag !== 'button')
  assert.deepEqual(
    nonButtonOpen.map((d) => `<${d.tag} data-open="${d.value}">`),
    [],
    '[data-open] must appear only on <button> elements (lazy-features.js contract)',
  )

  const nonButtonScene = dataScene.filter((d) => d.tag !== 'button')
  assert.deepEqual(
    nonButtonScene.map((d) => `<${d.tag} data-scene="${d.value}">`),
    [],
    '[data-scene] must appear only on <button> elements (studio.js contract)',
  )

  // The dev-menu [data-open] buttons and the studio panel [data-scene]
  // buttons must offer the same set of scenes — studio.js open(name) is
  // driven by both.
  const openSet = new Set(dataOpen.map((d) => d.value))
  const sceneSet = new Set(dataScene.map((d) => d.value))
  const onlyInOpen = [...openSet].filter((v) => !sceneSet.has(v))
  const onlyInScene = [...sceneSet].filter((v) => !openSet.has(v))
  assert.deepEqual(onlyInOpen, [], '[data-open] scenes missing from [data-scene] panel')
  assert.deepEqual(onlyInScene, [], '[data-scene] scenes missing from [data-open] menu')
})

// ---------------------------------------------------------------------------
// Contract D: data-open-dialog / data-close-dialog reference real <dialog> ids
// ---------------------------------------------------------------------------

test('every data-open-dialog and data-close-dialog value references an existing <dialog> id in index.html', async () => {
  const html = await readFile('index.html', 'utf8')
  const { tagById, dataOpenDialog, dataCloseDialog } = parseHtml(html)

  const bad = []
  for (const { value, tag } of [...dataOpenDialog, ...dataCloseDialog]) {
    const targetTag = tagById.get(value)
    if (targetTag === undefined) {
      bad.push(`<${tag}> references #${value} which does not exist in index.html`)
    } else if (targetTag !== 'dialog') {
      bad.push(`<${tag}> references #${value} which is a <${targetTag}>, not a <dialog>`)
    }
  }
  assert.deepEqual(bad, [], 'data-open-dialog/data-close-dialog must reference <dialog> elements')
})

// ---------------------------------------------------------------------------
// Contract E: data-legal-tab ↔ data-legal-panel correspondence
// ---------------------------------------------------------------------------

test('every data-legal-tab value has a matching data-legal-panel and vice versa (legal-ui.js setLegalTab contract)', async () => {
  const html = await readFile('index.html', 'utf8')
  const { dataLegalTab, dataLegalPanel } = parseHtml(html)

  assert.ok(dataLegalTab.length > 0, 'no [data-legal-tab] elements found in index.html')
  assert.ok(dataLegalPanel.length > 0, 'no [data-legal-panel] elements found in index.html')

  const tabSet = new Set(dataLegalTab.map((d) => d.value))
  const panelSet = new Set(dataLegalPanel.map((d) => d.value))
  const tabsWithoutPanel = [...tabSet].filter((v) => !panelSet.has(v))
  const panelsWithoutTab = [...panelSet].filter((v) => !tabSet.has(v))
  assert.deepEqual(
    tabsWithoutPanel,
    [],
    '[data-legal-tab] values without a matching [data-legal-panel]',
  )
  assert.deepEqual(
    panelsWithoutTab,
    [],
    '[data-legal-panel] values without a matching [data-legal-tab]',
  )
})

test('About exposes a separate license menu with the required source notices', async () => {
  const html = await readFile('index.html', 'utf8')
  const { dataLegalTab, dataLegalPanel } = parseHtml(html)
  const tabs = new Set(dataLegalTab.map((d) => d.value))
  const panels = new Set(dataLegalPanel.map((d) => d.value))
  for (const name of ['about', 'licenses', 'privacy', 'impressum']) {
    assert.ok(tabs.has(name), `missing About tab: ${name}`)
    assert.ok(panels.has(name), `missing About panel: ${name}`)
  }
  assert.ok(html.includes('class="licenseMenu"'), 'missing separate license menu')
  for (const notice of [
    'FEATHER-LICENSE.txt',
    'Geobasisdaten:',
    'Bayerische Vermessungsverwaltung – www.geodaten.bayern.de',
    'Datenquelle: Land Tirol - data.tirol.gv.at',
    'Tarquini S., I. Isola, M. Favalli, A. Battistini, G. Dotta',
    'The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.',
    'Where the user grants to any Subsequent User',
    "User shall make sure not to convey the impression to the General Public that the user's activities are officially endorsed",
    'Contains modified Copernicus Sentinel data 2025',
    'not OSM/ODbL data',
  ]) {
    assert.ok(html.includes(notice), `missing license notice: ${notice}`)
  }
})
