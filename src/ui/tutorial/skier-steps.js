// @ts-check
// Learning Chapters 4 & 5: live-skier Ascent/Kick-Turn and Downhill/Avalanche steps.
import { t as tr } from '../../i18n/i18n.js'

// Chapter 4: Interactive Ascent & Kick-Turn lessons with the live skier.
export const ascentSteps = [
  {
    id: 'ascent_gentle',
    badgeKey: 'tut.s.ascent_gentle.badge',
    titleKey: 'tut.s.ascent_gentle.title',
    bodyKey: 'tut.s.ascent_gentle.body',
    setup: { mode: 'slope', degrees: 16, heading: 0, manual: false, pace: 1 },
    action: {
      labelKey: 'tut.s.ascent_gentle.action.label',
      run(api) {
        api.setupSlope(16, { heading: 0, manual: true, pace: 0 })
        return tr('tut.s.ascent_gentle.action.feedback')
      },
    },
  },
  {
    id: 'ascent_slip',
    badgeKey: 'tut.s.ascent_slip.badge',
    titleKey: 'tut.s.ascent_slip.title',
    bodyKey: 'tut.s.ascent_slip.body',
    setup: { mode: 'slope', degrees: 36, heading: 0, manual: false, pace: 0, autoSlip: true },
    action: {
      labelKey: 'tut.s.ascent_slip.action.label',
      run(api) {
        api.setupSlope(36, { heading: 0, manual: false, pace: 0 })
        api.triggerSlip()
        return tr('tut.s.ascent_slip.action.feedback')
      },
    },
  },
  {
    id: 'ascent_diagonal',
    badgeKey: 'tut.s.ascent_diagonal.badge',
    titleKey: 'tut.s.ascent_diagonal.title',
    bodyKey: 'tut.s.ascent_diagonal.body',
    setup: { mode: 'slope', degrees: 36, heading: 75 / 90, manual: false, pace: 1 },
    spotlights: ['#pad'],
    action: {
      labelKey: 'tut.s.ascent_diagonal.action.label',
      run(api) {
        const cur = api.getTelemetry().heading
        const next = cur > 0 ? -75 / 90 : 75 / 90
        api.setupSlope(36, { heading: next, manual: false, pace: 1 })
        return tr('tut.s.ascent_diagonal.action.feedback', {
          side: next > 0 ? tr('aside.right') : tr('aside.left'),
        })
      },
    },
    secondaryAction: {
      labelKey: 'tut.s.ascent_diagonal.secondaryAction.label',
      run(api) {
        api.setupSlope(36, { heading: 0, manual: false, pace: 0 })
        api.triggerSlip()
        return tr('tut.s.ascent_diagonal.secondary.feedback')
      },
    },
  },
  {
    id: 'ascent_why_kick',
    badgeKey: 'tut.s.ascent_why_kick.badge',
    titleKey: 'tut.s.ascent_why_kick.title',
    bodyKey: 'tut.s.ascent_why_kick.body',
    setup: { mode: 'slope', degrees: 36, heading: 75 / 90, manual: true, pace: 0 },
    spotlights: ['#kick'],
    action: {
      labelKey: 'tut.s.ascent_why_kick.action.label',
      run(api) {
        api.startTurnSlipDemo()
        return tr('tut.s.ascent_why_kick.action.feedback')
      },
    },
    secondaryAction: {
      labelKey: 'tut.s.ascent_why_kick.secondaryAction.label',
      run(api) {
        api.triggerKick()
        return tr('tut.s.ascent_why_kick.secondary.feedback')
      },
    },
  },
  {
    id: 'ascent_kick_phases',
    badgeKey: 'tut.s.ascent_kick_phases.badge',
    titleKey: 'tut.s.ascent_kick_phases.title',
    bodyKey: 'tut.s.ascent_kick_phases.body',
    setup: { mode: 'slope', degrees: 36, heading: 75 / 90, manual: true, pace: 0, autoKick: true },
    spotlights: ['#kick'],
    action: {
      labelKey: 'tut.s.ascent_kick_phases.action.label',
      run(api) {
        api.triggerKick()
        return tr('tut.s.ascent_kick_phases.action.feedback')
      },
    },
  },
  {
    id: 'ascent_strategy',
    badgeKey: 'tut.s.ascent_strategy.badge',
    titleKey: 'tut.s.ascent_strategy.title',
    bodyKey: 'tut.s.ascent_strategy.body',
    setup: { mode: 'massif', start: { x: -6, z: 4 } },
    spotlights: ['#kick'],
    action: {
      labelKey: 'tut.s.ascent_strategy.action.label',
      run(api) {
        api.triggerKick()
        return tr('tut.s.ascent_strategy.action.feedback')
      },
    },
    secondaryAction: {
      labelKey: 'tut.s.ascent_strategy.secondaryAction.label',
      run(api) {
        api.resetMassifStart()
        return tr('tut.s.ascent_strategy.secondary.feedback')
      },
    },
  },
]

// Chapter 5: Interactive Downhill & Avalanche Triggering lessons with live skier.
export const descentSteps = [
  {
    id: 'descent_turns',
    badgeKey: 'tut.s.descent_turns.badge',
    titleKey: 'tut.s.descent_turns.title',
    bodyKey: 'tut.s.descent_turns.body',
    setup: { mode: 'slope', degrees: 28, manual: false, turnStyle: 'auto', speed: 6 },
    spotlights: ['#skiPanel'],
    action: {
      labelKey: 'tut.s.descent_turns.action.label',
      run(api) {
        const order = ['short', 'auto', 'wide']
        const next = order[(order.indexOf(api.getTelemetry().turnStyle) + 1) % order.length]
        api.setTurnStyle(next)
        return next === 'short'
          ? tr('tut.s.descent_turns.action.feedback.short')
          : next === 'wide'
            ? tr('tut.s.descent_turns.action.feedback.wide')
            : tr('tut.s.descent_turns.action.feedback.auto')
      },
    },
  },
  {
    id: 'descent_manual',
    badgeKey: 'tut.s.descent_manual.badge',
    titleKey: 'tut.s.descent_manual.title',
    bodyKey: 'tut.s.descent_manual.body',
    setup: { mode: 'slope', degrees: 28, manual: true, speed: 7 },
    spotlights: ['#pad', '#telemetry'],
    action: {
      labelKey: 'tut.s.descent_manual.action.label',
      run(api) {
        api.startBrakeDemo()
        return tr('tut.s.descent_manual.action.feedback')
      },
    },
    secondaryAction: {
      labelKey: 'tut.s.descent_manual.secondaryAction.label',
      run(api) {
        api.setupSlope(28, { manual: true, speed: 8 })
        return tr('tut.s.descent_manual.secondary.feedback')
      },
    },
  },
  {
    id: 'descent_skate',
    badgeKey: 'tut.s.descent_skate.badge',
    titleKey: 'tut.s.descent_skate.title',
    bodyKey: 'tut.s.descent_skate.body',
    setup: { mode: 'slope', degrees: 4, manual: true, speed: 0 },
    spotlights: ['#pad'],
    action: {
      labelKey: 'tut.s.descent_skate.action.label',
      run(api) {
        api.startSkateDemo()
        return tr('tut.s.descent_skate.action.feedback')
      },
    },
  },
  {
    id: 'descent_trigger',
    badgeKey: 'tut.s.descent_trigger.badge',
    titleKey: 'tut.s.descent_trigger.title',
    bodyKey: 'tut.s.descent_trigger.body',
    setup: {
      mode: 'slope',
      degrees: 38,
      manual: false,
      turnStyle: 'auto',
      speed: 6,
      mapMode: 2,
      scenario: 'storm',
    },
    spotlights: ['#release', '#chance'],
    action: {
      labelKey: 'tut.s.descent_trigger.action.label',
      run(api) {
        api.triggerAvalanche('wide')
        return tr('tut.s.descent_trigger.action.feedback')
      },
    },
    secondaryAction: {
      labelKey: 'tut.s.descent_trigger.secondaryAction.label',
      run(api) {
        api.setupSlope(38, {
          manual: false,
          turnStyle: 'auto',
          speed: 6,
          mapMode: 2,
          scenario: 'storm',
        })
        return tr('tut.s.descent_trigger.secondary.feedback')
      },
    },
  },
  {
    id: 'descent_strategy',
    badgeKey: 'tut.s.descent_strategy.badge',
    titleKey: 'tut.s.descent_strategy.title',
    bodyKey: 'tut.s.descent_strategy.body',
    setup: { mode: 'massif', start: { x: 0, z: -36 }, autoRelease: true },
    spotlights: ['#riskPanel', '#release'],
    action: {
      labelKey: 'tut.s.descent_strategy.action.label',
      run(api) {
        api.triggerAvalanche('slab')
        return tr('tut.s.descent_strategy.action.feedback')
      },
    },
    secondaryAction: {
      labelKey: 'tut.s.descent_strategy.secondaryAction.label',
      run(api) {
        api.resetMassifStart()
        return tr('tut.s.descent_strategy.secondary.feedback')
      },
    },
  },
]
