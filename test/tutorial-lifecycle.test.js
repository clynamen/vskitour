// Tutorial chapter-lifecycle integration tests (acceptance matrix row:
// "Move from tutorial chapter 3 to 4 to 5 and exit").
//
// Drives the real tutorial bridge (src/ui/tutorial/bridge.js), chapter router
// (src/ui/tutorial.js) and diorama stage over the shared fixture
// (test/helpers/tutorial-bridge-fixture.js): real session, real Three.js
// scene graph and OrbitControls, real Trigger Lab likelihood evaluation,
// stubbed DOM/rendering/app boundaries. Frame routing is asserted through the
// real selectFrameView (src/ui/frame-loop.js): the diorama view
// hands off to live gameplay stepping when the chapter leaves the diorama.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { selectFrameView } from '../src/ui/frame-loop.js'
import { createSkierSession } from '../src/sim/session.js'
import { CH_ASCENT, CH_DESCENT, CH_LAB, CH_TYPES } from '../src/ui/tutorial/content.js'
import { createTutorialFixture } from './helpers/tutorial-bridge-fixture.js'

const view = (tutorial) => selectFrameView({ diorama: tutorial.usesDiorama })

test('avalanche demos and Trigger Lab clear the visible tracks and preserve the original tour', async (t) => {
  const { snow, tutorial, app } = await createTutorialFixture(t)
  const { tracks, offset } = snow
  const { data, width } = tracks.texture.image
  const center = (width / 2) * width + width / 2
  tracks.groove(0, -6, 0, 12, 0.06)
  tracks.refresh(offset)
  assert.equal(data[center], 255)
  for (const chapter of [CH_TYPES, CH_LAB]) {
    const version = tracks.texture.version
    app.graphics.present = () => {
      assert.equal(data[center], 0, 'old tracks must be gone before drawing the snow')
      assert.ok(tracks.texture.version > version, 'the cleared texture needs a GPU upload')
    }
    tutorial.enter(chapter)
    tutorial.render(0.05, false)
    tutorial.leave()
    tracks.refresh(offset)
    assert.equal(data[center], 255, 'the first gameplay refresh restores the original tracks')
  }
})

test('chapter buttons stay inert until the disclaimer is acknowledged', async (t) => {
  const f = await createTutorialFixture(t)
  f.tutorial.enter()
  assert.equal(f.tutorial.chapter, 1)
  // The disclaimer gate: chapter buttons do nothing before acknowledgement.
  f.chapterButton(3).click()
  assert.equal(f.tutorial.chapter, 1, 'the chapter button is gated by the disclaimer')
  f.el('tutUnderstand').click()
  f.chapterButton(3).click()
  assert.equal(f.tutorial.chapter, CH_LAB, 'the chapter button works once acknowledged')
  f.el('tutExit').click()
  assert.equal(f.tutorial.active, false)
})

test('chapters 3 to 4 to 5 hand the diorama off to live stepping and exit restores the captured state', async (t) => {
  const f = await createTutorialFixture(t)
  const { tutorial, s, calls, el } = f

  s.distance = 433
  s.vertical = 84
  s.run.speed = 4
  s.run.yaw = 0.9
  s.manualView = true
  s.followYaw = 1.25
  f.snow.offset.set(-66, 310)
  f.snow.ledger.deposit.setCell(3, 5, 1.2)
  f.snow.tracks.groove(0, 0, 5, 4, 0.2)
  const savedTracks = f.snow.tracks.snapshot()

  // Enter at chapter 1 (the menu binding's default), acknowledge the
  // disclaimer, then jump to the Trigger Lab (chapter 3) via the chapter bar.
  tutorial.enter()
  assert.equal(tutorial.active, true)
  assert.equal(tutorial.chapter, 1)
  el('tutUnderstand').click()
  f.chapterButton(CH_LAB).click()

  // Chapter 3 (Trigger Lab): the diorama owns rendering and the frame view.
  assert.equal(tutorial.chapter, CH_LAB)
  assert.equal(tutorial.usesDiorama, true)
  assert.equal(view(tutorial), 'diorama')
  assert.equal(f.app.controls.enabled, false, 'the diorama took over the controls')
  assert.equal(f.app.stride.root.visible, false, 'the live skier is hidden in the diorama')
  assert.equal(s.tour, tutorial.tour, 'the diorama world replaced the tour')
  assert.equal(s.tour.tutorial, true)
  assert.equal(f.document.body.classList.contains('tutorial'), true)
  assert.ok(calls.startWorld.includes(tutorial.tour), 'enterDiorama started the tutorial world')

  // Chapter 3 -> 4 via the lab's own navigation control.
  el('labNext').click()
  assert.equal(tutorial.chapter, CH_ASCENT)
  // The diorama hands off to live stepping: the frame view falls back to
  // gameplay and the live skier takes the controls back.
  assert.equal(tutorial.usesDiorama, false)
  assert.equal(view(tutorial), 'gameplay')
  assert.equal(f.app.controls.enabled, true)
  assert.equal(f.app.stride.root.visible, true)
  assert.deepEqual(calls.switchMode, [[false, false]], 'ascent mode entered')
  assert.deepEqual(calls.setPlayback, [1], 'real-time playback for the live lesson')
  assert.equal(s.running, true, 'the play button started the paused session')
  assert.equal(s.tour, null, 'the slope lesson runs on a practice world')
  assert.equal(el('pitch').value, 16, 'the first ascent step set its slope')
  assert.ok(calls.pitch.length > 0, 'the snow pitch followed the lesson slope')
  assert.equal(el('tutStep').textContent, '1 / 6')
  // Live stepping runs against the real session without the diorama.
  tutorial.updateSkier(0.016)

  // Chapter controls walk the ascent steps in both directions.
  for (const expected of ['2 / 6', '3 / 6', '4 / 6', '5 / 6', '6 / 6']) {
    el('tutNext').click()
    assert.equal(el('tutStep').textContent, expected)
    assert.equal(tutorial.chapter, CH_ASCENT)
  }
  el('tutPrev').click()
  assert.equal(el('tutStep').textContent, '5 / 6')
  el('tutNext').click()
  assert.equal(el('tutStep').textContent, '6 / 6')

  // The last ascent step's Next moves to chapter 5 (Descent).
  el('tutNext').click()
  assert.equal(tutorial.chapter, CH_DESCENT)
  assert.equal(tutorial.usesDiorama, false)
  assert.equal(view(tutorial), 'gameplay')
  assert.equal(el('tutStep').textContent, '1 / 5')
  assert.equal(s.downhill, true, 'descent mode entered')
  assert.deepEqual(calls.switchMode.at(-1), [true, false])

  // Chapter 5 controls: step forward, then run the brake demo action.
  el('tutNext').click()
  assert.equal(el('tutStep').textContent, '2 / 5')
  el('tutAction').click()
  assert.equal(el('tutFeedback').hidden, false, 'the demo action posted feedback')
  assert.equal(tutorial.demoDrive, null, 'no demo input before the first live step')
  // Live stepping forwards the demo input to the skier simulator boundary.
  tutorial.updateSkier(0.016)
  assert.deepEqual(tutorial.demoDrive, { forward: false, steer: 0, brake: true })

  // Exit: the captured pre-tutorial state is restored and demo input cleared.
  el('tutExit').click()
  assert.equal(tutorial.active, false)
  assert.equal(tutorial.demoDrive, null, 'demo input is cleared on exit')
  assert.equal(s.tour, f.originalTour, 'the captured tour is restored')
  assert.equal(calls.startWorld.at(-1), f.originalTour)
  assert.equal(s.downhill, true, 'the captured mode is restored')
  assert.equal(s.manual, true, 'the captured control mode is restored')
  assert.deepEqual(calls.controlMode, [true])
  assert.equal(s.running, false, 'the captured running state is restored')
  assert.equal(s.turnStyle, 'wide', 'the captured turn style is restored')
  assert.equal(s.distance, 433)
  assert.equal(s.vertical, 84)
  assert.equal(s.run.speed, 4)
  assert.equal(s.run.yaw, 0.9)
  assert.equal(s.manualView, true)
  assert.equal(s.followYaw, 1.25)
  // The first real descent step continues the pre-Learning run.
  const expected = createSkierSession()
  expected.run = { ...s.run }
  expected.degrees = s.degrees
  expected.manual = s.manual
  expected.turnStyle = s.turnStyle
  const input = { forward: true, steer: 0, brake: false }
  const actualStep = s.stepDescent(0.016, input, null)
  const expectedStep = expected.stepDescent(0.016, input, null)
  assert.deepEqual(actualStep, expectedStep)
  assert.deepEqual(s.run, expected.run)
  assert.deepEqual(f.snow.offset.toArray(), [-66, 310])
  assert.equal(f.snow.ledger.deposit.getCell(3, 5), 1.2)
  assert.deepEqual(f.snow.tracks.snapshot(), savedTracks)
  const restored = calls.applyState.at(-1)
  assert.equal(restored.scenario, 'storm', 'the captured risk scenario is restored')
  assert.equal(restored.wind, 'W', 'the captured wind is restored')
  assert.equal(restored.mapMode, 1, 'the captured risk map mode is restored')
  assert.equal(f.app.controls.enabled, true)
  assert.equal(f.app.stride.root.visible, true)
  assert.equal(f.document.body.classList.contains('tutorial'), false)
  assert.equal(view(tutorial), 'gameplay', 'gameplay stepping resumes after the exit')
})

test('immediate exit from Learning restores the tour position and progress', async (t) => {
  const f = await createTutorialFixture(t)
  f.s.distance = 433
  f.s.vertical = 84
  f.snow.offset.set(-66, 310)
  f.tutorial.enter()
  f.el('tutExit').click()
  assert.equal(f.s.distance, 433)
  assert.equal(f.s.vertical, 84)
  assert.deepEqual(f.snow.offset.toArray(), [-66, 310])
})
