import { describe, expect, it } from 'vitest';
import { primMST } from '../src/core/graph/mst';
import { UnionFind } from '../src/core/ds/unionFind';
import { mulberry32 } from '../src/core/util/prng';

type Pt = [number, number];
const euclid = (p: Pt[]) => (i: number, j: number) =>
  Math.hypot(p[i]![0] - p[j]![0], p[i]![1] - p[j]![1]);

/** Brute force: try every set of n-1 edges, keep the cheapest one that spans. */
function bruteForceMST(n: number, dist: (i: number, j: number) => number): number {
  if (n <= 1) return 0;
  const all: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) all.push([i, j]);
  let best = Infinity;
  const chosen: number[] = [];
  const recurse = (start: number) => {
    if (chosen.length === n - 1) {
      const uf = new UnionFind(n);
      let w = 0;
      for (const e of chosen) {
        const [a, b] = all[e]!;
        if (!uf.union(a, b)) return; // cycle => not a tree
        w += dist(a, b);
      }
      best = Math.min(best, w);
      return;
    }
    for (let e = start; e < all.length; e++) {
      chosen.push(e);
      recurse(e + 1);
      chosen.pop();
    }
  };
  recurse(0);
  return best;
}

describe('primMST', () => {
  it('handles 0 and 1 vertices', () => {
    expect(primMST(0, () => 0)).toEqual({ edges: [], order: [], total: 0 });
    expect(primMST(1, () => 0)).toEqual({ edges: [], order: [0], total: 0 });
  });

  it('matches brute force on random point sets (n = 2..6)', () => {
    const rng = mulberry32(2024);
    for (let trial = 0; trial < 60; trial++) {
      const n = 2 + (trial % 5);
      const pts: Pt[] = Array.from({ length: n }, () => [rng.int(20), rng.int(20)]); // duplicates possible
      const d = euclid(pts);
      const mst = primMST(n, d);
      expect(mst.total).toBeCloseTo(bruteForceMST(n, d), 9);

      // The result must be a spanning tree: n-1 edges, no cycles, every vertex once in order.
      expect(mst.edges).toHaveLength(n - 1);
      const uf = new UnionFind(n);
      for (const e of mst.edges) expect(uf.union(e.a, e.b)).toBe(true);
      expect([...mst.order].sort((a, b) => a - b)).toEqual([...Array(n).keys()]);
    }
  });

  it('rejects NaN, infinite and negative distances instead of returning a forest', () => {
    for (const bad of [NaN, Infinity, -1]) {
      expect(() => primMST(3, (i, j) => (i === 2 || j === 2 ? bad : 1))).toThrow(RangeError);
    }
  });

  it('adds edges only from vertices already in the tree', () => {
    const pts: Pt[] = [[0, 0], [10, 0], [1, 0], [11, 0]];
    const mst = primMST(4, euclid(pts));
    const seen = new Set([mst.order[0]]);
    for (const e of mst.edges) {
      expect(seen.has(e.a)).toBe(true);
      seen.add(e.b);
    }
    expect(mst.total).toBeCloseTo(1 + 9 + 1);
  });
});
