// @ts-check
// Shared seeded linear-congruential generator (LCG) for deterministic
// procedural generation. Numerical Recipes constants; every consumer must
// produce the identical sequence, so do not change the formula.

/**
 * Raw LCG step: advance a uint32 state once.
 * Sites that need the state itself (e.g. top-byte texture noise) use this
 * directly instead of the scaled [0, 1) stream.
 * @param {number} seed current state
 * @returns {number} next uint32 state
 */
export function lcgStep(seed) {
  return (Math.imul(seed, 1664525) + 1013904223) >>> 0
}

/**
 * Deterministic PRNG returning floats in [0, 1). The first draw advances the
 * seed once, matching every historical inline copy of this generator.
 * @param {number} seed initial state (coerced to uint32)
 * @returns {() => number} stream of floats in [0, 1)
 */
export function makeRandom(seed) {
  let bits = seed >>> 0
  return () => (bits = lcgStep(bits)) / 4294967296
}
