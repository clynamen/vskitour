import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group } from 'three'
import worker, {
  TourRoom,
  MAX_ROOM_PLAYERS,
  generateRandomName,
  sanitizeMapKey,
  sanitizePlayerName,
  sanitizePose,
  sanitizeFx,
} from '../worker/index.js'
import {
  createMultiplayer,
  generateRandomName as clientRandomName,
  NAME_ADJECTIVES,
  NAME_NOUNS,
} from '../src/ui/multiplayer.js'
import { looks } from '../src/sim/outfits.js'
import { wrapAngle, wrapPhase, wrapQuarterTurns } from '../src/sim/slope.js'
import { round } from '../src/sim/multiplayer-fx.js'
import { MSG_PING, MSG_PONG } from '../src/sim/protocol.js'
import { createSkierSession } from '../src/sim/session.js'

class MockSocket {
  constructor() {
    this.sent = []
    this.closed = null
    this.attachment = null
    this.accepted = false
  }
  accept() {
    this.accepted = true
  }
  send(msg) {
    this.sent.push(msg)
  }
  close(code = 1000, reason = '') {
    this.closed = { code, reason }
  }
  serializeAttachment(v) {
    this.attachment = structuredClone(v)
  }
  deserializeAttachment() {
    return this.attachment ? structuredClone(this.attachment) : null
  }
}

function createRoomHarness() {
  const sockets = new Set()
  const ctx = {
    acceptWebSocket(ws) {
      ws.accepted = true
      sockets.add(ws)
    },
    getWebSockets() {
      return [...sockets].filter((ws) => !ws.closed)
    },
  }
  const origPair = globalThis.WebSocketPair
  const origResponse = globalThis.Response
  let lastServer = null

  globalThis.WebSocketPair = class {
    constructor() {
      this[0] = new MockSocket()
      this[1] = new MockSocket()
      lastServer = this[1]
    }
  }
  // Node's Response rejects status 101; allow mock upgrade responses in tests.
  globalThis.Response = class extends origResponse {
    constructor(body, init) {
      if (init && init.status === 101) {
        super(null, { status: 200 })
        this._status = 101
        this.webSocket = init.webSocket
      } else {
        super(body, init)
      }
    }
    get status() {
      return this._status ?? super.status
    }
  }

  const room = new TourRoom(ctx, {})
  async function connect(map, name) {
    const url = `https://vskitour.test/api/multiplayer?map=${encodeURIComponent(map)}&name=${encodeURIComponent(name)}`
    const req = new Request(url, { headers: { Upgrade: 'websocket' } })
    const res = await room.fetch(req)
    assert.equal(res.status, 101)
    return lastServer
  }
  function cleanup() {
    globalThis.WebSocketPair = origPair
    globalThis.Response = origResponse
  }
  return { room, connect, cleanup }
}

test('sanitizers validate map keys, names, and ascent/descent/kickturn poses', () => {
  assert.equal(sanitizeMapKey('Real:Sudelfeld'), 'real:sudelfeld')
  assert.equal(sanitizeMapKey('tour:7912'), 'tour:7912')
  assert.equal(sanitizeMapKey('../bad/path'), null)
  assert.equal(sanitizePlayerName('  <b>Marco</b>   Rossi  '), 'bMarco/b Rossi')
  assert.equal(sanitizePlayerName('   ', 'Skier 1'), 'Skier 1')
  assert.equal(sanitizePlayerName('A'.repeat(40)).length, 20)

  const ascent = sanitizePose({ x: 12.345, z: -45.678, h: 0.5, m: 'a', p: 1.5, ph: 3.1415 })
  assert.deepEqual(ascent, { x: 12.35, z: -45.68, h: 0.5, m: 'a', p: 1, ph: 3.14 })
  for (const look of [0, looks.length - 1]) {
    assert.equal(sanitizePose({ ...ascent, look }).look, look)
  }
  for (const look of [-1, 1.5, '1', looks.length]) {
    assert.equal(sanitizePose({ ...ascent, look }).look, undefined)
  }
  for (const m of ['a', 'd']) {
    assert.deepEqual(sanitizePose({ ...ascent, m, j: { h: 0.6217, f: 0.8 } }).j, {
      h: 0.622,
      f: 0.8,
    })
    assert.deepEqual(sanitizePose({ ...ascent, m, j: { h: -2, f: 10 } }).j, { h: 0, f: 1 })
    assert.equal(sanitizePose({ ...ascent, m, j: { h: NaN, f: 0.4 } }).j, undefined)
  }
  assert.equal(sanitizePose({ ...ascent, m: 'f', j: { h: 0.3, f: 0.2 } }).j, undefined)

  const descent = sanitizePose({
    x: 0,
    z: 0,
    h: 0.2,
    m: 'd',
    sp: 14.234,
    an: 0.4567,
    ed: -0.5,
    pu: 0.8,
    ps: -1,
    li: 0.3,
    tk: 1,
  })
  assert.equal(descent.m, 'd')
  assert.equal(descent.sp, 14.23)
  assert.equal(descent.ps, -1)
  assert.equal(descent.tk, 1)

  const kick = sanitizePose({
    x: 1,
    z: 2,
    h: 1,
    m: 'k',
    kt: { rel: 0.8333, gr: 0.72, y: 0.1, el: 1.5 },
  })
  assert.deepEqual(kick.kt, { rel: 0.833, gr: 0.72, y: 0.1, el: 1.5 })
  assert.equal(sanitizePose({ x: NaN, z: 0, h: 0 }), null)

  // Random adjective + noun names stay within 20 chars and match word lists
  for (const adj of NAME_ADJECTIVES) {
    for (const noun of NAME_NOUNS) {
      assert.ok(`${adj} ${noun}`.length <= 20)
    }
  }
  const serverName = generateRandomName(() => 0)
  const clientName = clientRandomName(() => 0)
  assert.equal(serverName, `${NAME_ADJECTIVES[0]} ${NAME_NOUNS[0]}`)
  assert.equal(clientName, serverName)
})

test('sanitizePose canonicalizes heading per mode (mod-period identity)', () => {
  // Ascent/kick/free: quarter turns wrapped into [-2, 2).
  assert.equal(sanitizePose({ x: 0, z: 0, h: 3.9, m: 'a' }).h, -0.1)
  assert.equal(sanitizePose({ x: 0, z: 0, h: 5, m: 'a' }).h, 1)
  assert.equal(sanitizePose({ x: 0, z: 0, h: 2, m: 'k' }).h, -2)
  assert.equal(sanitizePose({ x: 0, z: 0, h: -2, m: 'f' }).h, -2)
  // Unknown modes default to 'a' and wrap as ascent.
  const unknown = sanitizePose({ x: 0, z: 0, h: 3.9, m: 'zzz' })
  assert.equal(unknown.m, 'a')
  assert.equal(unknown.h, -0.1)
  // Downhill: yaw radians wrapped into [-π, π].
  const descent = sanitizePose({ x: 0, z: 0, h: 3.5, m: 'd' })
  assert.equal(descent.h, round(wrapAngle(3.5), 3))
  assert.ok(descent.h >= -Math.PI && descent.h <= Math.PI)
  assert.ok(Math.abs(descent.h - (3.5 - 2 * Math.PI)) < 1e-3)
  // Canonical inputs pass through unchanged.
  assert.equal(sanitizePose({ x: 0, z: 0, h: 0.5, m: 'a' }).h, 0.5)
  assert.equal(sanitizePose({ x: 0, z: 0, h: 0.2, m: 'd' }).h, 0.2)
  assert.equal(sanitizePose({ x: 0, z: 0, h: 1.25, m: 'a' }).h, round(wrapQuarterTurns(1.25), 3))
  // Non-numeric, non-finite or missing h still rejects the whole pose.
  assert.equal(sanitizePose({ x: 0, z: 0, h: NaN, m: 'a' }), null)
  assert.equal(sanitizePose({ x: 0, z: 0, h: '1', m: 'a' }), null)
  assert.equal(sanitizePose({ x: 0, z: 0 }), null)
})

test('TourRoom registers the hibernation auto-response when the runtime supports it', () => {
  const registered = []
  const origPair = globalThis.WebSocketRequestResponsePair
  globalThis.WebSocketRequestResponsePair = class {
    constructor(request, response) {
      this.request = request
      this.response = response
    }
  }
  try {
    const ctx = {
      setWebSocketAutoResponse(pair) {
        registered.push(pair)
      },
      getWebSockets: () => [],
    }
    new TourRoom(ctx, {})
    assert.equal(registered.length, 1)
    assert.equal(registered[0].request, MSG_PING)
    assert.equal(registered[0].response, MSG_PONG)
  } finally {
    if (origPair === undefined) delete globalThis.WebSocketRequestResponsePair
    else globalThis.WebSocketRequestResponsePair = origPair
  }
})

test('webSocketMessage answers ping with pong where no auto-response is registered', async () => {
  // Fallback path for runtimes without setWebSocketAutoResponse (the room
  // harness ctx has none, so the constructor registered nothing).
  const room = new TourRoom({ getWebSockets: () => [] }, {})
  const ws = new MockSocket()
  await room.webSocketMessage(ws, MSG_PING)
  assert.deepEqual(ws.sent, [MSG_PONG])
  // Non-ping malformed frames are still dropped without a reply.
  const other = new MockSocket()
  await room.webSocketMessage(other, 'not json')
  assert.deepEqual(other.sent, [])
})

test('multiplayer syncs appearance changes and jumps even without horizontal movement', () => {
  const socket = new MockSocket()
  socket.readyState = 1
  const { WebSocket, location } = globalThis
  const applied = [],
    frames = []
  const companionRig = {
    companion: () => ({
      root: new Group(),
      setLook: (look) => applied.push(look),
      update: (_, state) => frames.push(state),
    }),
  }
  const client = createMultiplayer({ scene: new Group(), companionRig })
  try {
    globalThis.WebSocket = class {
      constructor() {
        return socket
      }
    }
    globalThis.location = { protocol: 'https:', host: 'localhost' }
    client.join('real:sudelfeld', 'Alice')
    const receive = (msg) => socket.onmessage({ data: JSON.stringify(msg) })
    const pose = { x: 0, z: 0, h: 0, m: 'a', look: 0 }
    receive({ type: 'welcome', id: 'a', players: [{ id: 'b', name: 'Bob', s: pose }] })
    assert.deepEqual(applied, [looks[0]])
    for (const look of [0, 0, 13, 13]) {
      receive({ type: 'state', id: 'b', s: { ...pose, look } })
    }
    assert.deepEqual(applied, [looks[0], looks[13]])
    client.sendPose(pose, 200)
    client.sendPose(pose, 400)
    client.sendPose({ ...pose, look: 13 }, 600)
    assert.deepEqual(
      socket.sent.map((msg) => JSON.parse(msg).s.look),
      [0, 13],
    )
    const air = { ...pose, look: 13, j: { h: 0.7, f: 0.6 } }
    client.sendPose(air, 800)
    client.sendPose({ ...pose, look: 13 }, 1000)
    assert.equal(socket.sent.length, 4)
    const ground = { offset: { x: 0, y: 0 }, height: () => 0 }
    for (const msg of socket.sent.slice(2)) {
      receive({ ...JSON.parse(msg), id: 'b' })
      client.update(1, { slope: () => ({ dx: 0, dz: 0 }) }, ground, { position: { x: 0, z: 0 } })
    }
    assert.ok(frames[0].jump.height > 0.69)
    assert.equal(frames[1].jump, undefined)
  } finally {
    client.dispose()
    if (WebSocket === undefined) delete globalThis.WebSocket
    else globalThis.WebSocket = WebSocket
    if (location === undefined) delete globalThis.location
    else globalThis.location = location
  }
})

test('TourRoom assigns a random adjective + noun name when player leaves name blank', async () => {
  const { connect, cleanup } = createRoomHarness()
  try {
    const ws = await connect('real:sudelfeld', '   ')
    const w = JSON.parse(ws.sent.at(-1))
    assert.equal(w.type, 'welcome')
    const parts = w.name.split(' ')
    assert.equal(parts.length, 2)
    assert.ok(NAME_ADJECTIVES.includes(parts[0]), `unexpected adjective: ${parts[0]}`)
    assert.ok(NAME_NOUNS.includes(parts[1]), `unexpected noun: ${parts[1]}`)
  } finally {
    cleanup()
  }
})

test('TourRoom syncs players, enforces max 10 players, and cleans up on leave', async () => {
  const { room, connect, cleanup } = createRoomHarness()
  try {
    const p1 = await connect('real:sudelfeld', 'Alice')
    const w1 = JSON.parse(p1.sent.at(-1))
    assert.equal(w1.type, 'welcome')
    assert.equal(w1.name, 'Alice')
    assert.equal(w1.color, 0)
    assert.equal(w1.max, MAX_ROOM_PLAYERS)
    assert.deepEqual(w1.players, [])

    const p2 = await connect('real:sudelfeld', 'Bob')
    const w2 = JSON.parse(p2.sent.at(-1))
    assert.equal(w2.type, 'welcome')
    assert.equal(w2.color, 1)
    assert.equal(w2.players.length, 1)
    assert.equal(w2.players[0].name, 'Alice')

    const joinForP1 = JSON.parse(p1.sent.at(-1))
    assert.equal(joinForP1.type, 'join')
    assert.equal(joinForP1.player.name, 'Bob')

    // Pose broadcast goes to peers only and persists in attachment for late joiners
    await room.webSocketMessage(
      p1,
      JSON.stringify({
        type: 'state',
        s: {
          x: 10.5,
          z: -22.25,
          h: 0.75,
          m: 'k',
          look: 13,
          kt: { rel: 0.83, gr: 0.7, y: 0, el: 1.2 },
        },
      }),
    )
    const stateForP2 = JSON.parse(p2.sent.at(-1))
    assert.equal(stateForP2.type, 'state')
    assert.equal(stateForP2.id, w1.id)
    assert.equal(stateForP2.s.m, 'k')
    assert.equal(stateForP2.s.look, 13)
    assert.equal(stateForP2.s.kt.el, 1.2)

    // Fill up to 10 players total
    const extras = [p1, p2]
    for (let i = 3; i <= MAX_ROOM_PLAYERS; i++) {
      const ws = await connect('real:sudelfeld', `Skier ${i}`)
      const w = JSON.parse(ws.sent.at(-1))
      assert.equal(w.type, 'welcome')
      if (i === 3) {
        const alice = w.players.find((p) => p.name === 'Alice')
        assert.equal(alice.s.x, 10.5)
        assert.equal(alice.s.look, 13)
      }
      extras.push(ws)
    }
    assert.equal(extras.length, 10)

    // 11th player is rejected cleanly with full message & code 4000
    const p11 = await connect('real:sudelfeld', 'TooMany')
    const fullMsg = JSON.parse(p11.sent.at(-1))
    assert.equal(fullMsg.type, 'full')
    assert.equal(fullMsg.max, 10)
    assert.equal(p11.closed.code, 4000)

    // Status endpoint reports 10/10
    const statusRes = await room.fetch(
      new Request('https://vskitour.test/api/multiplayer/status?map=real:sudelfeld'),
    )
    const status = await statusRes.json()
    assert.equal(status.count, 10)
    assert.equal(status.max, 10)

    // When Bob leaves, remaining players get leave event and a new player can join reusing color 1
    await room.webSocketClose(p2)
    const leaveForP1 = JSON.parse(p1.sent.at(-1))
    assert.equal(leaveForP1.type, 'leave')
    assert.equal(leaveForP1.id, w2.id)

    const pNew = await connect('real:sudelfeld', 'Clara')
    const wNew = JSON.parse(pNew.sent.at(-1))
    assert.equal(wNew.type, 'welcome')
    assert.equal(wNew.color, 1)
    assert.equal(wNew.players.length, 9)
  } finally {
    cleanup()
  }
})

test('Worker routes /api/multiplayer by map key and validates input', async () => {
  const seen = []
  const env = {
    ROOMS: {
      idFromName(name) {
        seen.push(name)
        return `id:${name}`
      },
      get(id) {
        return {
          async fetch(req) {
            return Response.json({ routedTo: id, url: req.url })
          },
        }
      },
    },
  }
  const bad = await worker.fetch(
    new Request('https://vskitour.test/api/multiplayer?map=bad/map'),
    env,
  )
  assert.equal(bad.status, 400)

  const ok = await worker.fetch(
    new Request('https://vskitour.test/api/multiplayer/status?map=real:sudelfeld'),
    env,
  )
  assert.equal(ok.status, 200)
  const body = await ok.json()
  assert.equal(body.routedTo, 'id:real:sudelfeld')
  assert.deepEqual(seen, ['real:sudelfeld'])
})

test('sanitizeFx validates avalanche effect events', () => {
  const fx = sanitizeFx({
    k: 'slide',
    deg: 35.56,
    x: 12.345,
    z: -45.678,
    yaw: 1.23456,
    kind: 'wide',
    scenario: 'drifted',
    seed: 123.9,
    wind: [0.8, 0.6],
  })
  assert.deepEqual(fx, {
    k: 'slide',
    deg: 35.6,
    x: 12.35,
    z: -45.68,
    yaw: 1.235,
    kind: 'wide',
    scenario: 'drifted',
    seed: 123,
    wind: [0.8, 0.6],
  })
  assert.equal(sanitizeFx({ k: 'trail' }), null)
  assert.equal(sanitizeFx({ k: 'slide', deg: 35, z: 0, yaw: 0 }), null)
  assert.equal(sanitizeFx({ k: 'slide', deg: 35, x: NaN, z: 0, yaw: 0 }), null)
  assert.equal(sanitizeFx(null), null)
  const clamped = sanitizeFx({
    k: 'slide',
    deg: 35,
    x: 0,
    z: 0,
    yaw: 0,
    kind: 'meteor',
    scenario: 42,
    seed: 'x',
    wind: ['a', 2],
  })
  assert.equal(clamped.kind, 'auto')
  assert.equal(clamped.scenario, 'drifted')
  assert.equal(clamped.seed, undefined)
  assert.equal(clamped.wind, undefined)
})

test('TourRoom relays avalanche fx to peers only and drops invalid ones', async () => {
  const { room, connect, cleanup } = createRoomHarness()
  try {
    const p1 = await connect('real:sudelfeld', 'Alice')
    const p2 = await connect('real:sudelfeld', 'Bob')
    const w1 = JSON.parse(p1.sent[0])
    const before1 = p1.sent.length,
      before2 = p2.sent.length
    await room.webSocketMessage(
      p1,
      JSON.stringify({
        type: 'fx',
        fx: {
          k: 'slide',
          deg: 35,
          x: 10,
          z: -20,
          yaw: 0.5,
          kind: 'wide',
          scenario: 'drifted',
          seed: 42,
          wind: [0.8, 0.6],
        },
      }),
    )
    assert.equal(p1.sent.length, before1)
    assert.equal(p2.sent.length, before2 + 1)
    const msg = JSON.parse(p2.sent.at(-1))
    assert.equal(msg.type, 'fx')
    assert.equal(msg.id, w1.id)
    assert.equal(msg.fx.deg, 35)
    assert.equal(msg.fx.seed, 42)
    assert.deepEqual(msg.fx.wind, [0.8, 0.6])
    await room.webSocketMessage(
      p1,
      JSON.stringify({ type: 'fx', fx: { k: 'slide', deg: 35, z: 0, yaw: 0 } }),
    )
    assert.equal(p2.sent.length, before2 + 1)
  } finally {
    cleanup()
  }
})

test('multiplayer renders remote falls, trails, and avalanche fx', () => {
  const socket = new MockSocket()
  socket.readyState = 1
  const { WebSocket, location } = globalThis
  const imprints = [],
    interrupts = [],
    fxReceived = []
  const companionRig = {
    companion: () => ({ root: new Group(), setLook: () => {}, update: () => {} }),
  }
  const tracks = {
    pair: (id) => ({
      imprint: (...a) => imprints.push([id, ...a]),
      interrupt: () => interrupts.push(id),
    }),
  }
  const snow = { offset: { x: 0, y: 0 }, height: () => 0, tracks }
  const tour = { slope: () => ({ dx: 0, dz: 0 }) }
  const view = { position: { x: 0, z: 0 } }
  const scene = new Group()
  const client = createMultiplayer({
    scene,
    companionRig,
    onFx: (fx, r) => fxReceived.push([fx, r?.name]),
  })
  try {
    globalThis.WebSocket = class {
      constructor() {
        return socket
      }
    }
    globalThis.location = { protocol: 'https:', host: 'localhost' }
    client.join('real:sudelfeld', 'Alice')
    const receive = (msg) => socket.onmessage({ data: JSON.stringify(msg) })
    // sendFx is gated until connected
    client.sendFx({ k: 'slide', deg: 30, x: 0, z: 0, yaw: 0 })
    assert.equal(socket.sent.length, 0)
    receive({
      type: 'welcome',
      id: 'a',
      players: [{ id: 'b', name: 'Bob', s: { x: 0, z: 0, h: 0, m: 'a' } }],
    })
    // trails: two ski imprints on the remote's own track pair (id 16)
    client.update(0.1, tour, snow, view)
    assert.equal(imprints.length, 2)
    assert.equal(imprints[0][0], 16)
    assert.deepEqual(imprints[0].slice(1), [0, -0.122, 0, 0, -1, 0.05])
    assert.deepEqual(imprints[1].slice(1), [1, 0.122, 0, 0, -1, 0.05])
    // standing still leaves no new grooves
    client.update(0.1, tour, snow, view)
    assert.equal(imprints.length, 2)
    // moving imprints again
    receive({ type: 'state', id: 'b', s: { x: 1, z: 0, h: 0, m: 'a' } })
    client.update(0.1, tour, snow, view)
    assert.ok(imprints.length > 2)
    // fall: mode 'f' tips the rig over; the pose stream transports the
    // fallen player (the owner's world scrolls with the avalanche)
    const root = scene.children[0].children[0]
    receive({ type: 'state', id: 'b', s: { x: 1, z: 0, h: 0, m: 'f' } })
    for (let i = 0; i < 8; i++) client.update(0.1, tour, snow, view)
    assert.ok(Math.abs(root.quaternion.x) > 0.1)
    assert.ok(interrupts.includes(16))
    const fallenImprints = imprints.length
    client.update(0.1, tour, snow, view)
    assert.equal(imprints.length, fallenImprints)
    // transported down the slide by the pose stream while fallen
    receive({ type: 'state', id: 'b', s: { x: 1, z: 6, h: 0, m: 'f' } })
    for (let i = 0; i < 6; i++) client.update(0.1, tour, snow, view)
    assert.ok(root.position.z > 3)
    assert.ok(Math.abs(root.quaternion.x) > 0.1)
    // recovery: back to 'a' stands the rig up
    receive({ type: 'state', id: 'b', s: { x: 1, z: 0, h: 0, m: 'a' } })
    for (let i = 0; i < 6; i++) client.update(0.1, tour, snow, view)
    assert.ok(Math.abs(root.quaternion.x) < 1e-6 && Math.abs(root.quaternion.z) < 1e-6)
    // fx: sendFx goes out once connected; onFx fires for peers only
    client.sendFx({ k: 'slide', deg: 30, x: 0, z: 0, yaw: 0 })
    assert.ok(socket.sent.map((m) => JSON.parse(m)).some((m) => m.type === 'fx' && m.fx.deg === 30))
    receive({
      type: 'fx',
      id: 'b',
      fx: {
        k: 'slide',
        deg: 33,
        x: 5,
        z: -6,
        yaw: 0.2,
        kind: 'wide',
        scenario: 'drifted',
        seed: 7,
      },
    })
    assert.equal(fxReceived.length, 1)
    assert.equal(fxReceived[0][0].deg, 33)
    assert.equal(fxReceived[0][1], 'Bob')
    receive({ type: 'fx', id: 'a', fx: { k: 'slide', deg: 33, x: 5, z: -6, yaw: 0.2 } })
    assert.equal(fxReceived.length, 1)
  } finally {
    client.dispose()
    if (WebSocket === undefined) delete globalThis.WebSocket
    else globalThis.WebSocket = WebSocket
    if (location === undefined) delete globalThis.location
    else globalThis.location = location
  }
})

test('avalanche fx flows end-to-end between two real clients through the room', async () => {
  const { room, connect, cleanup } = createRoomHarness()
  const { WebSocket, location } = globalThis
  const companionRig = { companion: () => ({ root: new Group(), setLook() {}, update() {} }) }
  try {
    const p1 = await connect('real:sudelfeld', 'Alice')
    const p2 = await connect('real:sudelfeld', 'Bob')
    // Client-side socket ends wired to the room's server-side sockets
    const mkClientSock = (serverSock) => ({
      readyState: 1,
      send(raw) {
        return room.webSocketMessage(serverSock, raw)
      },
      close() {},
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
    })
    const sockA = mkClientSock(p1),
      sockB = mkClientSock(p2)
    const pump = (serverSock, clientSock, from) => {
      for (const raw of serverSock.sent.slice(from)) clientSock.onmessage?.({ data: raw })
      return serverSock.sent.length
    }
    let markA = 0,
      markB = 0 // pump everything, including the welcomes
    const receivedB = []
    globalThis.WebSocket = class {
      constructor() {
        return sockA
      }
    }
    globalThis.location = { protocol: 'https:', host: 'localhost' }
    const clientA = createMultiplayer({ scene: new Group(), companionRig })
    clientA.join('real:sudelfeld', 'Alice')
    globalThis.WebSocket = class {
      constructor() {
        return sockB
      }
    }
    const clientB = createMultiplayer({
      scene: new Group(),
      companionRig,
      onFx: (fx, r) => receivedB.push([fx, r?.name]),
    })
    clientB.join('real:sudelfeld', 'Bob')
    markA = pump(p1, sockA, markA)
    markB = pump(p2, sockB, markB)
    // Both clients connected; A releases an avalanche (automatic or manual)
    const sentBefore = p1.sent.length
    clientA.sendFx({
      k: 'slide',
      deg: 35,
      x: 10,
      z: -20,
      yaw: 0.5,
      kind: 'slab',
      scenario: 'drifted',
      seed: 42,
      wind: [0.8, 0.6],
    })
    assert.equal(p1.sent.length, sentBefore) // no echo back to the sender
    markB = pump(p2, sockB, markB)
    assert.equal(receivedB.length, 1)
    assert.equal(receivedB[0][0].deg, 35)
    assert.equal(receivedB[0][0].kind, 'slab')
    assert.equal(receivedB[0][0].seed, 42)
    assert.equal(receivedB[0][1], 'Alice') // sender identified by name
    // Invalid fx never reaches the peer
    clientA.sendFx({ k: 'slide', deg: 35, z: 0, yaw: 0 })
    markB = pump(p2, sockB, markB)
    assert.equal(receivedB.length, 1)
    clientA.dispose()
    clientB.dispose()
  } finally {
    cleanup()
    if (WebSocket === undefined) delete globalThis.WebSocket
    else globalThis.WebSocket = WebSocket
    if (location === undefined) delete globalThis.location
    else globalThis.location = location
  }
})

function socketFixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const sockets = []
  const rosters = []
  const effects = []
  const scene = new Group()
  const client = createMultiplayer({
    scene,
    companionRig: { companion: () => ({ root: new Group() }) },
    onRoster: (roster) => rosters.push(roster),
    onFx: (fx) => effects.push(fx),
  })
  const { WebSocket, location } = globalThis
  t.after(() => {
    client.dispose()
    if (WebSocket === undefined) delete globalThis.WebSocket
    else globalThis.WebSocket = WebSocket
    if (location === undefined) delete globalThis.location
    else globalThis.location = location
  })
  globalThis.location = { protocol: 'https:', host: 'localhost' }
  globalThis.WebSocket = class extends MockSocket {
    constructor(url) {
      super()
      this.url = url
      this.readyState = 0
      sockets.push(this)
    }
    welcome(id) {
      this.readyState = 1
      this.onopen()
      this.onmessage({ data: JSON.stringify({ type: 'welcome', id, players: [] }) })
    }
  }
  return { client, sockets, rosters, effects, scene }
}

test('changing rooms ignores late socket callbacks and stops the previous keepalive', (t) => {
  const { client, sockets, rosters, effects, scene } = socketFixture(t)
  client.join('tour:1', 'Alice')
  client.join('tour:1', 'Alice')
  assert.equal(sockets.length, 1)
  const [old] = sockets
  old.welcome('first')
  const { onmessage, onclose } = old
  client.join('real:vincent', 'Alice')
  assert.ok(old.closed)
  const current = sockets[1]
  assert.equal(current.url, 'wss://localhost/api/multiplayer?map=real%3Avincent')
  current.welcome('second')
  const count = rosters.length
  onmessage({ data: JSON.stringify({ type: 'welcome', id: 'old', players: [] }) })
  onmessage({ data: JSON.stringify({ type: 'fx', id: 'old', fx: {} }) })
  onclose({ code: 1006 })
  t.mock.timers.tick(15000)
  assert.equal(rosters.length, count)
  assert.equal(rosters.at(-1).selfId, 'second')
  assert.deepEqual(effects, [])
  assert.equal(sockets.length, 2)
  assert.equal(old.sent.includes('ping'), false)
  assert.equal(current.sent.at(-1), 'ping')
  client.dispose()
  assert.equal(scene.children.length, 0)
  const sent = current.sent.length
  t.mock.timers.tick(30000)
  assert.equal(current.sent.length, sent)
})

test('reconnect backs off after a welcome, stops for full rooms and cancels on leave', (t) => {
  const { client, sockets, rosters } = socketFixture(t)
  client.join('tour:1')
  sockets[0].onclose({ code: 1006 })
  t.mock.timers.tick(30000)
  assert.equal(sockets.length, 1, 'a static server should not trigger retries')
  client.join('tour:1')
  sockets[1].welcome('first')
  sockets[1].onclose({ code: 1006 })
  assert.equal(rosters.at(-1).connected, false)
  t.mock.timers.tick(1999)
  assert.equal(sockets.length, 2)
  t.mock.timers.tick(1)
  sockets[2].onclose({ code: 1006 })
  t.mock.timers.tick(3399)
  assert.equal(sockets.length, 3)
  t.mock.timers.tick(1)
  sockets[3].onclose({ code: 4000 })
  assert.equal(rosters.at(-1).full, true)
  t.mock.timers.tick(30000)
  assert.equal(sockets.length, 4)
  client.join('tour:2')
  sockets[4].welcome('second')
  sockets[4].onclose({ code: 1006 })
  client.join(null)
  t.mock.timers.tick(30000)
  assert.equal(sockets.length, 5)
  assert.equal(rosters.at(-1).map, null)
})

// Two real clients bridged through a real TourRoom, with a rig spy capturing
// the arguments delivered to the receiving companion rig. Poses always come
// from a real session's buildLocalPose; nothing is seeded into the packet.
async function createPoseRoundTrip() {
  const { room, connect, cleanup } = createRoomHarness()
  const { WebSocket, location } = globalThis
  const p1 = await connect('real:sudelfeld', 'Alice')
  const p2 = await connect('real:sudelfeld', 'Bob')
  const mkClientSock = (serverSock) => ({
    readyState: 1,
    send(raw) {
      return room.webSocketMessage(serverSock, raw)
    },
    close() {},
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  })
  const sockA = mkClientSock(p1)
  const sockB = mkClientSock(p2)
  const rigUpdates = []
  const companionRig = {
    companion: () => ({
      root: new Group(),
      setLook() {},
      update: (phase, state) => rigUpdates.push({ phase, state }),
    }),
  }
  globalThis.location = { protocol: 'https:', host: 'localhost' }
  globalThis.WebSocket = class {
    constructor() {
      return sockA
    }
  }
  const clientA = createMultiplayer({ scene: new Group(), companionRig })
  clientA.join('real:sudelfeld', 'Alice')
  globalThis.WebSocket = class {
    constructor() {
      return sockB
    }
  }
  const clientB = createMultiplayer({ scene: new Group(), companionRig })
  clientB.join('real:sudelfeld', 'Bob')
  let markA = 0
  let markB = 0
  const pump = () => {
    for (const raw of p1.sent.slice(markA)) sockA.onmessage?.({ data: raw })
    markA = p1.sent.length
    for (const raw of p2.sent.slice(markB)) sockB.onmessage?.({ data: raw })
    markB = p2.sent.length
  }
  pump() // welcomes and joins
  const ground = { offset: { x: 0, y: 0 }, height: () => 0 }
  const view = { position: { x: 0, z: 0 } }
  return {
    p1,
    p2,
    clientA,
    clientB,
    rigUpdates,
    pump,
    ground,
    view,
    tour: (deg) => ({
      slope: () => ({ dx: 0, dz: -Math.tan((deg * Math.PI) / 180), angle: deg }),
    }),
    // The most recent sanitized pose the room broadcast to Bob.
    wire: () => {
      const msg = JSON.parse(p2.sent.at(-1))
      return msg.type === 'state' ? msg.s : null
    },
    dispose() {
      clientA.dispose()
      clientB.dispose()
      cleanup()
      if (WebSocket === undefined) delete globalThis.WebSocket
      else globalThis.WebSocket = WebSocket
      if (location === undefined) delete globalThis.location
      else globalThis.location = location
    },
  }
}

const round2 = (n) => Math.round(n * 100) / 100

test('sanitizePose wraps the stride phase into one gait cycle and keeps pace signed', () => {
  const pose = (extra) => sanitizePose({ x: 0, z: 0, h: 0, m: 'a', p: 1, ph: 0, ...extra })
  // Phases either side of the old ±1000 clamp now stay distinct.
  assert.equal(pose({ ph: 1001.25 }).ph, round2(wrapPhase(1001.25)))
  assert.equal(pose({ ph: 1005.25 }).ph, round2(wrapPhase(1005.25)))
  assert.notEqual(pose({ ph: 1001 }).ph, pose({ ph: 1005 }).ph)
  // Negative and wrapped phases land inside one gait cycle.
  assert.equal(pose({ ph: -0.5 }).ph, round2(wrapPhase(-0.5)))
  assert.equal(pose({ ph: 6.5 }).ph, round2(wrapPhase(6.5)))
  assert.equal(pose({ ph: Number.NaN }).ph, 0)
  // Pace is signed: reverse travel survives, out-of-range values clamp.
  assert.equal(pose({ p: -0.6 }).p, -0.6)
  assert.equal(pose({ p: -1.7 }).p, -1)
  assert.equal(pose({ p: 1.7 }).p, 1)
})

test('pose contract: skating push, lift and tuck reach the peer rig through the room', async () => {
  const h = await createPoseRoundTrip()
  try {
    // A real manual session skates on a 5° slope with forward held.
    const skate = createSkierSession(true)
    skate.resetForWorld({ id: 'sudelfeld', real: true })
    skate.resetForModeSwitch(true)
    skate.setPracticeSlope(5)
    const flat = { dx: 0, dz: -Math.tan((5 * Math.PI) / 180) }
    const forward = { forward: true, steer: 0, brake: false }
    let frame = null
    for (let i = 0; i < 30; i++) frame = skate.stepDescent(1 / 60, forward, flat)
    assert.ok(frame.push > 0.5, `expected a pushing stroke, got push=${frame.push}`)
    assert.ok(frame.lift > 0.5, `expected a lifted ski, got lift=${frame.lift}`)
    assert.equal(frame.tuck, false)

    h.clientA.sendPose(skate.buildLocalPose(-10, 25), 1000)
    const echoed = h.p1.sent.length
    h.pump()
    assert.equal(h.p1.sent.length, echoed, 'no echo back to the sender')
    const wire = h.wire()
    assert.ok(wire, 'broadcast reached the peer')
    // Wire values match the actual display frame with wire rounding.
    assert.equal(wire.x, 10)
    assert.equal(wire.z, -25)
    assert.equal(wire.pu, round2(frame.push))
    assert.equal(wire.li, round2(frame.lift))
    assert.equal(wire.ps, frame.pushSide)
    assert.equal(wire.tk, 0)

    // The receiving rig gets the same values on the first (snapping) update.
    h.clientB.update(0.05, h.tour(5), h.ground, h.view)
    const first = h.rigUpdates.at(-1).state.run
    assert.equal(first.push, wire.pu)
    assert.equal(first.lift, wire.li)
    assert.equal(first.pushSide, wire.ps)
    assert.equal(first.tuck, false)

    // Release the stroke: push and lift clear on the wire and the rig settles.
    let coast = null
    for (let i = 0; i < 60; i++) {
      coast = skate.stepDescent(1 / 60, { forward: false, steer: 0, brake: false }, flat)
    }
    assert.equal(coast.push, 0)
    assert.equal(coast.lift, 0)
    h.clientA.sendPose(skate.buildLocalPose(-10, 25), 2000)
    h.pump()
    const cleared = h.wire()
    assert.equal(cleared.pu, 0)
    assert.equal(cleared.li, 0)
    for (let i = 0; i < 40; i++) h.clientB.update(0.05, h.tour(5), h.ground, h.view)
    const settled = h.rigUpdates.at(-1).state.run
    assert.ok(settled.push < 0.01, `push should decay, got ${settled.push}`)
    assert.ok(settled.lift < 0.01, `lift should decay, got ${settled.lift}`)

    // Tuck at 30° with forward held, then release.
    const steep = createSkierSession(true)
    steep.resetForWorld({ id: 'sudelfeld', real: true })
    steep.resetForModeSwitch(true)
    steep.setPracticeSlope(30)
    const steepSlope = { dx: 0, dz: -Math.tan((30 * Math.PI) / 180) }
    let tucked = null
    for (let i = 0; i < 10; i++) tucked = steep.stepDescent(1 / 60, forward, steepSlope)
    assert.equal(tucked.tuck, true)
    h.clientA.sendPose(steep.buildLocalPose(-10, 25), 3000)
    h.pump()
    assert.equal(h.wire().tk, 1)
    h.clientB.update(0.05, h.tour(30), h.ground, h.view)
    assert.equal(h.rigUpdates.at(-1).state.run.tuck, true)

    let released = null
    for (let i = 0; i < 10; i++) {
      released = steep.stepDescent(1 / 60, { forward: false, steer: 0, brake: false }, steepSlope)
    }
    assert.equal(released.tuck, false)
    h.clientA.sendPose(steep.buildLocalPose(-10, 25), 4000)
    h.pump()
    assert.equal(h.wire().tk, 0)
    for (let i = 0; i < 40; i++) h.clientB.update(0.05, h.tour(30), h.ground, h.view)
    assert.equal(h.rigUpdates.at(-1).state.run.tuck, false)
  } finally {
    h.dispose()
  }
})

test('pose contract: long ascents wrap the phase and large advances keep direction', async () => {
  const h = await createPoseRoundTrip()
  try {
    const s = createSkierSession(false)
    s.resetForWorld({ id: 'sudelfeld', real: true })
    s.setHeading(0.5, 1)
    const tour = h.tour(12)
    const step = (t, now) => {
      s.t = t
      h.clientA.sendPose(s.buildLocalPose(-10, 25), now)
      h.pump()
      return h.wire()
    }
    // A long ascent: the accumulated phase passes the old ±1000 clamp.
    const w1 = step(1001.25, 1000)
    assert.equal(w1.ph, round2(wrapPhase(1001.25)))
    h.clientB.update(0.05, tour, h.ground, h.view)
    assert.ok(Math.abs(h.rigUpdates.at(-1).phase - w1.ph) < 1e-9, 'first pose snaps the phase')

    // A large advance (high playback) crosses more than π between packets.
    const w2 = step(1005.25, 2000)
    assert.equal(w2.ph, round2(wrapPhase(1005.25)))
    assert.notEqual(w1.ph, w2.ph, 'the gait must not freeze at a clamp')
    const phases = []
    for (let i = 0; i < 30; i++) {
      h.clientB.update(0.05, tour, h.ground, h.view)
      phases.push(h.rigUpdates.at(-1).phase)
    }
    // Forward travel: the phase advances ~4 rad through the wrap, never back.
    for (let i = 1; i < phases.length; i++) {
      assert.ok(phases[i] >= phases[i - 1] - 1e-9, 'phase ran backward')
    }
    assert.ok(
      phases.at(-1) > w1.ph + 3,
      `phase should advance ~4 rad, got ${phases.at(-1) - w1.ph}`,
    )
  } finally {
    h.dispose()
  }
})

test('pose contract: crossing the 2π wrap interpolates forward through the boundary', async () => {
  const h = await createPoseRoundTrip()
  try {
    const s = createSkierSession(false)
    s.resetForWorld({ id: 'sudelfeld', real: true })
    s.setHeading(0.5, 1)
    const tour = h.tour(12)
    const step = (t, now) => {
      s.t = t
      h.clientA.sendPose(s.buildLocalPose(-10, 25), now)
      h.pump()
      return h.wire()
    }
    const w1 = step(6.0, 1000)
    assert.equal(w1.ph, 6)
    h.clientB.update(0.05, tour, h.ground, h.view)
    assert.ok(Math.abs(h.rigUpdates.at(-1).phase - 6) < 1e-9)
    // 6.5 rad wraps the wire value to ~0.22; the rig must continue forward.
    const w2 = step(6.5, 2000)
    assert.equal(w2.ph, round2(wrapPhase(6.5)))
    const phases = []
    for (let i = 0; i < 30; i++) {
      h.clientB.update(0.05, tour, h.ground, h.view)
      phases.push(h.rigUpdates.at(-1).phase)
    }
    for (let i = 1; i < phases.length; i++) {
      assert.ok(phases[i] >= phases[i - 1] - 1e-9, 'phase ran backward across the wrap')
    }
    assert.ok(phases.at(-1) > 6.4, `phase should pass 6.5, got ${phases.at(-1)}`)
    assert.ok(phases.at(-1) < 6.6, `phase overshot the target: ${phases.at(-1)}`)
  } finally {
    h.dispose()
  }
})

test('pose contract: reverse travel keeps signed pace and a decreasing phase', async () => {
  const h = await createPoseRoundTrip()
  try {
    const s = createSkierSession(false)
    s.resetForWorld({ id: 'sudelfeld', real: true })
    s.setHeading(0.5, -0.6)
    const tour = h.tour(12)
    const step = (t, now) => {
      s.t = t
      h.clientA.sendPose(s.buildLocalPose(-10, 25), now)
      h.pump()
      return h.wire()
    }
    const w1 = step(5.0, 1000)
    assert.equal(w1.p, -0.6, 'signed pace survives the room')
    assert.equal(w1.x, 10)
    assert.equal(w1.z, -25)
    h.clientB.update(0.05, tour, h.ground, h.view)
    // The rig takes the magnitude, like the local skier.
    assert.equal(h.rigUpdates.at(-1).state.pace, 0.6)

    // Backward steps decrease the phase; only ph changes between the poses.
    const w2 = step(4.7, 2000)
    assert.equal(w2.p, -0.6)
    assert.equal(w2.ph, round2(wrapPhase(4.7)))
    const phases = []
    for (let i = 0; i < 30; i++) {
      h.clientB.update(0.05, tour, h.ground, h.view)
      phases.push(h.rigUpdates.at(-1).phase)
    }
    for (let i = 1; i < phases.length; i++) {
      assert.ok(phases[i] <= phases[i - 1] + 1e-9, 'reverse phase ran forward')
    }
    assert.ok(phases.at(-1) < 4.9, `reverse phase should decrease, got ${phases.at(-1)}`)
    assert.equal(h.rigUpdates.at(-1).state.pace, 0.6)

    // An identical stationary pose stays suppressed (idle packets).
    const sent = h.p2.sent.length
    step(4.7, 3000)
    assert.equal(h.p2.sent.length, sent, 'idle pose must not be broadcast')
  } finally {
    h.dispose()
  }
})

test('poseChanged detects stationary field changes and wraps headings per mode', () => {
  const socket = new MockSocket()
  socket.readyState = 1
  const { WebSocket, location } = globalThis
  const client = createMultiplayer({
    scene: new Group(),
    companionRig: { companion: () => ({ root: new Group() }) },
  })
  try {
    globalThis.WebSocket = class {
      constructor() {
        return socket
      }
    }
    globalThis.location = { protocol: 'https:', host: 'localhost' }
    client.join('real:sudelfeld', 'Alice')
    socket.onmessage({ data: JSON.stringify({ type: 'welcome', id: 'a', players: [] }) })
    let now = 1000
    const send = (pose) => {
      now += 1000
      const before = socket.sent.length
      client.sendPose(pose, now)
      return socket.sent.length - before
    }
    const down = {
      x: 0,
      z: 0,
      h: 0,
      m: 'd',
      p: 0,
      ph: 0,
      sp: 0,
      an: 0,
      ed: 0,
      pu: 0,
      ps: -1,
      li: 0,
      tk: 0,
    }
    assert.equal(send(down), 1, 'first pose sends')
    assert.equal(send({ ...down }), 0, 'identical stationary pose is suppressed')
    assert.equal(send({ ...down, tk: 1 }), 1, 'tuck toggle sends')
    assert.equal(send({ ...down, tk: 1, li: 0.5 }), 1, 'ski lift sends')
    assert.equal(send({ ...down, tk: 1, li: 0.5, pu: 0.4 }), 1, 'skate push sends')
    assert.equal(send({ ...down, tk: 1, li: 0.5, pu: 0.4, ps: 1 }), 1, 'push side sends')
    assert.equal(send({ ...down, tk: 1, li: 0.5, pu: 0.4, ps: 1, sp: 3 }), 1, 'speed sends')
    assert.equal(
      send({ ...down, tk: 1, li: 0.5, pu: 0.4, ps: 1, sp: 3, an: 0.5 }),
      1,
      'steering sends',
    )
    assert.equal(
      send({ ...down, tk: 1, li: 0.5, pu: 0.4, ps: 1, sp: 3, an: 0.5, ed: 0.3 }),
      1,
      'edge sends',
    )
    assert.equal(
      send({ ...down, tk: 1, li: 0.5, pu: 0.4, ps: 1, sp: 3, an: 0.5, ed: 0.3, ph: 0.5 }),
      1,
      'downhill phase sends',
    )
    // Downhill yaw is radians: a 4 rad step must not wrap to "no change".
    const yawBase = { ...down, h: -3 }
    assert.equal(send(yawBase), 1)
    assert.equal(send({ ...yawBase, h: 1 }), 1, 'radian heading wrap sends')
    // Ascent heading is quarter turns: the wrap period is 4, not 2π.
    const up = { x: 0, z: 0, h: 1.99, m: 'a', p: 0, ph: 0 }
    assert.equal(send(up), 1)
    assert.equal(send({ ...up, h: 1.995 }), 0, 'tiny heading change is suppressed')
    assert.equal(send({ ...up, h: -1.98 }), 1, 'quarter-turn wrap sends')
    // Reverse travel: a negative pace still streams phase changes in place.
    const back = { x: 0, z: 0, h: 0.5, m: 'a', p: -0.6, ph: 5 }
    assert.equal(send(back), 1)
    assert.equal(send({ ...back, ph: 4.7 }), 1, 'reverse phase change sends')
    assert.equal(send({ ...back, ph: 4.7 }), 0, 'settled reverse pose is suppressed')
  } finally {
    client.dispose()
    if (WebSocket === undefined) delete globalThis.WebSocket
    else globalThis.WebSocket = WebSocket
    if (location === undefined) delete globalThis.location
    else globalThis.location = location
  }
})

test('downhill steering crosses the angle boundary along the short arc', async () => {
  const h = await createPoseRoundTrip()
  try {
    const skier = createSkierSession(true)
    skier.resetForWorld({ id: 'sudelfeld', real: true })
    skier.resetForModeSwitch(true)
    skier.run.angle = 2.875
    h.clientA.sendPose(skier.buildLocalPose(0, 0), 1000)
    h.pump()
    assert.equal(h.wire().an, 2.875)
    h.clientB.update(0.05, h.tour(0), h.ground, h.view)
    skier.run.angle = -3.121
    h.clientA.sendPose(skier.buildLocalPose(0, 0), 2000)
    h.pump()
    assert.equal(h.wire().an, -3.121)
    h.clientB.update(0.05, h.tour(0), h.ground, h.view)
    const angle = h.rigUpdates.at(-1).state.run.angle
    assert.ok(angle > 2.875 && angle < Math.PI + 0.1, `crossed through zero: ${angle}`)
  } finally {
    h.dispose()
  }
})
