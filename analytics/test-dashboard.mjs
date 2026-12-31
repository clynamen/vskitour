// Headless smoke test for analytics/index.html.
// Extracts the page's <script>, runs it against the live server (HOST/PORT
// imported from server.mjs so both stay in sync) with a minimal DOM stub,
// and asserts every panel rendered without errors.
// The stub implements the safe-DOM API the page uses (createElement /
// createElementNS / append / replaceChildren / setAttribute / textContent)
// and serializes back to HTML through an innerHTML getter, so the markup
// assertions below keep working.
import { readFile } from 'node:fs/promises'
import { HOST, PORT } from './server.mjs'

const html = await readFile(new URL('./index.html', import.meta.url), 'utf8')
const match = html.match(/<script>([\s\S]*?)<\/script>/)
if (!match) throw new Error('no <script> block found')
const script = match[1]

class TextNode {
  constructor(text) {
    this.text = text
  }
}
class El {
  constructor(tag, id) {
    this.tagName = tag
    this.id = id || ''
    this.children = []
    this.attributes = new Map()
    this.dataset = {}
    this.checked = false
    this.style = {}
    this.classList = { toggle: () => {} }
  }
  get className() {
    return this.attributes.get('class') || ''
  }
  set className(v) {
    this.attributes.set('class', String(v))
  }
  get textContent() {
    return this.children.map((c) => (c instanceof TextNode ? c.text : c.textContent)).join('')
  }
  set textContent(v) {
    this.children = [new TextNode(String(v))]
  }
  append(...nodes) {
    for (const n of nodes.flat()) {
      if (n == null) continue
      this.children.push(n instanceof El || n instanceof TextNode ? n : new TextNode(String(n)))
    }
  }
  replaceChildren(...nodes) {
    this.children = []
    this.append(...nodes)
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v))
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null
  }
  addEventListener() {}
  querySelectorAll() {
    return []
  }
  closest() {
    return null
  }
  get innerHTML() {
    return serializeChildren(this)
  }
}
function escapeText(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function escapeAttr(s) {
  return escapeText(s).replace(/"/g, '&quot;')
}
function serializeEl(el) {
  let attrs = ''
  for (const [k, v] of el.attributes) attrs += ' ' + k + '="' + escapeAttr(v) + '"'
  if (!el.attributes.has('style')) {
    const entries = Object.entries(el.style)
    if (entries.length)
      attrs += ' style="' + escapeAttr(entries.map(([k, v]) => k + ':' + v).join(';')) + '"'
  }
  return '<' + el.tagName + attrs + '>' + serializeChildren(el) + '</' + el.tagName + '>'
}
function serializeChildren(el) {
  return el.children
    .map((c) => (c instanceof TextNode ? escapeText(c.text) : serializeEl(c)))
    .join('')
}

const els = new Map()
globalThis.document = {
  getElementById: (id) => {
    if (!els.has(id)) els.set(id, new El('div', id))
    return els.get(id)
  },
  createElement: (tag) => new El(tag),
  createElementNS: (ns, tag) => new El(tag),
  querySelectorAll: (sel) => {
    if (sel !== '.err') return []
    const found = []
    const walk = (el) => {
      for (const c of el.children) {
        if (c instanceof El) {
          if (c.className.split(/\s+/).includes('err')) found.push(c)
          walk(c)
        }
      }
    }
    for (const root of els.values()) walk(root)
    return found
  },
}

const realFetch = globalThis.fetch
globalThis.fetch = (url, opts) => realFetch(`http://${HOST}:${PORT}` + url, opts)

// Run the page script (it calls refreshAll() at the end).
new Function(script)()

// Wait for all panels to finish loading (remote queries run in parallel).
const panelIds = [
  'cards',
  'daily',
  'edgeTraffic',
  'worlds',
  'events',
  'fps',
  'countries',
  'sessions',
  'recentEvents',
]
const deadline = Date.now() + 45_000
while (Date.now() < deadline) {
  const done = panelIds.every((id) => (els.get(id)?.innerHTML || '').length > 0)
  if (done) break
  await new Promise((r) => setTimeout(r, 500))
}

let failures = 0
function check(name, cond, detail = '') {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''))
  if (!cond) failures++
}

for (const id of panelIds) {
  const html2 = els.get(id)?.innerHTML || ''
  check('panel "' + id + '" rendered', html2.length > 0)
  check('panel "' + id + '" has no error', !html2.includes('class="err"'), html2.slice(0, 200))
}

check(
  'cards show a Sessions count',
  /Sessions<\/div><div class="value">[0-9]/.test(els.get('cards')?.innerHTML || ''),
)
check('daily renders an SVG chart', (els.get('daily')?.innerHTML || '').includes('<svg'))
check(
  'edge traffic renders an SVG chart',
  (els.get('edgeTraffic')?.innerHTML || '').includes('<svg'),
)
check(
  'worlds show Sudelfeld display name',
  (els.get('worlds')?.innerHTML || '').includes('Sudelfeld'),
)
check('events show Impact row', (els.get('events')?.innerHTML || '').includes('Impact'))
check('sessions render a table', (els.get('sessions')?.innerHTML || '').includes('<table'))
check('recent events render a table', (els.get('recentEvents')?.innerHTML || '').includes('<table'))
check(
  'status is ok',
  els.get('status')?.className === 'ok',
  'className=' + els.get('status')?.className + ' text=' + els.get('statusText')?.textContent,
)

console.log(failures === 0 ? '\nALL CHECKS PASSED' : '\n' + failures + ' CHECK(S) FAILED')
process.exit(failures === 0 ? 0 : 1)
