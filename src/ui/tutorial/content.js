// @ts-check
// Learning chapter registry, Trigger Lab presets (Ch. 3), Avalanche Types (Ch. 1),
// and re-exports of learning terrain and Chapters 2, 4 & 5 step tables.
import { defaultFactors } from '../../sim/likelihood.js'

export { tutorialSteps } from './diorama-steps.js'
export { ascentSteps, descentSteps } from './skier-steps.js'
export { tutorialTerrain } from './terrain.js'

export const CH_TYPES = 1
export const CH_TERRAIN = 2
export const CH_LAB = 3
export const CH_ASCENT = 4
export const CH_DESCENT = 5

export const tutorialChapters = [
  { id: CH_TYPES, labelKey: 'tut.ch1' },
  { id: CH_TERRAIN, labelKey: 'tut.ch2' },
  { id: CH_LAB, labelKey: 'tut.ch3' },
  { id: CH_ASCENT, labelKey: 'tut.ch4' },
  { id: CH_DESCENT, labelKey: 'tut.ch5' },
]

/**
 * The massif risk state applied by the Chapter 2/4/5 massif steps
 * (tutorial.js) and both setupMassif twins (tutorial-bridge.js) — defined
 * once so the three copies cannot drift. Returns a fresh object per call:
 * the factors record is mutable, so callers must never share one instance.
 */
export function massifRiskState() {
  return {
    mapMode: 2,
    scenario: 'drifted',
    wind: 'NW',
    layer: 'combined',
    view: 0,
    factors: { ...defaultFactors },
  }
}

export const labPresets = {
  leeBowl: { labelKey: 'tut.lab.leeBowl', camera: { pos: [118, 68, 14], target: [34, 14, -64] } },
  runoutBench: {
    labelKey: 'tut.lab.runoutBench',
    camera: { pos: [138, 54, 18], target: [58, 8, -64] },
  },
  forestSlope: {
    labelKey: 'tut.lab.forestSlope',
    camera: { pos: [40, 86, 62], target: [32, 12, -24] },
  },
  rollover: {
    labelKey: 'tut.lab.rollover',
    camera: { pos: [-114, 72, 12], target: [-30, 14, -64] },
  },
}

export function forceLabel(kg) {
  if (kg < 55) return 'force.light'
  if (kg < 115) return 'force.skierPack'
  if (kg < 200) return 'force.hardTurn'
  if (kg < 280) return 'force.heavyJump'
  return 'force.clustered'
}

// Chapter 1: Textbook guide to avalanche types with live 3D demonstrations
// and optional expandable "More details" sections.
export const avalancheTypeSteps = [
  {
    id: 'type_overview',
    badgeKey: 'tut.s.type_overview.badge',
    titleKey: 'tut.s.type_overview.title',
    bodyKey: 'tut.s.type_overview.body',
    facts: [
      ['tut.s.type_overview.facts.0.k', 'tut.s.type_overview.facts.0.v'],
      ['tut.s.type_overview.facts.1.k', 'tut.s.type_overview.facts.1.v'],
      ['tut.s.type_overview.facts.2.k', 'tut.s.type_overview.facts.2.v'],
      ['tut.s.type_overview.facts.3.k', 'tut.s.type_overview.facts.3.v'],
    ],
    details: [
      {
        headingKey: 'tut.s.type_overview.details.0.heading',
        textKey: 'tut.s.type_overview.details.0.text',
      },
      {
        headingKey: 'tut.s.type_overview.details.1.heading',
        textKey: 'tut.s.type_overview.details.1.text',
      },
      {
        headingKey: 'tut.s.type_overview.details.2.heading',
        textKey: 'tut.s.type_overview.details.2.text',
      },
    ],
    demo: { kind: 'wide', degrees: 38, scenario: 'drifted', seed: 41 },
  },
  {
    id: 'type_loose',
    badgeKey: 'tut.s.type_loose.badge',
    titleKey: 'tut.s.type_loose.title',
    bodyKey: 'tut.s.type_loose.body',
    facts: [
      ['tut.s.type_loose.facts.0.k', 'tut.s.type_loose.facts.0.v'],
      ['tut.s.type_loose.facts.1.k', 'tut.s.type_loose.facts.1.v'],
      ['tut.s.type_loose.facts.2.k', 'tut.s.type_loose.facts.2.v'],
      ['tut.s.type_loose.facts.3.k', 'tut.s.type_loose.facts.3.v'],
    ],
    details: [
      {
        headingKey: 'tut.s.type_loose.details.0.heading',
        textKey: 'tut.s.type_loose.details.0.text',
      },
      {
        headingKey: 'tut.s.type_loose.details.1.heading',
        textKey: 'tut.s.type_loose.details.1.text',
      },
      {
        headingKey: 'tut.s.type_loose.details.2.heading',
        textKey: 'tut.s.type_loose.details.2.text',
      },
    ],
    demo: { kind: 'loose', degrees: 42, scenario: 'storm', seed: 63 },
  },
  {
    id: 'type_pocket',
    badgeKey: 'tut.s.type_pocket.badge',
    titleKey: 'tut.s.type_pocket.title',
    bodyKey: 'tut.s.type_pocket.body',
    facts: [
      ['tut.s.type_pocket.facts.0.k', 'tut.s.type_pocket.facts.0.v'],
      ['tut.s.type_pocket.facts.1.k', 'tut.s.type_pocket.facts.1.v'],
      ['tut.s.type_pocket.facts.2.k', 'tut.s.type_pocket.facts.2.v'],
      ['tut.s.type_pocket.facts.3.k', 'tut.s.type_pocket.facts.3.v'],
    ],
    details: [
      {
        headingKey: 'tut.s.type_pocket.details.0.heading',
        textKey: 'tut.s.type_pocket.details.0.text',
      },
      {
        headingKey: 'tut.s.type_pocket.details.1.heading',
        textKey: 'tut.s.type_pocket.details.1.text',
      },
      {
        headingKey: 'tut.s.type_pocket.details.2.heading',
        textKey: 'tut.s.type_pocket.details.2.text',
      },
    ],
    demo: { kind: 'pocket', degrees: 38, scenario: 'drifted', seed: 19 },
  },
  {
    id: 'type_wide',
    badgeKey: 'tut.s.type_wide.badge',
    titleKey: 'tut.s.type_wide.title',
    bodyKey: 'tut.s.type_wide.body',
    facts: [
      ['tut.s.type_wide.facts.0.k', 'tut.s.type_wide.facts.0.v'],
      ['tut.s.type_wide.facts.1.k', 'tut.s.type_wide.facts.1.v'],
      ['tut.s.type_wide.facts.2.k', 'tut.s.type_wide.facts.2.v'],
      ['tut.s.type_wide.facts.3.k', 'tut.s.type_wide.facts.3.v'],
    ],
    details: [
      {
        headingKey: 'tut.s.type_wide.details.0.heading',
        textKey: 'tut.s.type_wide.details.0.text',
      },
      {
        headingKey: 'tut.s.type_wide.details.1.heading',
        textKey: 'tut.s.type_wide.details.1.text',
      },
      {
        headingKey: 'tut.s.type_wide.details.2.heading',
        textKey: 'tut.s.type_wide.details.2.text',
      },
    ],
    demo: { kind: 'wide', degrees: 39, scenario: 'storm', seed: 63 },
  },
  {
    id: 'type_glide',
    badgeKey: 'tut.s.type_glide.badge',
    titleKey: 'tut.s.type_glide.title',
    bodyKey: 'tut.s.type_glide.body',
    facts: [
      ['tut.s.type_glide.facts.0.k', 'tut.s.type_glide.facts.0.v'],
      ['tut.s.type_glide.facts.1.k', 'tut.s.type_glide.facts.1.v'],
      ['tut.s.type_glide.facts.2.k', 'tut.s.type_glide.facts.2.v'],
      ['tut.s.type_glide.facts.3.k', 'tut.s.type_glide.facts.3.v'],
    ],
    details: [
      {
        headingKey: 'tut.s.type_glide.details.0.heading',
        textKey: 'tut.s.type_glide.details.0.text',
      },
      {
        headingKey: 'tut.s.type_glide.details.1.heading',
        textKey: 'tut.s.type_glide.details.1.text',
      },
      {
        headingKey: 'tut.s.type_glide.details.2.heading',
        textKey: 'tut.s.type_glide.details.2.text',
      },
    ],
    demo: { kind: 'glide', degrees: 35, scenario: 'spring', seed: 63 },
  },
]
