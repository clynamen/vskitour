import { createSkierDemos } from './demos.js'
import { clearSpotlights, renderStepCard, setCardCollapsed, syncCardDisclaimer } from './card.js'
// Interactive 5-chapter learning UI, chapter router, and live ascent/descent demos.
import * as T from 'three'
import { onLanguageChange, t as tr } from '../../i18n/i18n.js'
import {
  ascentSteps,
  avalancheTypeSteps,
  CH_ASCENT,
  CH_DESCENT,
  CH_LAB,
  CH_TERRAIN,
  CH_TYPES,
  descentSteps,
  massifRiskState,
  tutorialSteps,
} from './content.js'
import { createTutorialStage } from './stage.js'
import { $ } from '../dom.js'

const { clamp } = T.MathUtils

export function createTutorial(ctx) {
  const card = $('tutorialCard')
  const pinsEl = $('tutPins')
  let active = false
  let chapter = 1
  let ascentIndex = 0
  let descentIndex = 0
  let terrainIndex = 0
  let typeIndex = 0
  let acknowledged = false
  let saved = null
  const stage = createTutorialStage({
    ctx,
    card,
    pinsEl,
    getChapter: () => chapter,
    getActive: () => active,
  })

  function terrainStepApi() {
    return {
      getState: ctx.getState,
      setState: (next) => {
        ctx.applyState(next)
        ctx.onProbe(stage.probe)
        stage.refreshLabStats()
      },
      setProbe: stage.setProbeByKey,
      probeAt(key) {
        const point = stage.tour.landmarks[key]
        return stage.probe.x === point.x && stage.probe.z === point.z
      },
    }
  }

  const demos = createSkierDemos(ctx, stage, {
    get active() {
      return active
    },
    get chapter() {
      return chapter
    },
    get ascentIndex() {
      return ascentIndex
    },
    get descentIndex() {
      return descentIndex
    },
  })

  function makeTypeStepView(step) {
    return {
      ...step,
      action: {
        label: tr('tutAction.replayRelease'),
        run() {
          const s = stage.playTypeDemo(step.demo, false)
          return s ? `${s.name} · ${step.demo.degrees}° slope · ${Math.round(s.dist)} m runout` : ''
        },
      },
      secondaryAction: {
        label: stage.typeSpeed < 1 ? tr('tutAction.speedSlow') : tr('tutAction.speedNormal'),
        run() {
          const speed = stage.toggleTypeSpeed()
          $('tutAction2').textContent =
            speed < 1 ? tr('tutAction.speedSlow') : tr('tutAction.speedNormal')
          return speed < 1 ? tr('tutFeedback.slowMo') : tr('tutFeedback.normalSpeed')
        },
      },
    }
  }

  // Re-render only the current step card after a language switch, without
  // re-running setups, camera moves or demos. Chapter 3 (Trigger Lab) uses
  // static data-i18n markup and is handled by applyTranslations itself.
  function refreshCard() {
    if (!active) return
    if (chapter === CH_TYPES) {
      const step = avalancheTypeSteps[typeIndex]
      const nextLabel =
        typeIndex === avalancheTypeSteps.length - 1 ? tr('tutNext.ch2') : tr('tut.next')
      const stepView = makeTypeStepView(step)
      renderStepCard(
        chapter,
        avalancheTypeSteps.map((s, i) => (i === typeIndex ? stepView : s)),
        typeIndex,
        {},
        goTypes,
        nextLabel,
      )
    } else if (chapter === CH_TERRAIN) {
      const nextLabel =
        terrainIndex === tutorialSteps.length - 1 ? tr('tutNext.ch3') : tr('tut.next')
      renderStepCard(chapter, tutorialSteps, terrainIndex, terrainStepApi(), goTerrain, nextLabel)
    } else if (chapter === CH_ASCENT) {
      const nextLabel = ascentIndex === ascentSteps.length - 1 ? tr('tutNext.ch5') : tr('tut.next')
      renderStepCard(chapter, ascentSteps, ascentIndex, demos.ascentStepApi(), goAscent, nextLabel)
    } else if (chapter === CH_DESCENT) {
      const nextLabel =
        descentIndex === descentSteps.length - 1 ? tr('tutNext.finish') : tr('tut.next')
      renderStepCard(
        chapter,
        descentSteps,
        descentIndex,
        demos.descentStepApi(),
        goDescent,
        nextLabel,
      )
    }
  }
  // Captured so dispose() can unsubscribe; the subscription stays active
  // across enter/leave — the tutorial is an app-lifetime singleton in
  // production and must keep refreshing the step card on language switches.
  const offLanguageChange = onLanguageChange(refreshCard)

  function goAscent(index) {
    ascentIndex = clamp(index, 0, ascentSteps.length - 1)
    demos.resetAscent()
    const step = ascentSteps[ascentIndex]
    document.body.classList.toggle('tut-massif', step.setup.mode === 'massif')
    if (step.setup.mode === 'slope') {
      stage.detachMassifProps()
      ctx.ascent.setupSlope(step.setup.degrees, step.setup)
      if (step.setup.autoSlip) ctx.ascent.triggerSlip()
      if (step.setup.autoKick) ctx.ascent.triggerKick()
    } else {
      const tour = stage.ensureTour()
      ctx.ascent.setupMassif(tour, step.setup.start.x, step.setup.start.z)
      stage.attachMassifProps(ctx.snow.offset.x, ctx.snow.offset.y)
    }
    refreshCard()
  }

  function goDescent(index) {
    descentIndex = clamp(index, 0, descentSteps.length - 1)
    demos.resetDescent()
    const step = descentSteps[descentIndex]
    document.body.classList.toggle('tut-massif', step.setup.mode === 'massif')
    if (step.setup.mode === 'slope') {
      stage.detachMassifProps()
      ctx.descent.setupSlope(step.setup.degrees, step.setup)
    } else {
      const tour = stage.ensureTour()
      ctx.descent.setupMassif(tour, step.setup.start.x, step.setup.start.z)
      stage.attachMassifProps(ctx.snow.offset.x, ctx.snow.offset.y)
    }
    refreshCard()
  }

  function goTerrain(index) {
    terrainIndex = clamp(index, 0, tutorialSteps.length - 1)
    const step = tutorialSteps[terrainIndex]
    ctx.applyState(step.state)
    stage.setProbeByKey(step.probe)
    stage.rebuildRings(step.pins || [])
    refreshCard()
    stage.frameTerrainStep(step)
  }

  function goTypes(index) {
    typeIndex = clamp(index, 0, avalancheTypeSteps.length - 1)
    const step = avalancheTypeSteps[typeIndex]
    const slide = stage.playTypeDemo(step.demo, true)
    refreshCard()
    if (slide) {
      $('tutFeedback').textContent = tr('tutFeedback.liveDemo', {
        name: slide.name,
        deg: step.demo.degrees,
        scenario: step.demo.scenario,
      })
      $('tutFeedback').hidden = false
    }
  }

  function setChapter(nextChapter) {
    const prev = chapter
    chapter = nextChapter
    demos.stop()
    for (const b of document.querySelectorAll('#tutParts button')) {
      b.setAttribute('aria-pressed', Number(b.dataset.ch) === chapter)
    }
    $('tutPart1Body').hidden = chapter === CH_LAB
    $('tutPart2Body').hidden = chapter !== CH_LAB
    $('tutNav').hidden = chapter === CH_LAB
    $('labNav').hidden = chapter !== CH_LAB
    $('tutStep').hidden = chapter === CH_LAB
    // Chapter switches (including into/out of the Trigger Lab, which has no
    // step card) also restart the text scroll at the top.
    $('tutScroll').scrollTop = 0
    document.body.classList.toggle('tut-types', chapter === CH_TYPES)
    document.body.classList.toggle('tut-terrain', chapter === CH_TERRAIN || chapter === CH_LAB)
    document.body.classList.toggle('tut-ascent', chapter === CH_ASCENT)
    document.body.classList.toggle('tut-descent', chapter === CH_DESCENT)
    document.body.classList.remove('tut-massif')
    clearSpotlights()

    if (chapter === CH_ASCENT) {
      stage.clearDioramaScene()
      ctx.ascent.enter()
      goAscent(ascentIndex)
      return
    }
    if (chapter === CH_DESCENT) {
      stage.clearDioramaScene()
      ctx.descent.enter()
      goDescent(descentIndex)
      return
    }
    if (chapter === CH_TYPES) {
      stage.clearDioramaScene()
      stage.ensureOrbit()
      goTypes(typeIndex)
      return
    }
    // Switching from Types (Ch. 1), live-skier Chapters 4/5, or initial entry into massif diorama Chapters 2/3.
    if ((prev !== CH_TERRAIN && prev !== CH_LAB) || !stage.hasOrbit) {
      ctx.enterDiorama(stage.ensureTour())
      stage.ensureDiorama()
    }
    stage.stopActiveSlide()
    if (chapter === CH_TERRAIN) {
      stage.updatePlunger()
      goTerrain(terrainIndex)
      return
    }
    stage.clearPins()
    ctx.applyState(massifRiskState())
    $('labResult').hidden = true
    stage.selectLabPreset('leeBowl')
  }

  function syncDisclaimer() {
    syncCardDisclaimer(card, acknowledged, chapter)
  }

  function enter(startChapter = CH_TYPES) {
    if (active) {
      setChapter(startChapter)
      syncDisclaimer()
      return
    }
    active = true
    saved = ctx.capture()
    ascentIndex = 0
    descentIndex = 0
    terrainIndex = 0
    typeIndex = 0
    stage.resetSession()
    chapter = 0
    stage.attachPointer()
    document.body.classList.add('tutorial')
    card.hidden = false
    setChapter(startChapter)
    syncDisclaimer()
  }

  function leave() {
    if (!active) return
    active = false
    demos.stop()
    clearSpotlights()
    stage.dispose()
    stage.detachPointer()
    card.hidden = true
    document.body.classList.remove(
      'tutorial',
      'tut-ascent',
      'tut-descent',
      'tut-terrain',
      'tut-types',
      'tut-massif',
    )
    ctx.restore(saved)
    saved = null
  }

  $('tutUnderstand')?.addEventListener('click', () => {
    acknowledged = true
    syncDisclaimer()
  })
  $('tutCollapse')?.addEventListener('click', () =>
    setCardCollapsed(card, !card.classList.contains('collapsed')),
  )
  for (const b of document.querySelectorAll('#tutParts button')) {
    b.onclick = () => {
      if (!acknowledged) return
      setCardCollapsed(card, false)
      setChapter(Number(b.dataset.ch))
      syncDisclaimer()
      b.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
    }
  }
  $('tutMoreBtn').onclick = () => {
    const el = $('tutDetails')
    const btn = $('tutMoreBtn')
    const open = el.hidden
    el.hidden = !open
    btn.setAttribute('aria-expanded', String(open))
    btn.textContent = open ? tr('tut.lessDetails') : tr('tut.moreDetails')
  }
  $('labPrev').onclick = () => {
    terrainIndex = tutorialSteps.length - 1
    setChapter(CH_TERRAIN)
  }
  $('labNext').onclick = () => {
    ascentIndex = 0
    setChapter(CH_ASCENT)
  }
  function previousStep() {
    if (chapter === CH_TYPES) goTypes(typeIndex - 1)
    else if (chapter === CH_TERRAIN) {
      if (terrainIndex === 0) {
        typeIndex = avalancheTypeSteps.length - 1
        setChapter(CH_TYPES)
      } else goTerrain(terrainIndex - 1)
    } else if (chapter === CH_ASCENT) {
      if (ascentIndex === 0) setChapter(CH_LAB)
      else goAscent(ascentIndex - 1)
    } else if (chapter === CH_DESCENT) {
      if (descentIndex === 0) {
        ascentIndex = ascentSteps.length - 1
        setChapter(CH_ASCENT)
      } else goDescent(descentIndex - 1)
    }
  }
  function nextStep() {
    if (chapter === CH_TYPES) {
      if (typeIndex === avalancheTypeSteps.length - 1) setChapter(CH_TERRAIN)
      else goTypes(typeIndex + 1)
    } else if (chapter === CH_TERRAIN) {
      if (terrainIndex === tutorialSteps.length - 1) setChapter(CH_LAB)
      else goTerrain(terrainIndex + 1)
    } else if (chapter === CH_ASCENT) {
      if (ascentIndex === ascentSteps.length - 1) setChapter(CH_DESCENT)
      else goAscent(ascentIndex + 1)
    } else if (chapter === CH_DESCENT) {
      if (descentIndex === descentSteps.length - 1) leave()
      else goDescent(descentIndex + 1)
    }
  }
  $('tutPrev').onclick = previousStep
  $('tutNext').onclick = nextStep
  $('tutExit').onclick = () => {
    setCardCollapsed(card, false)
    leave()
  }
  $('labForce').oninput = () => stage.setLabForce(Number($('labForce').value))
  $('labPress').onclick = stage.pressSnow
  $('labResetSnow').onclick = stage.resetLabSnow
  for (const b of document.querySelectorAll('#labPresets button')) {
    b.onclick = () => stage.selectLabPreset(b.dataset.preset)
  }

  // Named so dispose() can remove it; the listener stays registered across
  // enter/leave — the tutorial is an app-lifetime singleton in production.
  function onKeyDown(e) {
    if (!active) return
    if (e.target?.matches?.('input,select,textarea')) return
    if (e.code === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      leave()
    } else if (!acknowledged) return
    else if (
      (chapter === CH_TYPES || chapter === CH_TERRAIN) &&
      (e.code === 'ArrowRight' || e.code === 'ArrowLeft')
    ) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.code === 'ArrowRight') nextStep()
      else if (chapter !== CH_TYPES || typeIndex > 0) previousStep()
    } else if (chapter === CH_LAB && e.code === 'Space') {
      e.preventDefault()
      e.stopImmediatePropagation()
      stage.pressSnow()
    }
  }
  window.addEventListener('keydown', onKeyDown, true)

  // Final teardown for test fixtures that create fresh tutorial instances per
  // test. Never called in production (the tutorial is an app-lifetime
  // singleton); removes the window and i18n listeners registered above so they
  // do not accumulate across tests. Idempotent. Does not alter tutorial or
  // session state — leave() owns the enter/leave lifecycle.
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    window.removeEventListener('keydown', onKeyDown, true)
    offLanguageChange()
  }

  return {
    get active() {
      return active
    },
    get chapter() {
      return chapter
    },
    get usesDiorama() {
      return active && chapter <= CH_LAB
    },
    get allowAutoRelease() {
      return active && chapter === CH_DESCENT && !!descentSteps[descentIndex]?.setup.autoRelease
    },
    get probe() {
      return stage.probe
    },
    get tour() {
      return stage.tour
    },
    refreshLabStats: stage.refreshLabStats,
    updateSkier: demos.updateSkier,
    onBurial: demos.onBurial,
    enter,
    leave,
    dispose,
    render: stage.render,
    setChapter,
    goAscent,
    goDescent,
    goTerrain,
    goTypes,
    pressSnow: stage.pressSnow,
  }
}
