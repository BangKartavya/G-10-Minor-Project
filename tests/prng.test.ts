import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/util/prng';

const take = (seed: number, n: number) => {
  const r = mulberry32(seed);
  return Array.from({ length: n }, () => r.next());
};

describe('mulberry32', () => {
  it('is reproducible for the same seed', () => {
    expect(take(42, 100)).toEqual(take(42, 100));
  });

  it('differs for different seeds', () => {
    expect(take(1, 10)).not.toEqual(take(2, 10));
  });

  it('int() rejects empty or invalid ranges', () => {
    const r = mulberry32(1);
    for (const bad of [0, -2, 2.5, NaN]) expect(() => r.int(bad)).toThrow(RangeError);
  });

  it('stays in range', () => {
    const r = mulberry32(7);
    for (let i = 0; i < 10_000; i++) {
      const x = r.next();
      expect(x >= 0 && x < 1).toBe(true);
      const k = r.int(5);
      expect(Number.isInteger(k) && k >= 0 && k < 5).toBe(true);
    }
  });
});
