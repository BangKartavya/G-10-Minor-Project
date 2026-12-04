/**
 * Seeded pseudo-random number generator (mulberry32).
 *
 * Why not Math.random()? It cannot be seeded, so an annealing run could never
 * be reproduced. mulberry32 keeps 32 bits of state, has period 2^32 and is
 * plenty for placement moves. Same seed => same sequence => same placement.
 */
export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
}

export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // divide by 2^32
  };

  return {
    next,
    int: (maxExclusive) => {
      // int(0) would return 0, which is not in [0, 0): an empty choice is a caller bug.
      if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
        throw new RangeError(`rng.int(${maxExclusive}): need a positive integer`);
      }
      return Math.floor(next() * maxExclusive);
    },
  };
}
