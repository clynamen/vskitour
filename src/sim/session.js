// @ts-check
// Centralized skier/run session state and transitions shared across main.js,
// composition/index.js, tutorial/bridge.js, and perf-harness.js.
import { advanceFall as advanceFallState, carry as carryState } from './avalanche-sim.js'
import { advanceImpact as advanceImpactState, descend, newRun, wrapAngle } from './descent.js'
import { advanceJump as advanceJumpState } from './jump.js'
import { motion, select } from './slope.js'
import {
  captureSessionSnapshot,
  cloneSnapshotValue,
  SESSION_SNAPSHOT_FIELDS,
  validateSessionSnapshot,
} from './session-snapshot.js'

export { SESSION_SNAPSHOT_FIELDS, SESSION_SNAPSHOT_VERSION } from './session-snapshot.js'

/** @typedef {import('./kickturn.js').KickTurn} KickTurn */
/** @typedef {import('./jump.js').Jump} Jump */
/** @typedef {ReturnType<typeof import('./buried-search.js').createBuriedSearch>} SearchRound */

/**
 * Local slope gradient sampled on a tour. `pisteYaw` marks a groomed piste
 * bearing; `angle` is the steepness in degrees on tours that grade the surface.
 * @typedef {object} TerrainSlope
 * @property {number} dx height gradient x
 * @property {number} dz height gradient z
 * @property {number} [angle] steepness (degrees)
 * @property {number} [pisteYaw] groomed-piste bearing (radians)
 */

/**
 * Small structural interface shared by real, generated and tutorial tours.
 * Only the members the session and its checked callers read are declared;
 * everything is optional because each tour kind provides a different subset
 * (real tours have no `guide`, generated tours have no `real`/`id`, ...).
 * @typedef {object} TourTerrain
 * @property {boolean} [real] Real Tour map
 * @property {boolean} [tutorial] tutorial diorama terrain
 * @property {string} [id] map id (real tours)
 * @property {number} [seed] generation seed
 * @property {number} [size] square extent (m)
 * @property {number} [ox] map origin x
 * @property {number} [oz] map origin z
 * @property {number} [peak] summit x
 * @property {number} [endZ] summit z
 * @property {number} [summit] summit elevation
 * @property {number} [elevOffset] tutorial elevation offset
 * @property {(x: number, z: number) => number} [sample] surface height
 * @property {(x: number, z: number) => TerrainSlope} [slope] surface gradient
 * @property {(x: number, z: number) => number} [guide] autopilot bearing
 * @property {(x: number, z: number, X: number, Z: number) => {t: number} | null} [hit] swept obstacle query
 * @property {number[][]} [route] GPX route points as [x, z] pairs (real tours)
 * @property {TourResort} [resort] resort infrastructure (real tours that declare it)
 * @property {string} [defaultWind] named default wind (a windDirections key)
 */

/**
 * Resort infrastructure on Real Tour maps (resort.json). Only the members
 * checked callers read are declared; each map provides a different subset.
 * @typedef {object} TourResort
 * @property {{path: number[][], name?: string, width?: number, grade?: string, area?: boolean}[]} [pistes] `grade` is a pisteColors key string (e.g. 'easy'); `area` is a boolean
 * @property {{path: number[][], name?: string}[]} [lakes]
 * @property {number[][]} [buildings] [x, z, w, d] footprints
 * @property {{path: number[][], name?: string, kind?: string, seats?: number}[]} [lifts]
 * @property {object[]} [huts]
 */

/**
 * Camera mode-switch transition owned by the camera rig. Declared
 * structurally so the simulation stays independent of renderer types.
 * @typedef {object} ModeTransition
 * @property {{radius: number, phi: number, theta: number}} from
 * @property {{radius: number, phi: number, theta: number}} to
 * @property {{x: number, y: number, z: number}} target
 * @property {{x: number, y: number, z: number}} fromTarget
 * @property {(u: number) => void} blend stride-pose blend
 * @property {number} elapsed
 * @property {boolean} orbit
 */

/**
 * Step-turn pivot state from `stepTurn` (slope.js): an in-progress replant.
 * @typedef {object} StepPivot
 * @property {number} start bearing when the step began (quarter turns)
 * @property {number} side step direction (-1 | 1)
 * @property {number} time normalized progress [0, 1]
 * @property {number} duration seconds
 * @property {number} [spread]
 * @property {number} [shift]
 * @property {number} [inside]
 * @property {number} [outside]
 */

/**
 * Real Tour autopilot from `autoFollow`; only the command method is read.
 * @typedef {object} Follower
 * @property {(x: number, z: number, face: number, pivot: StepPivot | null, degrees: number, uphill: number, dt: number) => any} command
 */

/**
 * Obstacle-contact motion resolved by `impactMotion` (descent.js) when a fall
 * starts against a rock or tree; the collision controller mutates it on rebound.
 * @typedef {object} ImpactMotion
 * @property {number} x
 * @property {number} z
 * @property {number} kickX
 * @property {number} kickZ
 * @property {number} spin
 * @property {number} launch
 * @property {boolean} crossing
 * @property {number} speed
 * @property {number} rest
 * @property {number} severity
 * @property {number} age
 */

/**
 * The obstacle face a fall rebounds against (rockContact or a tree trunk).
 * @typedef {object} FallWall
 * @property {number} x
 * @property {number} z
 * @property {number} [height]
 * @property {number} [radius]
 * @property {number} [lift]
 * @property {number} [base]
 * @property {boolean} [crossing]
 */

/**
 * Skier caught by an avalanche or an obstacle impact: the `startFall` state
 * (avalanche-sim.js) plus the augmentations the avalanche and collision
 * controllers add. The augmentation fields are optional because `startFall`
 * creates only the base state — catchSkier assigns yaw/pitch/side/distance/
 * impact/body immediately after, and `wall` only for obstacle falls.
 * @typedef {object} Caught
 * @property {number} elapsed
 * @property {number} front
 * @property {number} offset
 * @property {number} strength
 * @property {number} [settled]
 * @property {number} [along]
 * @property {number} [lateral]
 * @property {number} [yaw]
 * @property {number} [pitch]
 * @property {number} [side]
 * @property {number} [distance]
 * @property {ImpactMotion | null} [impact]
 * @property {FallWall | null} [wall]
 * @property {'Rock'|'Tree'} [obstacle]
 * @property {(dt: number, slope: any, recover: number, contact: any, velocity: any) => {x: number, y: number, z: number}} [body] ragdoll pose sampler
 */

/**
 * A recorded fall/landing impact awaiting risk sampling.
 * @typedef {object} ImpactContact
 * @property {number} x
 * @property {number} z
 * @property {number} speed m/s
 * @property {'Fall'|'Landing'} kind
 */

/**
 * Live avalanche report shown in the snow-report panel.
 * @typedef {object} SlideReport
 * @property {{released: number, entrained: number, moving: number, deposited: number}} stats
 * @property {string} name
 * @property {ReturnType<typeof import('./avalanche-sim.js').burial>} [coverage]
 */

/**
 * Snapshot of the last released slide, kept for the Avalanche Inspector.
 * @typedef {object} LastRelease
 * @property {TourTerrain | null} tour
 * @property {number} degrees
 * @property {{x: number, y: number, z: number}} feet
 * @property {{x: number, y: number}} offset
 * @property {number} yaw
 * @property {object} options
 * @property {Map<any, any>} bed
 * @property {{age: number, x: number, z: number}[]} path
 */

/**
 * Ragdoll pose sampler for a slip fall, from the skier rig's `ragdoll`.
 * @typedef {(dt: number, slope: any, recover: number) => {x: number, y: number, z: number}} SlipBody
 */

/**
 * @typedef {object} LocalPose
 * @property {number} x
 * @property {number} z
 * @property {number} h quarter turns for a/k/f, yaw radians for d
 * @property {'a'|'d'|'k'|'f'} m
 * @property {number} p signed ascent pace [-1, 1]; negative steps back
 * @property {number} ph raw accumulated phase; the room wraps it to [0, 2π)
 * @property {number} [look]
 * @property {{h:number, f:number}} [j]
 * @property {{rel:number, gr:number, y:number, el:number}} [kt]
 * @property {number} [sp]
 * @property {number} [an]
 * @property {number} [ed]
 * @property {number} [pu]
 * @property {number} [ps]
 * @property {number} [li]
 * @property {0|1} [tk]
 */

const SESSION_FIELDS = new Set([
  'tour',
  'terrainSlope',
  'degrees',
  'arrived',
  'arrivedTracked',
  'gameOver',
  'search',
  'running',
  'manualView',
  'transition',
  'followYaw',
  't',
  'playback',
  'downhill',
  'manual',
  'turnStyle',
  'run',
  'face',
  'heading',
  'requested',
  'pace',
  'state',
  'stopped',
  'turn',
  'pivot',
  'slip',
  'slipYaw',
  'slipDelay',
  'slipped',
  'slipBody',
  'caught',
  'jump',
  'follower',
  'distance',
  'vertical',
  'stepLength',
  'notice',
  'impactContact',
  'impactTimer',
  'slideReport',
  'reportUntil',
  'slideFocus',
  'lastRelease',
])
const RUN_FIELDS = new Set([
  'phase',
  'speed',
  'lag',
  'angle',
  'edge',
  'stroke',
  'pushSide',
  'push',
  'lift',
  'tuck',
  'yaw',
])
const CAUGHT_FIELDS = new Set([
  'elapsed',
  'front',
  'offset',
  'strength',
  'settled',
  'along',
  'lateral',
  'yaw',
  'pitch',
  'side',
  'distance',
  'impact',
  'wall',
  'obstacle',
  'body',
])
const IMPACT_FIELDS = new Set([
  'x',
  'z',
  'kickX',
  'kickZ',
  'spin',
  'launch',
  'speed',
  'rest',
  'severity',
  'age',
  'crossing',
])
const TURN_FIELDS = new Set([
  'from',
  'relative',
  'yaw',
  'exit',
  'sweep',
  'grade',
  'needsLevel',
  'kind',
  'steps',
  'elapsed',
  'shift',
  'entryPace',
  'viewYaw',
])
const TRANSITION_FIELDS = new Set([
  'from',
  'to',
  'target',
  'fromTarget',
  'blend',
  'elapsed',
  'orbit',
])
const SLIDE_REPORT_FIELDS = new Set(['stats', 'name', 'coverage'])

/**
 * @param {any} target
 * @param {Record<string, any>} patch
 * @param {Set<string>} allowed
 * @param {string} label
 */
function assignKnown(target, patch, allowed, label) {
  for (const key of Object.keys(patch)) {
    if (!allowed.has(key)) throw new Error(`Unknown ${label} field: ${key}`)
    target[key] = patch[key]
  }
}

export function createSkierSession(initialManual = false) {
  const s = {
    // World & surface
    /** @type {TourTerrain | null} */
    tour: null,
    /** @type {TerrainSlope | null} */
    terrainSlope: null,
    degrees: 12,
    arrived: false,
    arrivedTracked: false,
    gameOver: false,
    // Buried Search round state (set by the mode controller while searching):
    // `true` while the scenario sets up, the live round once it runs, null otherwise.
    /** @type {true | SearchRound | null} */
    search: null,

    // Playback & camera state
    running: true,
    manualView: false,
    /** @type {ModeTransition | null} */
    transition: null,
    followYaw: 0,
    t: 0.8,
    playback: 1,

    // Skier mode & kinematics
    downhill: false,
    manual: initialManual,
    turnStyle: 'auto',
    run: newRun(),
    face: 0,
    heading: 0,
    requested: 0,
    pace: initialManual ? 0 : 1,
    state: motion(12, 0),
    stopped: false,

    // Transient maneuvers & fall states
    /** @type {KickTurn | null} */
    turn: null,
    /** @type {StepPivot | null} */
    pivot: null,
    /** @type {number | null} seconds since the slip began; null when grounded */
    slip: null,
    slipYaw: 0,
    slipDelay: 0,
    slipped: false,
    /** @type {SlipBody | null} */
    slipBody: null,
    /** @type {Caught | null} */
    caught: null,
    /** @type {Jump | null} */
    jump: null,
    /** @type {Follower | null} */
    follower: null,

    // Travel & avalanche/impact bookkeeping
    distance: 0,
    vertical: 0,
    stepLength: 0,
    notice: 0,
    /** @type {ImpactContact | null} */
    impactContact: null,
    impactTimer: 0,
    /** @type {SlideReport | null} */
    slideReport: null,
    reportUntil: 0,
    /** @type {{x: number, z: number} | null} */
    slideFocus: null,
    /** @type {LastRelease | null} */
    lastRelease: null,

    get mode() {
      if (s.caught) return 'caught'
      if (s.slip !== null) return 'slip'
      if (s.turn) return 'kickturn'
      if (s.jump) return 'jump'
      if (s.transition) return 'transition'
      return s.downhill ? 'downhill' : 'ascent'
    },

    get sliding() {
      return s.reportUntil === Infinity && !!s.slideReport
    },

    get canInteract() {
      return !s.turn && !s.caught && s.slip === null && !s.transition && !s.gameOver
    },

    get worldTag() {
      if (!s.tour) return 'local_testing'
      return s.tour.real ? `real:${s.tour.id}` : 'tour'
    },

    /** Apply a known top-level field patch. Nested state has dedicated methods. */
    /** @param {Record<string, any>} patch */
    update(patch) {
      assignKnown(s, patch, SESSION_FIELDS, 'session')
    },

    /** @param {Record<string, any>} patch */
    updateRun(patch) {
      assignKnown(s.run, patch, RUN_FIELDS, 'run')
    },

    /** @param {Record<string, any>} patch */
    updateCaught(patch) {
      const caught = s.caught
      if (!caught) throw new Error('Cannot update a missing caught state')
      assignKnown(caught, patch, CAUGHT_FIELDS, 'caught')
    },

    /** @param {Record<string, any>} patch */
    updateImpact(patch) {
      const impact = s.caught?.impact
      if (!impact) throw new Error('Cannot update a missing impact state')
      assignKnown(impact, patch, IMPACT_FIELDS, 'impact')
    },

    /** @param {Record<string, any>} patch */
    updateTurn(patch) {
      const turn = s.turn
      if (!turn) throw new Error('Cannot update a missing kick turn')
      assignKnown(turn, patch, TURN_FIELDS, 'turn')
    },

    /** @param {Record<string, any>} patch */
    updateTransition(patch) {
      const transition = s.transition
      if (!transition) throw new Error('Cannot update a missing camera transition')
      assignKnown(transition, patch, TRANSITION_FIELDS, 'transition')
    },

    /** @param {Record<string, any>} patch */
    updateSlideReport(patch) {
      const report = s.slideReport
      if (!report) throw new Error('Cannot update a missing slide report')
      assignKnown(report, patch, SLIDE_REPORT_FIELDS, 'slide report')
    },

    /** @param {boolean} running */
    setRunning(running) {
      s.running = running
    },

    /** @param {number} playback */
    setPlayback(playback) {
      s.playback = playback
    },

    /** @param {boolean} manual */
    setManual(manual) {
      s.manual = manual
    },

    /** Apply the coupled manual-control fields as one transition. */
    /** @param {boolean} enabled */
    setManualMode(enabled) {
      s.manual = enabled
      s.slipDelay = 0
      if (enabled && !s.downhill) s.pace = 0
      s.stopped = s.downhill && s.run.speed === 0
      s.slipped = false
    },

    /** @param {string} turnStyle */
    setTurnStyle(turnStyle) {
      s.turnStyle = turnStyle
    },

    /** @param {boolean} manualView */
    setManualView(manualView) {
      s.manualView = manualView
    },

    /** @param {number} followYaw */
    setFollowYaw(followYaw) {
      s.followYaw = followYaw
    },

    /** @param {number} pace */
    setPace(pace) {
      s.pace = pace
    },

    /** @param {boolean} stopped */
    setStopped(stopped) {
      s.stopped = stopped
    },

    /** @param {true | SearchRound | null} search */
    setSearch(search) {
      s.search = search
    },

    /** @param {boolean} gameOver */
    setGameOver(gameOver) {
      s.gameOver = gameOver
    },

    /** @param {TourTerrain | null} tour */
    setTour(tour) {
      s.tour = tour
    },

    /**
     * Set a direction using the same manual/automatic selection rule as the
     * skier controller, while keeping the write boundary in the session.
     * @param {number} next
     */
    setDirection(next) {
      s.requested = next
      s.slip = null
      s.heading = s.manual ? next : select(s.degrees, next, s.heading)
      s.face = s.heading
      s.state = motion(s.degrees, s.heading)
    },

    /**
     * @param {{run?: ReturnType<typeof newRun>, stopped?: boolean, turnStyle?: string}} [options]
     */
    configureRun({ run = newRun(), stopped = s.stopped, turnStyle = s.turnStyle } = {}) {
      s.run = run
      s.stopped = stopped
      s.turnStyle = turnStyle
    },

    /**
     * @param {number} metres
     * @param {number} climb
     * @param {boolean} [countStep]
     * @param {boolean} [countDistance]
     */
    addTravel(metres, climb, countStep = true, countDistance = true) {
      if (countStep) s.stepLength += metres
      if (countDistance) {
        s.distance += metres
        s.vertical += climb
      }
    },

    /** @param {number} amount */
    advancePhase(amount) {
      s.t += amount
    },

    /** @param {number} dt */
    advanceSlip(dt) {
      if (s.running && s.slip !== null) s.slip += dt
    },

    /** @param {{age: number, x: number, z: number}} point */
    recordReleasePath(point) {
      s.lastRelease?.path.push(point)
    },

    /**
     * Advance session-owned impact state without exposing a mutable alias to
     * the caller.
     * @param {number} dt
     * @param {TerrainSlope | null} [slope]
     */
    advanceImpact(dt, slope = s.terrainSlope) {
      const caught = s.caught
      if (!caught) throw new Error('Cannot advance a missing caught state')
      return advanceImpactState(caught, slope, dt)
    },

    /** @param {number} dt */
    advanceFall(dt) {
      const caught = s.caught
      if (!caught) throw new Error('Cannot advance a missing caught state')
      return advanceFallState(caught, dt)
    },

    /**
     * @param {any} event
     * @returns {number} distance carried during this step
     */
    carryCaught(event) {
      const caught = s.caught
      if (!caught) return 0
      const distance = carryState(caught, event)
      caught.distance += distance
      return distance
    },

    /**
     * @param {number} dt
     * @param {boolean} held
     * @param {() => {x: number, z: number}} velocity
     * @param {(x: number, z: number) => number} height
     */
    advanceJump(dt, held, velocity, height) {
      const jump = s.jump
      if (!jump) return undefined
      return advanceJumpState(jump, dt, held, velocity, height)
    },

    clearSlip() {
      s.slip = null
      s.slipDelay = 0
      s.slipped = false
      s.slipBody = null
    },

    /** @param {number} [uphill] */
    forceSlip(uphill = 0) {
      s.slip = 0
      s.slipYaw = (-uphill * Math.PI) / 2
      s.slipped = true
      s.clearRunPresentation()
    },

    // Derived downhill presentation fields are outputs of the last descend
    // step; clear them whenever the run stops being stepped (falls, world
    // changes) so a stale stroke never reaches the wire.
    clearRunPresentation() {
      s.run.push = 0
      s.run.lift = 0
      s.run.tuck = false
    },

    /**
     * @param {number} nextHeading quarter turns
     * @param {number} [nextPace] signed ascent pace [-1, 1]; omitted keeps the current pace
     */
    setHeading(nextHeading, nextPace) {
      s.heading = s.face = s.requested = nextHeading
      if (nextPace !== undefined) s.pace = nextPace
      s.state = motion(s.degrees, s.face)
    },

    /** @param {number} deg */
    setPracticeSlope(deg) {
      s.degrees = deg
      s.state = motion(deg, s.face)
    },

    /**
     * Advance the persistent downhill run one step and return the display
     * frame. This is the single production path from run state to the
     * derived presentation fields, shared by the frame simulator and the
     * pose serializer's tests.
     * @param {number} dt
     * @param {{forward?: boolean, steer?: number, brake?: boolean} | null} input
     * @param {{dx: number, dz: number, pisteYaw?: number} | null} slope
     */
    stepDescent(dt, input, slope) {
      return descend(
        s.run,
        s.degrees,
        s.manual ? 'auto' : s.turnStyle,
        dt,
        s.manual ? input : null,
        slope,
      )
    },

    /** @param {boolean} isDownhill */
    resetForModeSwitch(isDownhill) {
      s.downhill = isDownhill
      s.stopped = s.manual
      s.distance = 0
      s.vertical = 0
      s.clearSlip()
      s.run = newRun()
      s.manualView = false
      s.transition = null
    },

    /** @param {TourTerrain | null} nextTour */
    resetForWorld(nextTour) {
      s.transition = null
      s.clearSlip()
      s.arrived = false
      s.arrivedTracked = false
      s.manualView = false
      s.pace = s.manual ? 0 : 1
      s.distance = 0
      s.vertical = 0
      s.tour = nextTour
      s.clearRunPresentation()
    },

    /** @returns {Record<string, any>} a versioned persistent-state snapshot */
    capture() {
      return captureSessionSnapshot(s)
    },

    /**
     * Restore a snapshot produced by capture(). Missing and unknown fields are
     * rejected so a future session field cannot be silently omitted.
     * @param {Record<string, any>} snapshot
     */
    restoreSnapshot(snapshot) {
      validateSessionSnapshot(snapshot)
      for (const field of SESSION_SNAPSHOT_FIELDS) {
        /** @type {any} */
        s[field] = field === 'tour' ? snapshot[field] : cloneSnapshotValue(snapshot[field])
      }
    },

    /**
     * @param {number} offsetX
     * @param {number} offsetZ
     * @returns {LocalPose | null}
     */
    buildLocalPose(offsetX, offsetZ) {
      if (!s.tour || s.tour.tutorial) return null
      const x = -offsetX
      const z = -offsetZ
      if (s.caught || s.slip !== null) return { x, z, h: s.face, m: 'f', p: 0, ph: s.t }
      if (s.turn) {
        return {
          x,
          z,
          h: s.face,
          m: 'k',
          p: 0,
          ph: s.t,
          kt: { rel: s.turn.relative, gr: s.turn.grade, y: s.turn.yaw, el: s.turn.elapsed },
        }
      }
      if (s.downhill) {
        return {
          x,
          z,
          // Before the first stepped descend sets run.yaw, face the way the
          // skier stands: heading h (quarter turns) maps to yaw π − h·π/2.
          h: s.run.yaw ?? wrapAngle(Math.PI - (s.face * Math.PI) / 2),
          m: 'd',
          p: 0,
          ph: s.run.phase,
          sp: s.run.speed,
          an: s.run.angle,
          ed: s.run.edge,
          pu: s.run.push,
          ps: s.run.pushSide,
          li: s.run.lift,
          tk: s.run.tuck ? 1 : 0,
        }
      }
      return { x, z, h: s.face, m: 'a', p: s.pace, ph: s.t }
    },
  }

  return s
}
