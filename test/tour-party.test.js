import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTourParty } from '../src/ui/tour-party.js'

test('tour changes reuse companion rigs and keep restored looks independent of the snapshot', () => {
  const rigs = []
  let renderedLook
  const party = createTourParty({
    scene: { add() {} },
    snow: {
      offset: { x: 0, y: 0 },
      height: () => 10,
      lights: { far: { visible: true, shadow: { camera: { right: 48 } } } },
    },
    stride: {
      setLook(look) {
        renderedLook = look
      },
    },
    companionRig: {
      companion() {
        const rig = {
          root: { position: { set() {} } },
          setLook(look) {
            this.look = look
          },
          setShadow() {},
          update() {},
        }
        rigs.push(rig)
        return rig
      },
    },
  })
  const tour = { ridge: () => 0, slope: () => ({ dx: 0, dz: 0 }) }
  const camera = { position: { x: 0, z: 0 } }
  party.resetParty(tour)
  party.advanceParty(0.1)
  party.drawParty(camera)
  assert.equal(rigs.length, 4)
  assert.ok(rigs.every((rig) => rig.root.visible))
  const player = party.playerLook
  const looks = party.partyLooks
  assert.deepEqual(
    looks,
    rigs.map((rig) => rig.look),
  )

  for (const next of [null, { tutorial: true }]) {
    party.resetParty(next)
    party.drawParty(camera)
    assert.ok(rigs.every((rig) => !rig.root.visible))
    assert.deepEqual(party.partyLooks, [])
  }

  party.resetParty(tour)
  assert.equal(rigs.length, 4)
  party.setPlayerLook(player)
  party.setPartyLooks(looks)
  looks.length = 0
  assert.equal(renderedLook, player)
  assert.equal(party.playerLook, player)
  assert.deepEqual(
    party.partyLooks,
    rigs.map((rig) => rig.look),
  )
})
