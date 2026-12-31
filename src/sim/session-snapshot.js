// @ts-check
// Pure persistent-session snapshot format. This module reads and validates
// state but never mutates it; src/sim/session.js remains the only write boundary.

// Persistent state is explicit so adding a field to the session cannot
// silently leave restoration incomplete. Transient maneuver/avalanche objects
// are cleaned by the mode lifecycle instead of being restored onto new terrain.
export const SESSION_SNAPSHOT_VERSION = 1
export const SESSION_SNAPSHOT_FIELDS = Object.freeze([
  'tour',
  'terrainSlope',
  'running',
  'manual',
  'downhill',
  'playback',
  'degrees',
  'turnStyle',
  'face',
  'heading',
  'requested',
  'pace',
  'stopped',
  't',
  'distance',
  'vertical',
  'arrived',
  'arrivedTracked',
  'manualView',
  'followYaw',
  'state',
  'run',
])

/**
 * Detach plain snapshot records while retaining terrain, Three.js objects,
 * functions and class instances by identity.
 * @param {any} value
 * @returns {any}
 */
export function cloneSnapshotValue(value) {
  if (Array.isArray(value)) return value.map(cloneSnapshotValue)
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    const copy = {}
    for (const [key, nested] of Object.entries(value)) copy[key] = cloneSnapshotValue(nested)
    return copy
  }
  return value
}

/**
 * Capture the persistent fields without changing the source session.
 * @param {any} s session read through the composition-owned reference
 * @returns {Record<string, any>} a versioned persistent-state snapshot
 */
export function captureSessionSnapshot(s) {
  const snapshot = { version: SESSION_SNAPSHOT_VERSION }
  for (const field of SESSION_SNAPSHOT_FIELDS) {
    snapshot[field] = field === 'tour' ? s.tour : cloneSnapshotValue(s[field])
  }
  return snapshot
}

/**
 * Reject unsupported, incomplete, or unknown snapshot records.
 * @param {any} snapshot
 * @returns {void}
 */
export function validateSessionSnapshot(snapshot) {
  if (!snapshot || snapshot.version !== SESSION_SNAPSHOT_VERSION) {
    throw new Error('Unsupported skier session snapshot')
  }
  for (const field of SESSION_SNAPSHOT_FIELDS) {
    if (!Object.hasOwn(snapshot, field)) {
      throw new Error(`Skier session snapshot is missing ${field}`)
    }
  }
  for (const field of Object.keys(snapshot)) {
    if (field !== 'version' && !SESSION_SNAPSHOT_FIELDS.includes(field)) {
      throw new Error(`Unknown skier session snapshot field: ${field}`)
    }
  }
}
