// @ts-check
import { generateRandomName, sanitizePlayerName } from '../src/sim/names.js'
import { looks } from '../src/sim/outfits.js'
import { wrapPhase, wrapQuarterTurns, wrapAngle } from '../src/sim/slope.js'
import { finiteNumber, round, sanitizeFx } from '../src/sim/multiplayer-fx.js'
import {
  CLOSE_CODE_ROOM_FULL,
  MAX_ROOM_PLAYERS,
  MAX_WS_BYTES,
  MSG_FX,
  MSG_FULL,
  MSG_JOIN,
  MSG_LEAVE,
  MSG_PING,
  MSG_PONG,
  MSG_RENAME,
  MSG_STATE,
  MSG_WELCOME,
} from '../src/sim/protocol.js'

/** @typedef {import('../src/sim/protocol.js').WirePose} WirePose */
/** @typedef {import('../src/sim/protocol.js').ClientMessage} ClientMessage */

/**
 * Per-socket player metadata persisted through the hibernation attachment API.
 * @typedef {object} PlayerMeta
 * @property {string} id short player id
 * @property {string} name sanitized display name
 * @property {number} color color slot 0..9
 * @property {string} map room map key
 * @property {WirePose | null} s last sanitized pose
 */

/**
 * Hibernatable WebSocket as the Durable Object runtime delivers it. The DOM
 * WebSocket type lacks the attachment API, so the socket is declared
 * structurally — a superset of the members the room touches.
 * @typedef {object} RoomSocket
 * @property {(message: string | ArrayBuffer) => void} send
 * @property {(code?: number, reason?: string) => void} close
 * @property {() => void} [accept]
 * @property {() => PlayerMeta | null | undefined} [deserializeAttachment]
 * @property {(meta: PlayerMeta) => void} serializeAttachment required: fetch() calls it
 * unguarded on every accepted socket before any frame can arrive, so every
 * socket that reaches webSocketMessage has it (test mocks implement it too)
 */

const MAP_KEY_RE = /^[a-z0-9:_-]{1,48}$/
const MODES = new Set(['a', 'd', 'k', 'f'])

/**
 * Normalize the untrusted `map` query parameter into a room key.
 * @param {any} value untrusted query value
 * @returns {string | null} normalized key, or null when invalid
 */
export function sanitizeMapKey(value) {
  if (typeof value !== 'string') return null
  const key = value.trim().toLowerCase()
  return MAP_KEY_RE.test(key) ? key : null
}

/**
 * Validate and normalize one untrusted pose frame — the trust boundary for all
 * multiplayer state. Every field is clamped or rejected here before the room
 * stores or broadcasts it.
 * @param {any} raw untrusted parsed pose object
 * @returns {WirePose | null} sanitized pose, or null when the frame is rejected
 */
export function sanitizePose(raw) {
  if (!raw || typeof raw !== 'object') return null
  const x = finiteNumber(raw.x, -10000, 10000)
  const z = finiteNumber(raw.z, -10000, 10000)
  const m = MODES.has(raw.m) ? raw.m : 'a'
  // Heading is canonicalized per mode on the wire (pose contract in
  // docs/design/backend-and-multiplayer.md): quarter turns wrapped into
  // [-2, 2) for a/k/f, yaw radians wrapped into [-π, π] for d. Both wraps
  // are mod-period identity and receivers wrap again when interpolating,
  // so no rendered heading changes — the wire just carries the canonical
  // form. Non-numeric or non-finite h still rejects the whole pose.
  const rawH = typeof raw.h === 'number' && Number.isFinite(raw.h) ? raw.h : null
  if (x === null || z === null || rawH === null) return null
  const h = m === 'd' ? wrapAngle(rawH) : wrapQuarterTurns(rawH)
  // The stride phase accumulates without bound on the sender; the wire carries
  // it wrapped into one gait cycle [0, 2π) so long ascents never freeze the
  // remote gait. Receivers interpolate through the wrap (remote-peers.js).
  const ph = typeof raw.ph === 'number' && Number.isFinite(raw.ph) ? raw.ph : 0
  const out = {
    x: round(x, 2),
    z: round(z, 2),
    h: round(h, 3),
    m,
    // Pace is signed: negative values step back along the bearing. Receivers
    // animate with |p| and run the phase in the direction of sign(p).
    p: round(finiteNumber(raw.p, -1, 1) ?? 0, 2),
    ph: round(wrapPhase(ph), 2),
  }
  if (Number.isInteger(raw.look) && looks[raw.look]) out.look = raw.look
  if ((m === 'a' || m === 'd') && raw.j) {
    const jumpH = finiteNumber(raw.j.h, 0, 100)
    const f = finiteNumber(raw.j.f, 0, 1)
    if (jumpH !== null && f !== null) out.j = { h: round(jumpH, 3), f: round(f, 3) }
  }
  if (m === 'd') {
    out.sp = round(finiteNumber(raw.sp, 0, 60) ?? 0, 2)
    out.an = round(finiteNumber(raw.an, -Math.PI, Math.PI) ?? 0, 3)
    out.ed = round(finiteNumber(raw.ed, -1.6, 1.6) ?? 0, 3)
    out.pu = round(finiteNumber(raw.pu, 0, 1) ?? 0, 2)
    out.ps = raw.ps === -1 ? -1 : raw.ps === 1 ? 1 : 0
    out.li = round(finiteNumber(raw.li, 0, 1) ?? 0, 2)
    out.tk = raw.tk ? 1 : 0
  } else if (m === 'k' && raw.kt && typeof raw.kt === 'object') {
    const rel = finiteNumber(raw.kt.rel, -2, 2)
    const gr = finiteNumber(raw.kt.gr, 0, 3)
    const y = finiteNumber(raw.kt.y, -6.3, 6.3)
    const el = finiteNumber(raw.kt.el, 0, 20)
    if (rel !== null && gr !== null && y !== null && el !== null) {
      out.kt = {
        rel: round(rel, 3),
        gr: round(gr, 3),
        y: round(y, 3),
        el: round(el, 2),
      }
    }
  }
  return out
}

export class TourRoom {
  constructor(ctx, env) {
    this.ctx = ctx
    this.env = env
    // Keepalive duality: where the runtime supports hibernation auto-response
    // (production), the runtime answers MSG_PING with MSG_PONG without waking
    // this isolate and webSocketMessage never sees the ping. Where the API is
    // absent (Node tests, runtimes without setWebSocketAutoResponse), the
    // explicit MSG_PING branch in webSocketMessage is the fallback. Both paths
    // are pinned by tests in test/multiplayer.test.js.
    if (
      typeof WebSocketRequestResponsePair !== 'undefined' &&
      typeof ctx?.setWebSocketAutoResponse === 'function'
    ) {
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(MSG_PING, MSG_PONG))
    }
  }

  _sockets() {
    return this.ctx.getWebSockets()
  }

  _players(excludeWs = null) {
    const list = []
    for (const ws of this._sockets()) {
      if (ws === excludeWs) continue
      const meta = ws.deserializeAttachment?.()
      if (meta && meta.id) {
        list.push({ id: meta.id, name: meta.name, color: meta.color, s: meta.s || null })
      }
    }
    return list
  }

  /**
   * Send one JSON message to every room socket except `excludeWs` (the sender).
   * @param {any} payload message object (serialized once)
   * @param {RoomSocket | null} [excludeWs] socket to skip
   */
  _broadcast(payload, excludeWs = null) {
    const text = JSON.stringify(payload)
    for (const ws of this._sockets()) {
      if (ws === excludeWs) continue
      try {
        ws.send(text)
      } catch {
        // Ignore broken sockets; webSocketClose/Error cleans them up.
      }
    }
  }

  _pickColor() {
    const used = new Set()
    for (const ws of this._sockets()) {
      const meta = ws.deserializeAttachment?.()
      if (meta && Number.isInteger(meta.color)) used.add(meta.color)
    }
    for (let i = 0; i < MAX_ROOM_PLAYERS; i++) {
      if (!used.has(i)) return i
    }
    return 0
  }

  /**
   * Durable Object entry: room status or WebSocket upgrade for one map room.
   * @param {Request} request
   * @returns {Promise<Response>}
   */
  async fetch(request) {
    const url = new URL(request.url)
    const map = sanitizeMapKey(url.searchParams.get('map')) || 'default'

    if (url.pathname.endsWith('/status')) {
      const players = this._players().map(({ id, name, color }) => ({ id, name, color }))
      return Response.json({ map, count: players.length, max: MAX_ROOM_PLAYERS, players })
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return Response.json({ error: 'Expected WebSocket upgrade' }, { status: 426 })
    }

    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)

    const active = this._sockets()
    if (active.length >= MAX_ROOM_PLAYERS) {
      server.accept()
      try {
        server.send(JSON.stringify({ type: MSG_FULL, max: MAX_ROOM_PLAYERS, map }))
        server.close(CLOSE_CODE_ROOM_FULL, `Map full (max ${MAX_ROOM_PLAYERS} players)`)
      } catch {
        // The socket broke between accept and send; the client never joined,
        // so there is no room state to clean up.
      }
      return new Response(null, { status: 101, webSocket: client })
    }

    const color = this._pickColor()
    const id = crypto.randomUUID().slice(0, 8)
    const name = sanitizePlayerName(url.searchParams.get('name'), generateRandomName())
    const meta = { id, name, color, map, s: null }

    this.ctx.acceptWebSocket(server)
    server.serializeAttachment(meta)

    const existing = this._players(server)
    server.send(
      JSON.stringify({
        type: MSG_WELCOME,
        id,
        name,
        color,
        map,
        max: MAX_ROOM_PLAYERS,
        players: existing,
      }),
    )

    this._broadcast({ type: MSG_JOIN, player: { id, name, color, s: null } }, server)
    return new Response(null, { status: 101, webSocket: client })
  }

  /**
   * Handle one inbound socket frame — the multiplayer trust boundary. Frames
   * are size-capped, JSON-parsed, and every field is validated before any
   * state change or broadcast.
   * @param {RoomSocket} ws the sending socket
   * @param {any} raw untrusted frame (the runtime delivers string or ArrayBuffer)
   */
  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_WS_BYTES) return
    // Fallback keepalive for runtimes without setWebSocketAutoResponse (see
    // the constructor): in production the registered auto-response answers
    // pings before this handler runs, so this branch is live only where that
    // API is absent.
    if (raw === MSG_PING) {
      try {
        ws.send(MSG_PONG)
      } catch {
        // Broken socket; webSocketClose/Error performs the cleanup.
      }
      return
    }
    const meta = ws.deserializeAttachment?.()
    if (!meta || !meta.id) return

    let msg
    try {
      msg = JSON.parse(raw)
    } catch (error) {
      // A malformed frame means a buggy or hostile client — log it so the
      // room operator can diagnose it; the frame is still dropped.
      console.warn('bad_ws_frame', error)
      return
    }
    if (!msg || typeof msg !== 'object') return
    // Confirmed an object above; the typedef documents the expected shape.
    // Every field stays untrusted (any) and is validated per branch below.
    const message = /** @type {ClientMessage} */ (msg)

    if (message.type === MSG_STATE) {
      const s = sanitizePose(message.s)
      if (!s) return
      meta.s = s
      ws.serializeAttachment(meta)
      this._broadcast({ type: MSG_STATE, id: meta.id, s }, ws)
    } else if (message.type === MSG_RENAME) {
      const nextName = sanitizePlayerName(message.name, meta.name)
      if (nextName === meta.name) return
      meta.name = nextName
      ws.serializeAttachment(meta)
      this._broadcast({ type: MSG_RENAME, id: meta.id, name: nextName })
    } else if (message.type === MSG_FX) {
      const fx = sanitizeFx(message.fx)
      if (!fx) return
      this._broadcast({ type: MSG_FX, id: meta.id, fx }, ws)
    }
  }

  // Close and error arrive with identical cleanup: close the socket and
  // broadcast the departure once.
  _handleDisconnect(ws) {
    const meta = ws.deserializeAttachment?.()
    try {
      ws.close()
    } catch {
      // Closing an already-closed socket throws; the leave broadcast below
      // still runs.
    }
    if (meta && meta.id) {
      this._broadcast({ type: MSG_LEAVE, id: meta.id }, ws)
    }
  }

  async webSocketClose(ws) {
    this._handleDisconnect(ws)
  }

  async webSocketError(ws) {
    this._handleDisconnect(ws)
  }
}
