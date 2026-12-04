import { describe, expect, it } from 'vitest';
import { UnionFind } from '../src/core/ds/unionFind';
import { mulberry32 } from '../src/core/util/prng';

describe('UnionFind', () => {
  it('starts with singletons', () => {
    const uf = new UnionFind(4);
    expect(uf.groups()).toEqual([[0], [1], [2], [3]]);
  });

  it('is transitive and reports redundant unions', () => {
    const uf = new UnionFind(5);
    expect(uf.union(0, 1)).toBe(true);
    expect(uf.union(1, 2)).toBe(true);
    expect(uf.union(0, 2)).toBe(false); // already connected
    expect(uf.connected(0, 2)).toBe(true);
    expect(uf.connected(0, 3)).toBe(false);
    expect(uf.groups()).toEqual([[0, 1, 2], [3], [4]]);
  });

  it('rejects out-of-range and non-integer indices', () => {
    const uf = new UnionFind(3);
    expect(() => uf.find(-1)).toThrow(RangeError);
    expect(() => uf.find(3)).toThrow(RangeError);
    expect(() => uf.find(1.5)).toThrow(RangeError);
    expect(() => uf.union(0, 3)).toThrow(RangeError);
  });

  it('matches a naive relabelling on random unions', () => {
    const n = 200;
    const rng = mulberry32(123);
    const uf = new UnionFind(n);
    const label = Array.from({ length: n }, (_, i) => i); // naive: relabel whole set on union
    for (let k = 0; k < 150; k++) {
      const a = rng.int(n);
      const b = rng.int(n);
      uf.union(a, b);
      const from = label[b]!;
      const to = label[a]!;
      for (let i = 0; i < n; i++) if (label[i] === from) label[i] = to;
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        expect(uf.connected(i, j)).toBe(label[i] === label[j]);
      }
    }
  });
});
