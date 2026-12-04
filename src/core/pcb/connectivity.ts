/**
 * Which pads of a net are already joined by copper (tracks + vias)?
 * Union-Find again: elements = the net's pads, tracks and vias; two elements
 * are unioned when their copper touches:
 *   - a track end inside a pad
 *   - a track end on another track of the same layer (a T-junction)
 *   - a track end (either layer) on a via, or a via inside a pad
 * Pads with the same root are connected; the ratsnest only joins different roots.
 * O((P + T + V)²) per net: tiny for hand-sized boards.
 */
import { UnionFind } from '../ds/unionFind';
import type { Point } from '../model/types';
import { segDist } from '../routing/grid';
import { padContains, type NetPad } from './ratsnest';
import type { Trace, Via } from './types';

const EPS = 1e-3; // mm

const onPolyline = (p: Point, pts: readonly Point[]) =>
  pts.some((a, i) => i > 0 && segDist(p.x, p.y, pts[i - 1]!.x, pts[i - 1]!.y, a.x, a.y) <= EPS);

/** For each pad, an id of the copper island it belongs to (equal ids = already connected). */
export function padIslands(pads: readonly NetPad[], traces: readonly Trace[], vias: readonly Via[]): number[] {
  const P = pads.length;
  const T = traces.length;
  const uf = new UnionFind(P + T + vias.length);
  const ends = (t: Trace) => [t.points[0]!, t.points[t.points.length - 1]!];

  traces.forEach((t, ti) => {
    for (const e of ends(t)) {
      pads.forEach((p, pi) => {
        if (padContains(p, e, EPS)) uf.union(P + ti, pi);
      });
      traces.forEach((u, ui) => {
        if (ui !== ti && u.layer === t.layer && onPolyline(e, u.points)) uf.union(P + ti, P + ui);
      });
      vias.forEach((v, vi) => {
        if (Math.hypot(e.x - v.x, e.y - v.y) <= EPS) uf.union(P + ti, P + T + vi);
      });
    }
  });
  vias.forEach((v, vi) => {
    pads.forEach((p, pi) => {
      if (padContains(p, v, EPS)) uf.union(P + T + vi, pi);
    });
  });
  return pads.map((_, i) => uf.find(i));
}
