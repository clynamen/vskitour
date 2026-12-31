// @ts-check
import { touringParty } from '../sim/navigation.js'
import { partyLooks as dealPartyLooks } from '../sim/outfits.js'

/** @typedef {ReturnType<typeof dealPartyLooks>[number]} Look */
/** @typedef {import('../sim/session.js').TourTerrain} TourTerrain */
/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */
/** @typedef {import('./facade-types.js').StrideFacade} StrideFacade */
/** @typedef {import('./facade-types.js').CompanionRigFacade} CompanionRigFacade */
/** @typedef {import('./facade-types.js').SceneFacade} SceneFacade */
/** @typedef {import('./facade-types.js').CameraFacade} CameraFacade */

/**
 * Companion rigs stay in the scene across tours. Each reset replaces the
 * walkers and uses the tracks of the newly generated world.
 * @param {object} deps
 * @param {SceneFacade} deps.scene
 * @param {SnowFacade} deps.snow
 * @param {StrideFacade} deps.stride
 * @param {CompanionRigFacade} deps.companionRig
 */
export function createTourParty({ scene, snow, stride, companionRig }) {
  /** @type {import('./facade-types.js').CompanionFacade[]} */
  const companions = []
  /** @type {ReturnType<typeof touringParty> | null} */
  let party = null
  /** @type {Look | undefined} */
  let playerLook
  /** @type {Look[]} */
  let partyLooks = []

  /** Keep the multiplayer pose and the visible rig in sync. @param {Look} look */
  function setPlayerLook(look) {
    playerLook = look
    stride.setLook(look)
  }

  /** @param {TourTerrain | null} tour */
  function resetParty(tour) {
    party = tour && !tour.tutorial ? touringParty(tour, Math.random, snow.tracks) : null
    const count = party?.walkers.length ?? 0
    const looks = dealPartyLooks(1 + count)
    setPlayerLook(looks[0])
    for (const npc of companions) npc.root.visible = false
    while (companions.length < count) {
      const npc = companionRig.companion()
      scene.add(npc.root)
      companions.push(npc)
    }
    setPartyLooks(looks.slice(1))
  }

  /** Restore a tour snapshot without dealing fresh outfits. @param {Look[]} looks */
  function setPartyLooks(looks) {
    partyLooks = [...looks]
    looks.forEach((look, i) => companions[i]?.setLook(look))
  }

  /** @param {number} dt */
  function advanceParty(dt) {
    party?.advance(dt)
  }

  /** @param {Pick<CameraFacade, "position">} view */
  function drawParty(view) {
    if (!party) return
    // Use the active shadow camera with a small margin around its footprint.
    const shadowReach =
      (snow.lights.far.visible
        ? snow.lights.far.shadow.camera.right
        : snow.lights.near.shadow.camera.right) + 5
    party.walkers.forEach((walker, i) => {
      const state = party.position(walker)
      const npc = companions[i]
      const x = state.x + snow.offset.x
      const z = state.z + snow.offset.y
      const distance = Math.hypot(view.position.x - x, view.position.z - z)
      npc.root.visible = distance < 260 && walker.rest < 10
      if (!npc.root.visible) return
      const y = snow.height(x, z)
      npc.root.position.set(x, y, z)
      if (walker.moving === false) state.pace = 0
      npc.setShadow(Math.hypot(x, z) < shadowReach)
      npc.update(walker.phase, state, (a, b) => snow.height(x + a, z + b) - y, distance < 35)
    })
  }

  return {
    get playerLook() {
      return playerLook
    },
    // A copy, so a snapshot cannot alias the controller's state.
    get partyLooks() {
      return partyLooks.slice()
    },
    setPlayerLook,
    setPartyLooks,
    resetParty,
    advanceParty,
    drawParty,
  }
}
