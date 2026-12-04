import { describe, expect, it } from 'vitest';
import {
  closestRatio,
  lCorner,
  orthogonalize,
  pointAtRatio,
  polylineLength,
  simplifyVertices,
} from '../src/core/schematic/wireGeometry';

const P = (x: number, y: number) => ({ x, y });

describe('lCorner', () => {
  it('goes horizontal first, then vertical', () => {
    expect(lCorner(P(0, 0), P(30, 20))).toEqual(P(30, 0));
  });
  it('needs no corner when already aligned', () => {
    expect(lCorner(P(0, 0), P(30, 0))).toBeNull();
    expect(lCorner(P(5, 0), P(5, 9))).toBeNull();
  });
});

describe('simplifyVertices', () => {
  it('removes duplicates and points in the middle of straight runs', () => {
    expect(simplifyVertices(P(0, 0), [P(10, 0), P(10, 0), P(20, 0), P(20, 10)], P(20, 30))).toEqual([P(20, 0)]);
  });
  it('removes back-tracking (A -> B -> A)', () => {
    expect(simplifyVertices(P(0, 0), [P(-20, 0), P(0, 0)], P(0, 30))).toEqual([]);
  });
  it('removes a bend that coincides with the start, even before a real corner', () => {
    expect(simplifyVertices(P(0, 0), [P(-10, 0), P(0, 0), P(0, 20)], P(30, 20))).toEqual([P(0, 20)]);
  });
  it('keeps real corners', () => {
    expect(simplifyVertices(P(0, 0), [P(10, 0), P(10, 10)], P(20, 10))).toEqual([P(10, 0), P(10, 10)]);
  });
});

describe('orthogonalize', () => {
  it('adds an L-corner to a diagonal wire', () => {
    expect(orthogonalize(P(0, 0), [], P(30, 20))).toEqual([P(30, 0)]);
  });
  it('fixes only the broken segment after a pin moved', () => {
    // bend at (50,0) existed; the end pin moved from (50,40) to (70,40)
    expect(orthogonalize(P(0, 0), [P(50, 0)], P(70, 40))).toEqual([P(70, 0)]);
  });
  it('leaves an already orthogonal wire alone', () => {
    expect(orthogonalize(P(0, 0), [P(50, 0), P(50, 40)], P(80, 40))).toEqual([P(50, 0), P(50, 40)]);
  });
});

describe('ratio along a polyline (junction placement)', () => {
  const L = [P(0, 0), P(100, 0), P(100, 50)]; // length 150

  it('measures length', () => {
    expect(polylineLength(L)).toBe(150);
  });

  it('finds points at a ratio, clamped to [0, 1]', () => {
    expect(pointAtRatio(L, 0)).toEqual(P(0, 0));
    expect(pointAtRatio(L, 0.5)).toEqual(P(75, 0));
    expect(pointAtRatio(L, 0.8)).toEqual(P(100, 20));
    expect(pointAtRatio(L, 1)).toEqual(P(100, 50));
    expect(pointAtRatio(L, 7)).toEqual(P(100, 50));
  });

  it('closestRatio projects onto the nearest segment and inverts pointAtRatio', () => {
    expect(closestRatio(L, P(40, 9))).toBeCloseTo(40 / 150);
    expect(closestRatio(L, P(130, 20))).toBeCloseTo(120 / 150);
    for (const r of [0, 0.1, 0.33, 0.66, 0.9, 1]) expect(closestRatio(L, pointAtRatio(L, r))).toBeCloseTo(r);
  });

  it('handles zero-length wires', () => {
    expect(closestRatio([P(5, 5), P(5, 5)], P(9, 9))).toBe(0);
    expect(pointAtRatio([P(5, 5), P(5, 5)], 0.5)).toEqual(P(5, 5));
  });
});
