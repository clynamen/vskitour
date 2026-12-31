import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRiskUI } from '../src/ui/risk-ui.js'

test('auto release checks a stationary fallen skier once and respects active slides and the toggle', () => {
  const elements = new Map()
  function element(id) {
    if (!elements.has(id))
      elements.set(id, {
        style: { setProperty() {}, removeProperty() {} },
        classList: { toggle() {} },
        querySelector: element,
        getAttribute: () => 'true',
        setAttribute() {},
        replaceChildren() {},
      })
    return elements.get(id)
  }
  const original = globalThis.document
  globalThis.document = {
    getElementById: element,
    querySelector: element,
    querySelectorAll: () => [],
    // risk-ui.js builds the risk ticks with createElement/textContent.
    createElement: () => ({ textContent: '', replaceChildren() {} }),
  }
  try {
    const snow = { offset: { x: 0, y: 0 }, setRiskLayer() {} }
    const context = { degrees: 36, caught: { impact: {} }, feet: { x: 0, z: 0 }, stepLength: 0 }
    const events = []
    const ui = createRiskUI({
      snow,
      getContext: () => context,
      onAutoTrigger: (...args) => events.push(args),
    })
    const fall = { x: 0.4, z: -0.2, speed: 3 }
    let checks = 0
    const roll = () => {
      checks++
      return 0
    }
    ui.sampleSnow()
    assert.equal(events.length, 0)
    const result = ui.sampleImpact(fall, roll)
    assert.ok(result.chance > 0 && result.automatic)
    assert.equal(events.length, 1)
    assert.equal(events[0][3], fall)
    context.sliding = true
    ui.sampleImpact(fall, roll)
    context.sliding = false
    element('randomRelease').onclick()
    const off = ui.sampleImpact(fall, roll)
    assert.equal(off.chance, result.chance)
    assert.equal(off.automatic, false)
    assert.equal(checks, 1)
    assert.equal(events.length, 1)
  } finally {
    if (original === undefined) delete globalThis.document
    else globalThis.document = original
  }
})
