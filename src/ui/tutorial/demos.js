import { t as tr } from '../../i18n/i18n.js'
import { ascentSteps, descentSteps, CH_ASCENT, CH_DESCENT } from './content.js'
import { $ } from '../dom.js'

export function createSkierDemos(ctx, stage, router) {
  let turnSlipDemo = false
  let descentDemo = null
  let wasTurning = false
  let wasSlipping = false
  let wasCaught = false

  function ascentStepApi() {
    return {
      setupSlope: (deg, opts) => {
        turnSlipDemo = false
        ctx.ascent.setupSlope(deg, opts)
      },
      triggerSlip: () => {
        turnSlipDemo = false
        ctx.ascent.triggerSlip()
      },
      triggerKick: () => {
        turnSlipDemo = false
        ctx.ascent.triggerKick()
      },
      startTurnSlipDemo: () => {
        ctx.ascent.setupSlope(36, { heading: 75 / 90, manual: true, pace: 0 })
        turnSlipDemo = true
      },
      resetMassifStart: () => {
        turnSlipDemo = false
        const s = ascentSteps[router.ascentIndex].setup.start
        ctx.ascent.setupMassif(stage.tour, s.x, s.z)
        stage.syncMassifProps()
      },
      getTelemetry: ctx.ascent.telemetry,
    }
  }

  function descentStepApi() {
    return {
      setupSlope: (deg, opts) => {
        descentDemo = null
        ctx.descent.setupSlope(deg, opts)
      },
      setTurnStyle: (style) => {
        descentDemo = null
        ctx.descent.setTurnStyle(style)
      },
      triggerAvalanche: (kind) => {
        ctx.descent.triggerAvalanche(kind)
      },
      startBrakeDemo: () => {
        ctx.descent.setupSlope(28, { manual: true, speed: 9 })
        descentDemo = { kind: 'brake', t: 0, duration: 2.1 }
      },
      startSkateDemo: () => {
        ctx.descent.setupSlope(4, { manual: true, speed: 0 })
        descentDemo = { kind: 'skate', t: 0, duration: 2.8 }
      },
      resetMassifStart: () => {
        descentDemo = null
        const s = descentSteps[router.descentIndex].setup.start
        ctx.descent.setupMassif(stage.tour, s.x, s.z)
        stage.syncMassifProps()
      },
      getTelemetry: ctx.descent.telemetry,
    }
  }

  function updateSkier(seconds) {
    const { active, chapter, ascentIndex, descentIndex } = router
    if (!active || (chapter !== CH_ASCENT && chapter !== CH_DESCENT)) return
    const steps = chapter === CH_ASCENT ? ascentSteps : descentSteps
    const idx = chapter === CH_ASCENT ? ascentIndex : descentIndex
    const step = steps[idx]
    if (step.setup.mode === 'massif') stage.syncMassifProps()
    if (chapter === CH_ASCENT) {
      if (turnSlipDemo) {
        const slipped = ctx.ascent.nudgeTurnTowardFallLine(seconds)
        if (slipped) turnSlipDemo = false
      }
      const info = ctx.ascent.telemetry()
      if (info.turning && info.phase) {
        // info.phase is a kick.phase.* translation key from the sim; resolve
        // it here at the UI edge before interpolating into the feedback text.
        $('tutFeedback').textContent = tr('tutFeedback.kickPhase', { phase: tr(info.phase) })
        $('tutFeedback').hidden = false
      } else if (wasTurning && !info.turning && !info.slipping) {
        $('tutFeedback').textContent = tr('tutFeedback.kickComplete')
        $('tutFeedback').hidden = false
      } else if (info.slipping && !wasSlipping) {
        $('tutFeedback').textContent = tr('tutFeedback.slipped')
        $('tutFeedback').hidden = false
      }
      wasTurning = info.turning
      wasSlipping = info.slipping
      return
    }
    // Chapter 5: Descent demos and live avalanche catch/recovery feedback.
    if (descentDemo) {
      descentDemo.t += seconds
      if (descentDemo.kind === 'brake') {
        ctx.descent.driveDemo({ forward: false, steer: 0, brake: true }, seconds)
      } else if (descentDemo.kind === 'skate') {
        ctx.descent.driveDemo({ forward: true, steer: 0, brake: false }, seconds)
      }
      if (descentDemo.t >= descentDemo.duration) descentDemo = null
    }
    const dInfo = ctx.descent.telemetry()
    if (dInfo.caught && !wasCaught) {
      $('tutFeedback').textContent = tr('tutFeedback.caughtDebris')
      $('tutFeedback').hidden = false
    } else if (!dInfo.caught && wasCaught) {
      $('tutFeedback').textContent = tr('tutFeedback.recovered')
      $('tutFeedback').hidden = false
    }
    wasCaught = dInfo.caught
  }

  function onBurial(info) {
    const { active, chapter } = router
    if (!active || chapter !== CH_DESCENT) return
    descentDemo = null
    wasCaught = false
    $('tutFeedback').textContent = tr('tutFeedback.fullBurial', {
      cm: Math.round(info.clearance * 100),
    })
    $('tutFeedback').hidden = false
  }

  function stop() {
    turnSlipDemo = false
    descentDemo = null
  }
  function resetAscent() {
    turnSlipDemo = false
    wasTurning = wasSlipping = false
  }
  function resetDescent() {
    descentDemo = null
    wasCaught = false
  }
  return { stop, resetAscent, resetDescent, ascentStepApi, descentStepApi, updateSkier, onBurial }
}
