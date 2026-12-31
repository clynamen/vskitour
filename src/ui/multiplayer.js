// @ts-check
import { wrapAngle } from '../sim/descent.js'
import { wrapQuarterTurns } from '../sim/slope.js'
import { createRemotePeers, PLAYER_COLORS, PLAYER_HEX } from './remote-peers.js'
import {
  NAME_ADJECTIVES,
  NAME_NOUNS,
  generateRandomName,
  sanitizePlayerName,
} from '../sim/names.js'
import {
  CLOSE_CODE_ROOM_FULL,
  MAX_ROOM_PLAYERS,
  MSG_FX,
  MSG_FULL,
  MSG_JOIN,
  MSG_LEAVE,
  MSG_PING,
  MSG_PONG,
  MSG_RENAME,
  MSG_STATE,
  MSG_WELCOME,
  PING_INTERVAL_MS,
  POSE_SEND_INTERVAL_MS,
} from '../sim/protocol.js'

export { NAME_ADJECTIVES, NAME_NOUNS, generateRandomName }

export { PLAYER_COLORS, PLAYER_HEX }

const NAME_STORAGE_KEY = 'vskitour.playerName'
const LEGACY_NAME_STORAGE_KEY = 'vtour.playerName'

export function loadSavedName() {
  try {
    return sanitizePlayerName(
      localStorage.getItem(NAME_STORAGE_KEY) || localStorage.getItem(LEGACY_NAME_STORAGE_KEY) || '',
      '',
    )
  } catch {
    // Storage may be unavailable (private browsing); an empty name falls back
    // to generateRandomName() at join time.
    return ''
  }
}
export function savePlayerName(name) {
  const clean = sanitizePlayerName(String(name || ''), '')
  try {
    if (clean) {
      localStorage.setItem(NAME_STORAGE_KEY, clean)
      localStorage.removeItem(LEGACY_NAME_STORAGE_KEY)
    } else {
      localStorage.removeItem(NAME_STORAGE_KEY)
      localStorage.removeItem(LEGACY_NAME_STORAGE_KEY)
    }
  } catch {
    // Persistence is best-effort; the in-memory name still applies.
  }
  return clean
}

/** @typedef {import('../sim/session.js').LocalPose} LocalPose */
/**
 * @param {LocalPose | null} a
 * @param {LocalPose | null} b
 */
function poseChanged(a, b) {
  if (!a || !b) return true
  if (a.m !== b.m || a.look !== b.look) return true
  if (a.j || b.j) return true
  if (Math.hypot(a.x - b.x, a.z - b.z) > 0.025) return true
  // Ascent/kick/fall headings are quarter turns (wrap period 4); downhill
  // yaw is radians (wrap period 2π). Compare each with its own period.
  const dh = a.m === 'd' ? wrapAngle(a.h - b.h) : wrapQuarterTurns(a.h - b.h)
  if (Math.abs(dh) > 0.012) return true
  if (Math.abs((a.p || 0) - (b.p || 0)) > 0.04) return true
  // Sender-side phases are raw accumulated values; the room wraps them.
  if (a.m === 'a' && Math.abs(a.p || 0) > 0.02 && Math.abs((a.ph || 0) - (b.ph || 0)) > 0.08)
    return true
  if (a.m === 'd') {
    if (Math.abs(wrapAngle((a.an || 0) - (b.an || 0))) > 0.02) return true
    if (Math.abs((a.ed || 0) - (b.ed || 0)) > 0.02) return true
    if (Math.abs((a.sp || 0) - (b.sp || 0)) > 0.05) return true
    if (Math.abs((a.pu || 0) - (b.pu || 0)) > 0.03) return true
    if (Math.abs((a.li || 0) - (b.li || 0)) > 0.03) return true
    if ((a.ps || 0) !== (b.ps || 0)) return true
    if ((a.tk ? 1 : 0) !== (b.tk ? 1 : 0)) return true
    if (Math.abs((a.ph || 0) - (b.ph || 0)) > 0.08) return true
  }
  if (a.m === 'k') return true
  return false
}

export function createMultiplayer({
  scene,
  companionRig,
  onRoster,
  onFx: initialOnFx = undefined,
}) {
  let onFx = initialOnFx
  let onFxBound = initialOnFx !== undefined
  const peers = createRemotePeers(scene, companionRig)
  let ws = null,
    activeMap = null,
    desiredName = '',
    playerName = '',
    selfId = null,
    selfColor = 0,
    maxPlayers = MAX_ROOM_PLAYERS
  let connected = false,
    full = false,
    everConnected = false,
    stopped = false
  let reconnectTimer = null,
    pingTimer = null,
    backoffMs = 2000
  let lastSend = 0,
    lastSentPose = null

  /** Bind the avalanche controller once it has been constructed. */
  /** @param {(fx: any, peer: any) => void} callback */
  function setOnFx(callback) {
    if (onFxBound) throw new Error('Multiplayer FX handler is already bound')
    onFx = callback
    onFxBound = true
  }

  function emitRoster() {
    if (!onRoster) return
    const players = []
    if (selfId) {
      players.push({
        id: selfId,
        name: playerName || 'Skier',
        color: selfColor,
        hex: PLAYER_HEX[selfColor % PLAYER_HEX.length],
        self: true,
      })
    }
    for (const r of peers.values()) {
      players.push({
        id: r.id,
        name: r.name,
        color: r.color,
        hex: PLAYER_HEX[r.color % PLAYER_HEX.length],
        self: false,
      })
    }
    onRoster({ connected, full, max: maxPlayers, map: activeMap, selfId, players })
  }

  function closeSocket() {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
    clearInterval(pingTimer)
    pingTimer = null
    if (ws) {
      const old = ws
      ws = null
      old.onopen = old.onmessage = old.onclose = old.onerror = null
      try {
        old.close()
      } catch {
        // Closing an already-closed socket throws; the handlers are already
        // detached, so there is nothing left to clean up.
      }
    }
    connected = false
    selfId = null
    lastSentPose = null
    peers.clear()
  }

  function openSocket() {
    if (
      stopped ||
      !activeMap ||
      typeof WebSocket === 'undefined' ||
      typeof location === 'undefined'
    )
      return
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = `${proto}//${location.host}/api/multiplayer?map=${encodeURIComponent(activeMap)}`
    let sock
    try {
      sock = new WebSocket(url)
    } catch {
      // The constructor only throws for an invalid URL or a blocked protocol;
      // offline/static-dev play degrades silently by design.
      return
    }
    ws = sock
    sock.onopen = () => {
      if (ws !== sock) return
      backoffMs = 2000
      if (desiredName) {
        try {
          sock.send(JSON.stringify({ type: MSG_RENAME, name: desiredName }))
        } catch {
          // The socket can close between open and send; onclose reconnects.
        }
      }
      pingTimer = setInterval(() => {
        if (ws === sock && sock.readyState === 1) {
          try {
            sock.send(MSG_PING)
          } catch {
            // Broken socket; onclose clears the timer and reconnects.
          }
        }
      }, PING_INTERVAL_MS)
    }
    sock.onmessage = (ev) => {
      if (ws !== sock || typeof ev.data !== 'string' || ev.data === MSG_PONG) return
      let msg
      try {
        msg = JSON.parse(ev.data)
      } catch (error) {
        // The room never sends malformed JSON — a parse failure means a
        // broken intermediary or a buggy peer; log it, then drop the frame.
        console.warn('bad_ws_frame', error)
        return
      }
      if (!msg || typeof msg !== 'object') return
      if (msg.type === MSG_WELCOME) {
        connected = true
        full = false
        everConnected = true
        selfId = msg.id
        selfColor = msg.color | 0
        playerName = msg.name || playerName
        maxPlayers = msg.max || MAX_ROOM_PLAYERS
        peers.clear()
        if (Array.isArray(msg.players)) {
          for (const p of msg.players) peers.ensure(p)
        }
        lastSentPose = null
        emitRoster()
      } else if (msg.type === MSG_FULL) {
        connected = false
        full = true
        maxPlayers = msg.max || MAX_ROOM_PLAYERS
        emitRoster()
      } else if (msg.type === MSG_JOIN && msg.player) {
        peers.ensure(msg.player)
        emitRoster()
      } else if (msg.type === MSG_LEAVE) {
        peers.remove(msg.id)
        emitRoster()
      } else if (msg.type === MSG_RENAME) {
        if (msg.id === selfId) playerName = msg.name
        else peers.ensure({ id: msg.id, name: msg.name })
        emitRoster()
      } else if (msg.type === MSG_STATE) {
        peers.applyPose(msg.id, msg.s)
      } else if (msg.type === MSG_FX) {
        // Effect events (avalanches) from other players; never echo our own.
        if (msg.id !== selfId && onFx) onFx(msg.fx, peers.get(msg.id))
      }
    }
    sock.onclose = (ev) => {
      if (ws !== sock) return
      clearInterval(pingTimer)
      pingTimer = null
      ws = null
      const wasConnected = connected
      connected = false
      selfId = null
      peers.clear()
      if (ev.code === CLOSE_CODE_ROOM_FULL) full = true
      emitRoster()
      // Only auto-reconnect if we previously connected (avoids spam on static dev servers).
      if (!stopped && activeMap && !full && (wasConnected || everConnected)) {
        const delay = backoffMs
        backoffMs = Math.min(15000, Math.round(backoffMs * 1.7))
        reconnectTimer = setTimeout(openSocket, delay)
      }
    }
    sock.onerror = () => {}
  }

  function join(mapKey, name) {
    if (name !== undefined) {
      desiredName = sanitizePlayerName(String(name || ''), '')
      playerName = desiredName || playerName || generateRandomName()
    } else if (!playerName) {
      playerName = desiredName || generateRandomName()
    }
    if (!mapKey) {
      activeMap = null
      full = false
      closeSocket()
      emitRoster()
      return
    }
    if (mapKey === activeMap && ws && (ws.readyState === 0 || ws.readyState === 1)) return
    activeMap = mapKey
    full = false
    closeSocket()
    openSocket()
    emitRoster()
  }

  function setName(name) {
    desiredName = savePlayerName(name)
    if (desiredName) playerName = desiredName
    if (ws && ws.readyState === 1 && connected && desiredName) {
      try {
        ws.send(JSON.stringify({ type: MSG_RENAME, name: desiredName }))
      } catch {
        // The socket can close between the readyState check and send; the
        // name still applies locally and on the next connect.
      }
    }
  }

  /** @param {LocalPose | null} pose */
  function sendPose(pose, now = performance.now()) {
    if (!connected || !ws || ws.readyState !== 1 || !pose) return
    if (now - lastSend < POSE_SEND_INTERVAL_MS && (!lastSentPose || lastSentPose.m === pose.m))
      return
    if (!poseChanged(pose, lastSentPose)) return
    lastSend = now
    // Snapshot semantics: lastSentPose is the baseline poseChanged compares
    // the next frame against, so it must not alias the live pose. Nested
    // objects (kt, j) are copied deep — a shared reference would let an
    // in-place mutation between frames rewrite the baseline and hide (or
    // fake) a change.
    lastSentPose = { ...pose }
    if (pose.kt) lastSentPose.kt = { ...pose.kt }
    if (pose.j) lastSentPose.j = { ...pose.j }
    try {
      ws.send(JSON.stringify({ type: MSG_STATE, s: pose }))
    } catch {
      // Per-frame hot path: stay silent here — a broken socket is cleaned up
      // by onclose, which reconnects.
    }
  }

  function sendFx(fx) {
    if (!connected || !ws || ws.readyState !== 1 || !fx) return
    try {
      ws.send(JSON.stringify({ type: MSG_FX, fx }))
    } catch {
      // Broken socket; onclose cleans up and reconnects. The local avalanche
      // already played, so nothing is lost but the peer notification.
    }
  }

  function dispose() {
    stopped = true
    closeSocket()
    peers.dispose()
  }

  return { join, setName, sendPose, sendFx, setOnFx, update: peers.update, dispose }
}
