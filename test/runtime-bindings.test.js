import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { Group } from 'three'
import { createSkierSession } from '../src/sim/session.js'
import { createMultiplayer } from '../src/ui/multiplayer.js'
import { createPerfHarness } from '../src/ui/perf-harness.js'

test('runtime composition uses explicit bindings instead of nullable shared refs', async () => {
  const main = await readFile('src/main.js', 'utf8')
  const controllers = await readFile('src/ui/composition/controllers.js', 'utf8')
  const frames = await readFile('src/ui/composition/frames.js', 'utf8')
  const features = await readFile('src/ui/composition/features.js', 'utf8')
  const startup = await readFile('src/ui/composition/startup.js', 'utf8')
  const index = await readFile('src/ui/composition/index.js', 'utf8')
  const source = `${main}\n${controllers}\n${frames}\n${features}\n${startup}\n${index}`
  assert.doesNotMatch(source, /RuntimeRefs|createRuntimeRefs|\brefs\./)
  assert.match(controllers, /cameraRig\.setOnTransitionDone\(hud\.updatePanel\)/)
  assert.match(controllers, /multiplayer\.setOnFx\(avalanches\.remoteFx\)/)
  assert.match(
    controllers,
    /perf\.bindControllers\(\{ riskUI, world, hud, avalanches, cameraRig \}\)/,
  )
  assert.match(controllers, /const soundPreference = createSoundPreference\(\)/)
  assert.match(frames, /createSound\(\{ appVisibility, soundPreference \}\)/)
})

test('perf controllers are required once and cannot be rebound', async () => {
  const harness = createPerfHarness({
    renderer: { getContext: () => null },
    scene: {},
    snow: {},
    graphics: { activeQuality: 'low', supportsQuality: () => true, setQuality() {} },
    loader: {},
    session: createSkierSession(),
  })
  try {
    await assert.rejects(harness.api.setScenario('tour-climb'), /controllers are not bound/)
    const controllers = {}
    harness.bindControllers(controllers)
    assert.throws(() => harness.bindControllers(controllers), /already bound/)
  } finally {
    harness.dispose()
  }
})

test('multiplayer FX handler is write-once and preserves constructor injection', () => {
  const client = createMultiplayer({ scene: new Group(), companionRig: {} })
  try {
    client.setOnFx(() => {})
    assert.throws(() => client.setOnFx(() => {}), /already bound/)
  } finally {
    client.dispose()
  }

  const constructed = createMultiplayer({
    scene: new Group(),
    companionRig: {},
    onFx() {},
  })
  try {
    assert.throws(() => constructed.setOnFx(() => {}), /already bound/)
  } finally {
    constructed.dispose()
  }
})
