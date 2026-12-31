// @ts-check
// Learning Chapter 2: Pregenerated massif walkthrough of every overlay & Δp concept.
import { t as tr } from '../../i18n/i18n.js'
import { defaultFactors } from '../../sim/likelihood.js'

export const tutorialSteps = [
  {
    id: 'welcome',
    badgeKey: 'tut.s.welcome.badge',
    titleKey: 'tut.s.welcome.title',
    bodyKey: 'tut.s.welcome.body',
    state: {
      mapMode: 0,
      scenario: 'drifted',
      wind: 'NW',
      layer: 'combined',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'leeBowl',
    camera: { pos: [125, 76, 22], target: [6, 18, -64] },
    spotlights: ['#risk', '#overlay'],
    pins: [
      {
        at: 'ridge',
        labelKey: 'tut.s.welcome.pin.ridge.label',
        detailKey: 'tut.s.welcome.pin.ridge.detail',
        tone: 'safe',
      },
      {
        at: 'leeBowl',
        labelKey: 'tut.s.welcome.pin.leeBowl.label',
        detailKey: 'tut.s.welcome.pin.leeBowl.detail',
        tone: 'risk',
      },
      {
        at: 'forestSlope',
        labelKey: 'tut.s.welcome.pin.forestSlope.label',
        detailKey: 'tut.s.welcome.pin.forestSlope.detail',
        tone: 'safe',
      },
      {
        at: 'runoutBench',
        labelKey: 'tut.s.welcome.pin.runoutBench.label',
        detailKey: 'tut.s.welcome.pin.runoutBench.detail',
        tone: 'warn',
      },
    ],
  },
  {
    id: 'slope',
    badgeKey: 'tut.s.slope.badge',
    titleKey: 'tut.s.slope.title',
    bodyKey: 'tut.s.slope.body',
    state: {
      mapMode: 1,
      scenario: 'drifted',
      wind: 'NW',
      layer: 'combined',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'leeBowl',
    camera: { pos: [118, 74, 10], target: [8, 16, -64] },
    spotlights: ['#overlay', '#legend'],
    pins: [
      {
        at: 'leeBowl',
        labelKey: 'tut.s.slope.pin.leeBowl.label',
        detailKey: 'tut.s.slope.pin.leeBowl.detail',
        tone: 'risk',
      },
      {
        at: 'runoutBench',
        labelKey: 'tut.s.slope.pin.runoutBench.label',
        detailKey: 'tut.s.slope.pin.runoutBench.detail',
        tone: 'safe',
      },
      {
        at: 'ridge',
        labelKey: 'tut.s.slope.pin.ridge.label',
        detailKey: 'tut.s.slope.pin.ridge.detail',
        tone: 'safe',
      },
    ],
  },
  {
    id: 'combined',
    badgeKey: 'tut.s.combined.badge',
    titleKey: 'tut.s.combined.title',
    bodyKey: 'tut.s.combined.body',
    state: {
      mapMode: 2,
      scenario: 'drifted',
      wind: 'NW',
      layer: 'combined',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'leeBowl',
    camera: { pos: [122, 74, 24], target: [12, 16, -56] },
    spotlights: ['#risk', '#riskLayers button[data-layer=combined]'],
    pins: [
      {
        at: 'leeBowl',
        labelKey: 'tut.s.combined.pin.leeBowl.label',
        detailKey: 'tut.s.combined.pin.leeBowl.detail',
        tone: 'risk',
      },
      {
        at: 'forestSlope',
        labelKey: 'tut.s.combined.pin.forestSlope.label',
        detailKey: 'tut.s.combined.pin.forestSlope.detail',
        tone: 'safe',
      },
    ],
  },
  {
    id: 'scenarios',
    badgeKey: 'tut.s.scenarios.badge',
    titleKey: 'tut.s.scenarios.title',
    bodyKey: 'tut.s.scenarios.body',
    state: {
      mapMode: 2,
      scenario: 'drifted',
      wind: 'NW',
      layer: 'combined',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'southFace',
    camera: { pos: [105, 78, 52], target: [6, 16, -50] },
    spotlights: ['#scenarioNav'],
    action: {
      labelKey: 'tut.s.scenarios.action.label',
      run(api) {
        const order = ['drifted', 'storm', 'spring', 'settled']
        const next = order[(order.indexOf(api.getState().scenario) + 1) % order.length]
        api.setState({ scenario: next })
        // next is one of the scenario names in order above; every scenario has
        // an 'aside.*' entry in i18n-en.js (verified against the dictionaries),
        // so the cast only satisfies tr()'s TranslationKey parameter.
        return tr('tut.s.scenarios.action.feedback', {
          name: tr(/** @type {import('../../i18n/i18n.js').TranslationKey} */ ('aside.' + next)),
        })
      },
    },
    pins: [
      {
        at: 'leeBowl',
        labelKey: 'tut.s.scenarios.pin.leeBowl.label',
        detailKey: 'tut.s.scenarios.pin.leeBowl.detail',
        tone: 'risk',
      },
      {
        at: 'southFace',
        labelKey: 'tut.s.scenarios.pin.southFace.label',
        detailKey: 'tut.s.scenarios.pin.southFace.detail',
        tone: 'warn',
      },
    ],
  },
  {
    id: 'delta_vs_terrain',
    badgeKey: 'tut.s.delta_vs_terrain.badge',
    titleKey: 'tut.s.delta_vs_terrain.title',
    bodyKey: 'tut.s.delta_vs_terrain.body',
    state: {
      mapMode: 2,
      scenario: 'drifted',
      wind: 'NW',
      layer: 'wind',
      view: 1,
      factors: { ...defaultFactors },
    },
    probe: 'runoutBench',
    camera: { pos: [132, 68, 26], target: [44, 12, -64] },
    spotlights: ['#riskViewNav', '#riskLegend'],
    action: {
      labelKey: 'tut.s.delta_vs_terrain.action.label',
      run(api) {
        const next = api.getState().view === 1 ? 0 : 1
        api.setState({ view: next })
        api.setProbe(next === 0 ? 'leeBowl' : 'runoutBench')
        return next === 0
          ? tr('tut.s.delta_vs_terrain.action.feedback.risk')
          : tr('tut.s.delta_vs_terrain.action.feedback.terrain')
      },
    },
    pins: [
      {
        at: 'runoutBench',
        labelKey: 'tut.s.delta_vs_terrain.pin.runoutBench.label',
        detailKey: 'tut.s.delta_vs_terrain.pin.runoutBench.detail',
        tone: 'warn',
      },
      {
        at: 'leeBowl',
        labelKey: 'tut.s.delta_vs_terrain.pin.leeBowl.label',
        detailKey: 'tut.s.delta_vs_terrain.pin.leeBowl.detail',
        tone: 'risk',
      },
    ],
  },
  {
    id: 'wind',
    badgeKey: 'tut.s.wind.badge',
    titleKey: 'tut.s.wind.title',
    bodyKey: 'tut.s.wind.body',
    state: {
      mapMode: 2,
      scenario: 'drifted',
      wind: 'NW',
      layer: 'wind',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'leeBowl',
    camera: { pos: [12, 102, 48], target: [0, 18, -64] },
    spotlights: ['#windRow', '#windBadge', '#riskLayers button[data-layer=wind]'],
    action: {
      labelKey: 'tut.s.wind.action.label',
      run(api) {
        const next = api.getState().wind === 'NW' ? 'E' : 'NW'
        api.setState({ wind: next })
        api.setProbe(next === 'NW' ? 'leeBowl' : 'rollover')
        return next === 'NW'
          ? tr('tut.s.wind.action.feedbackNW', { wind: next })
          : tr('tut.s.wind.action.feedbackE', { wind: next })
      },
    },
    secondaryAction: {
      labelKey: 'tut.s.wind.secondaryAction.label',
      run(api) {
        const next = api.getState().view === 0 ? 1 : 0
        api.setState({ view: next })
        return next
          ? tr('tut.s.wind.secondary.feedback.terrain')
          : tr('tut.s.wind.secondary.feedback.risk')
      },
    },
    pins: [
      {
        at: 'leeBowl',
        labelKey: 'tut.s.wind.pin.leeBowl.label',
        detailKey: 'tut.s.wind.pin.leeBowl.detail',
        tone: 'risk',
      },
      {
        at: 'rollover',
        labelKey: 'tut.s.wind.pin.rollover.label',
        detailKey: 'tut.s.wind.pin.rollover.detail',
        tone: 'safe',
      },
    ],
  },
  {
    id: 'aspect',
    badgeKey: 'tut.s.aspect.badge',
    titleKey: 'tut.s.aspect.title',
    bodyKey: 'tut.s.aspect.body',
    state: {
      mapMode: 2,
      scenario: 'drifted',
      wind: 'W',
      layer: 'aspect',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'northFace',
    camera: { pos: [132, 76, -64], target: [0, 16, -64] },
    spotlights: ['#riskLayers button[data-layer=aspect]', '#spring', '#drifted'],
    action: {
      labelKey: 'tut.s.aspect.action.label',
      run(api) {
        const next = api.getState().scenario === 'spring' ? 'drifted' : 'spring'
        api.setState({ scenario: next })
        api.setProbe(next === 'spring' ? 'southFace' : 'northFace')
        return next === 'spring'
          ? tr('tut.s.aspect.action.feedback.spring')
          : tr('tut.s.aspect.action.feedback.drifted')
      },
    },
    pins: [
      {
        at: 'northFace',
        labelKey: 'tut.s.aspect.pin.northFace.label',
        detailKey: 'tut.s.aspect.pin.northFace.detail',
        tone: 'risk',
      },
      {
        at: 'southFace',
        labelKey: 'tut.s.aspect.pin.southFace.label',
        detailKey: 'tut.s.aspect.pin.southFace.detail',
        tone: 'safe',
      },
    ],
  },
  {
    id: 'shape',
    badgeKey: 'tut.s.shape.badge',
    titleKey: 'tut.s.shape.title',
    bodyKey: 'tut.s.shape.body',
    details: [
      { headingKey: 'tut.s.shape.profileHeading', textKey: 'tut.s.shape.profile' },
      { headingKey: 'tut.s.shape.crossSlopeHeading', textKey: 'tut.s.shape.crossSlope' },
    ],
    state: {
      mapMode: 2,
      scenario: 'storm',
      wind: 'N',
      layer: 'shape',
      view: 0,
      // Keep wind loading from obscuring the curvature comparison.
      factors: { ...defaultFactors, wind: false },
    },
    probe: 'rolloverLip',
    camera: { pos: [-12, 148, -159], target: [-6, -16, -94], compactLift: 0.32 },
    spotlights: ['#riskLayers button[data-layer=shape]'],
    action: {
      labelKey: 'tut.s.shape.compare',
      run(api) {
        const rib = !api.probeAt('northFace')
        api.setProbe(rib ? 'northFace' : 'rolloverLip')
        return rib ? tr('tut.s.shape.pin.ridge.detail') : tr('tut.s.shape.pin.rollover.detail')
      },
    },
    secondaryAction: {
      labelKey: 'tut.s.shape.secondaryAction.label',
      run(api) {
        const next = api.getState().view === 0 ? 1 : 0
        api.setState({ view: next })
        return next
          ? tr('tut.s.shape.secondary.feedback.terrain')
          : tr('tut.s.shape.secondary.feedback.risk')
      },
    },
    pins: [
      {
        // The north rib is clear of the groomed trail on the south face.
        at: 'northFace',
        axis: 'across',
        radius: 13,
        labelKey: 'tut.s.shape.pin.ridge.label',
        detailKey: 'tut.s.shape.pin.ridge.detail',
        tone: 'safe',
      },
      {
        at: 'leeBowl',
        labelKey: 'tut.s.shape.pin.leeBowl.label',
        detailKey: 'tut.s.shape.pin.leeBowl.detail',
        tone: 'risk',
      },
      {
        at: 'rolloverLip',
        axis: 'downhill',
        radius: 13,
        labelKey: 'tut.s.shape.pin.rollover.label',
        detailKey: 'tut.s.shape.pin.rollover.detail',
        tone: 'risk',
      },
    ],
  },
  {
    id: 'forest',
    badgeKey: 'tut.s.forest.badge',
    titleKey: 'tut.s.forest.title',
    bodyKey: 'tut.s.forest.body',
    state: {
      mapMode: 2,
      scenario: 'storm',
      wind: 'NW',
      layer: 'forest',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'forestSlope',
    camera: { pos: [30, 96, 74], target: [26, 12, -14] },
    spotlights: ['#riskLayers button[data-layer=forest]', '#riskViewNav'],
    secondaryAction: {
      labelKey: 'tut.s.forest.secondaryAction.label',
      run(api) {
        const next = api.getState().view === 0 ? 1 : 0
        api.setState({ view: next })
        return next
          ? tr('tut.s.forest.secondary.feedback.terrain')
          : tr('tut.s.forest.secondary.feedback.risk')
      },
    },
    pins: [
      {
        at: 'forestSlope',
        labelKey: 'tut.s.forest.pin.forestSlope.label',
        detailKey: 'tut.s.forest.pin.forestSlope.detail',
        tone: 'safe',
      },
      {
        at: 'openNeighbour',
        labelKey: 'tut.s.forest.pin.openNeighbour.label',
        detailKey: 'tut.s.forest.pin.openNeighbour.detail',
        tone: 'warn',
      },
      {
        at: 'pisteSlope',
        labelKey: 'tut.s.forest.pin.pisteSlope.label',
        detailKey: 'tut.s.forest.pin.pisteSlope.detail',
        tone: 'safe',
      },
    ],
  },
  {
    id: 'elev',
    badgeKey: 'tut.s.elev.badge',
    titleKey: 'tut.s.elev.title',
    bodyKey: 'tut.s.elev.body',
    state: {
      mapMode: 2,
      scenario: 'storm',
      wind: 'NW',
      layer: 'elev',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'highFlank',
    camera: { pos: [126, 64, -12], target: [10, 20, -64] },
    spotlights: ['#riskLayers button[data-layer=elev]'],
    secondaryAction: {
      labelKey: 'tut.s.elev.secondaryAction.label',
      run(api) {
        const next = api.getState().view === 0 ? 1 : 0
        api.setState({ view: next })
        return next
          ? tr('tut.s.elev.secondary.feedback.terrain')
          : tr('tut.s.elev.secondary.feedback.risk')
      },
    },
    pins: [
      {
        at: 'highFlank',
        labelKey: 'tut.s.elev.pin.highFlank.label',
        detailKey: 'tut.s.elev.pin.highFlank.detail',
        tone: 'risk',
      },
      {
        at: 'runoutBench',
        labelKey: 'tut.s.elev.pin.runoutBench.label',
        detailKey: 'tut.s.elev.pin.runoutBench.detail',
        tone: 'safe',
      },
    ],
  },
  {
    id: 'runout',
    badgeKey: 'tut.s.runout.badge',
    titleKey: 'tut.s.runout.title',
    bodyKey: 'tut.s.runout.body',
    state: {
      mapMode: 2,
      scenario: 'drifted',
      wind: 'NW',
      layer: 'runout',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'runoutBench',
    camera: { pos: [132, 56, 16], target: [56, 6, -64] },
    spotlights: ['#riskLayers button[data-layer=runout]', '#runoutNote'],
    action: {
      labelKey: 'tut.s.runout.action.label',
      run(api) {
        const next = api.getState().layer === 'runout' ? 'combined' : 'runout'
        api.setState({ layer: next })
        return next === 'combined'
          ? tr('tut.s.runout.action.feedback.combined')
          : tr('tut.s.runout.action.feedback.runout')
      },
    },
    pins: [
      {
        at: 'runoutBench',
        labelKey: 'tut.s.runout.pin.runoutBench.label',
        detailKey: 'tut.s.runout.pin.runoutBench.detail',
        tone: 'risk',
      },
      {
        at: 'leeBowl',
        labelKey: 'tut.s.runout.pin.leeBowl.label',
        detailKey: 'tut.s.runout.pin.leeBowl.detail',
        tone: 'warn',
      },
    ],
  },
  {
    id: 'breakdown',
    badgeKey: 'tut.s.breakdown.badge',
    titleKey: 'tut.s.breakdown.title',
    bodyKey: 'tut.s.breakdown.body',
    state: {
      mapMode: 2,
      scenario: 'drifted',
      wind: 'NW',
      layer: 'combined',
      view: 0,
      factors: { ...defaultFactors },
    },
    probe: 'leeBowl',
    camera: { pos: [118, 72, 20], target: [14, 16, -58] },
    spotlights: ['#riskBreakdown'],
    action: {
      labelKey: 'tut.s.breakdown.action.label',
      run(api) {
        const cur = api.getState().factors.wind
        api.setState({ factors: { ...api.getState().factors, wind: !cur } })
        return cur
          ? tr('tut.s.breakdown.action.feedback.off')
          : tr('tut.s.breakdown.action.feedback.on')
      },
    },
    pins: [
      {
        at: 'leeBowl',
        labelKey: 'tut.s.breakdown.pin.leeBowl.label',
        detailKey: 'tut.s.breakdown.pin.leeBowl.detail',
        tone: 'warn',
      },
    ],
  },
]
