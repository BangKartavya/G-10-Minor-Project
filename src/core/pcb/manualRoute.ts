/**
 * Hand-drawn tracks, KiCad style: start on a pad, via or track; each click
 * fixes an L-shaped (horizontal + vertical) piece; V drops a via and
 * continues on the other layer; ending on copper of the same net finishes.
 * Everything here is pure: the UI keeps a Draft and asks these functions.
 */
import type { Point } from '../model/types';
import type { Netlist } from '../schematic/netlist';
import { segDist } from '../routing/grid';
import { netPads, padContains } from './ratsnest';
import type { Design, Layer, Trace, Via } from './types';

/** Corners snap to half the 1.27 mm placement grid: every pad centre lies on it. */
export const ROUTE_SNAP = 0.635;

const round4 = (v: number) => Math.round(v * 1e4) / 1e4; // no 12.700000000000001: corners compare exactly
export const snapRoute = (p: Point): Point => ({ x: round4(Math.round(p.x / ROUTE_SNAP) * ROUTE_SNAP), y: round4(Math.round(p.y / ROUTE_SNAP) * ROUTE_SNAP) });

export interface Draft {
  net: string;
  layer: Layer;
  /** Runs already finished by a layer change. */
  traces: Trace[];
  vias: Via[];
  /** The run being drawn on `layer`: fixed points so far (the first is the start). */
  points: Point[];
}

export type CopperHit =
  | { kind: 'pad'; net: string; at: Point }
  | { kind: 'via'; net: string; at: Point; index: number }
  | { kind: 'trace'; net: string; at: Point; index: number; layer: Layer };

/**
 * Copper under a point. Pads and vias go through both layers; a track only
 * counts on `layer` (or any layer when `layer` is null). `at` is the point
 * to connect to: the pad/via centre, or the nearest point on the track's
 * centreline (so the joint is exactly on it).
 */
export function copperAt(d: Design, netlist: Netlist, p: Point, layer: Layer | null): CopperHit | null {
  for (const { net, pads } of netPads(d, netlist)) {
    for (const pad of pads) if (padContains(pad, p)) return { kind: 'pad', net, at: pad.at };
  }
  const rv = d.pcb.rules.viaDiameter / 2;
  const vi = d.pcb.vias.findIndex((v) => Math.hypot(p.x - v.x, p.y - v.y) <= rv);
  if (vi >= 0) {
    const v = d.pcb.vias[vi]!;
    return { kind: 'via', net: v.net, at: { x: v.x, y: v.y }, index: vi };
  }
  const hw = Math.max(d.pcb.rules.traceWidth / 2, 0.3); // at least 0.3 mm: thin tracks are hard to hit
  for (let ti = d.pcb.traces.length - 1; ti >= 0; ti--) {
    const t = d.pcb.traces[ti]!;
    if (layer && t.layer !== layer) continue;
    for (let i = 1; i < t.points.length; i++) {
      const a = t.points[i - 1]!;
      const b = t.points[i]!;
      if (segDist(p.x, p.y, a.x, a.y, b.x, b.y) <= hw) return { kind: 'trace', net: t.net, at: project(p, a, b), index: ti, layer: t.layer };
    }
  }
  return null;
}

function project(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/** From `a` to `b` with one corner: along the longer direction first (follows the mouse). */
export function lPath(a: Point, b: Point): Point[] {
  if (a.x === b.x || a.y === b.y) return [b];
  const corner = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
  return [corner, b];
}

export function startDraft(hit: CopperHit, activeLayer: Layer): Draft {
  return { net: hit.net, layer: hit.kind === 'trace' ? hit.layer : activeLayer, traces: [], vias: [], points: [hit.at] };
}

/** Fix the L-shaped piece from the last point to `to`. */
export function addCorner(dr: Draft, to: Point): Draft {
  const last = dr.points[dr.points.length - 1]!;
  if (last.x === to.x && last.y === to.y) return dr;
  return { ...dr, points: simplify([...dr.points, ...lPath(last, to)]) };
}

/** Drop a via at `at` (after drawing up to it) and continue on the other layer. */
export function switchLayer(dr: Draft, at: Point): Draft {
  const d1 = addCorner(dr, at);
  const run = d1.points.length >= 2 ? [{ net: d1.net, layer: d1.layer, points: d1.points }] : [];
  const via = d1.vias.some((v) => v.x === at.x && v.y === at.y) ? [] : [{ net: d1.net, x: at.x, y: at.y }];
  return { ...d1, layer: d1.layer === 'top' ? 'bottom' : 'top', traces: [...d1.traces, ...run], vias: [...d1.vias, ...via], points: [at] };
}

/** The draft's copper, plus the rubber-band piece to `cursor` if given (for drawing and live DRC). */
export function draftCopper(dr: Draft, cursor?: Point): { traces: Trace[]; vias: Via[] } {
  const last = dr.points[dr.points.length - 1]!;
  const pts = cursor ? simplify([...dr.points, ...lPath(last, cursor)]) : dr.points;
  const run = pts.length >= 2 ? [{ net: dr.net, layer: dr.layer, points: pts }] : [];
  return { traces: [...dr.traces, ...run], vias: dr.vias };
}

/** Add the draft's copper to the design (one edit). A draft with no copper changes nothing. */
export function commitDraft(d: Design, dr: Draft): Design {
  const { traces, vias } = draftCopper(dr);
  if (!traces.length && !vias.length) return d;
  return { ...d, pcb: { ...d.pcb, traces: [...d.pcb.traces, ...traces], vias: [...d.pcb.vias, ...vias] } };
}

export function deleteCopper(d: Design, hit: { kind: 'trace' | 'via'; index: number }): Design {
  if (hit.kind === 'trace') return { ...d, pcb: { ...d.pcb, traces: d.pcb.traces.filter((_, i) => i !== hit.index) } };
  return { ...d, pcb: { ...d.pcb, vias: d.pcb.vias.filter((_, i) => i !== hit.index) } };
}

/** Drop repeated points and middle points of straight runs. */
function simplify(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const a = out[out.length - 2];
    const b = out[out.length - 1];
    if (b && b.x === p.x && b.y === p.y) continue;
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}
