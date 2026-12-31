import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindControls } from '../src/ui/controls.js'

test('two thumbs steer independently and cancelled touches release movement', () => {
  const keys = ['forward', 'right', 'brake'].map((drive) => ({
    dataset: { drive },
    classList: { toggle() {} },
    setPointerCapture() {},
  }))
  const [forward, right, brake] = keys
  globalThis.window = new EventTarget()
  globalThis.document = Object.assign(new EventTarget(), { querySelectorAll: () => keys })
  try {
    const drive = bindControls({ takeOver() {}, shortcut() {} })
    const touch = (pointerId) => ({ pointerId, button: 0, preventDefault() {} })
    forward.onpointerdown(touch(1))
    right.onpointerdown(touch(2))
    assert.deepEqual(drive.read(), { forward: true, steer: -1, brake: false })
    drive.releaseSteering()
    assert.deepEqual(drive.read(), { forward: true, steer: 0, brake: false })
    right.onpointerup(touch(2))
    assert.equal(drive.read().forward, true)
    assert.equal(drive.read().steer, 0)
    forward.onpointercancel(touch(1))
    assert.equal(drive.read().forward, false)
    brake.onpointerdown(touch(3))
    assert.equal(drive.read().brake, true)
    brake.onlostpointercapture(touch(3))
    assert.equal(drive.read().brake, false)
    right.onpointerdown(touch(4))
    document.dispatchEvent(new Event('visibilitychange'))
    assert.equal(drive.read().steer, 0)
    assert.equal(drive.sprinting(), false)
    let prevented = false
    window.dispatchEvent(
      Object.assign(new Event('keydown'), {
        code: 'KeyJ',
        preventDefault() {
          prevented = true
        },
      }),
    )
    assert.equal(prevented, true)
    assert.equal(drive.sprinting(), true)
    window.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyJ' }))
    assert.equal(drive.sprinting(), false)
    window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyJ', preventDefault() {} }))
    assert.equal(drive.sprinting(), true)
    window.dispatchEvent(new Event('blur'))
    assert.equal(drive.sprinting(), false)
    // Space no longer sprints.
    window.dispatchEvent(
      Object.assign(new Event('keydown'), { code: 'Space', preventDefault() {} }),
    )
    assert.equal(drive.sprinting(), false)
  } finally {
    delete globalThis.window
    delete globalThis.document
  }
})

test('Space jumps (held for a higher jump) and J sprints', () => {
  globalThis.window = new EventTarget()
  globalThis.document = Object.assign(new EventTarget(), { querySelectorAll: () => [] })
  try {
    let jumps = 0
    const drive = bindControls({
      takeOver() {},
      shortcut() {},
      startJump: () => {
        jumps++
        return true
      },
    })
    const key = (code, type = 'keydown') =>
      window.dispatchEvent(Object.assign(new Event(type), { code, preventDefault() {} }))
    key('Space')
    assert.equal(jumps, 1)
    assert.equal(drive.jumpHeld(), true)
    key('Space', 'keyup')
    assert.equal(drive.jumpHeld(), false)
    key('KeyJ')
    assert.equal(drive.sprinting(), true)
    assert.equal(jumps, 1)
    key('KeyJ', 'keyup')
    assert.equal(drive.sprinting(), false)
  } finally {
    delete globalThis.window
    delete globalThis.document
  }
})
