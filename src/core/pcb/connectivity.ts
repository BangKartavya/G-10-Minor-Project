/**
 * Which pads of a net are already joined by copper (tracks + vias)?
 * Union-Find again: elements = the net's pads, tracks and vias; two elements
 * are unioned when their copper touches ANYWHERE (not only at track ends —
 * the router may branch off the middle of a track, drop a via on one, or run
 * straight through a pad of its own net):
 *   - a track and a pad: some segment of the track reaches into the pad
 *   - two tracks on the same layer: some segments touch or cross
 *   - a via and a track (either layer: a via goes through the board): the via
 *     centre lies on the track; a via and a pad: the via centre is in the pad
 * Pads with the same root are connected; the ratsnest only joins different roots.
 * Tracks are axis-aligned (router and manual tool both draw H/V segments).
 * O((P + S + V)²) per net, S = segments: tiny for hand-sized boards.
 */
import { UnionFind } from '../ds/unionFind';
import type { Point } from '../model/types';
import { segDist, segSegDist, segSquareDist } from '../routing/grid';
import { padContains, type NetPad } from './ratsnest';
import type { Trace, Via } from './types';

const EPS = 1e-3; // mm

const segments = (t: Trace): [Point, Point][] => t.points.slice(1).map((b, i) => [t.points[i]!, b]);

const segInPad = (p: NetPad, [a, b]: [Point, Point]) =>
  p.square ? segSquareDist(p.at.x, p.at.y, p.r, a.x, a.y, b.x, b.y) <= EPS : segDist(p.at.x, p.at.y, a.x, a.y, b.x, b.y) <= p.r + EPS;

/** For each pad, an id of the copper island it belongs to (equal ids = already connected). */
export function padIslands(pads: readonly NetPad[], traces: readonly Trace[], vias: readonly Via[]): number[] {
  const P = pads.length;
  const T = traces.length;
  const uf = new UnionFind(P + T + vias.length);
  const segs = traces.map(segments);

  traces.forEach((t, ti) => {
    pads.forEach((p, pi) => {
      if (segs[ti]!.some((s) => segInPad(p, s))) uf.union(P + ti, pi);
    });
    for (let ui = ti + 1; ui < T; ui++) {
      if (traces[ui]!.layer !== t.layer) continue;
      if (segs[ti]!.some(([a, b]) => segs[ui]!.some(([c, d]) => segSegDist(a, b, c, d) <= EPS))) uf.union(P + ti, P + ui);
    }
    vias.forEach((v, vi) => {
      if (segs[ti]!.some(([a, b]) => segDist(v.x, v.y, a.x, a.y, b.x, b.y) <= EPS)) uf.union(P + ti, P + T + vi);
    });
  });
  vias.forEach((v, vi) => {
    pads.forEach((p, pi) => {
      if (padContains(p, v, EPS)) uf.union(P + T + vi, pi);
    });
  });
  return pads.map((_, i) => uf.find(i));
}
