/**
 * Design rule check: pure geometry on the finished copper, independent of
 * the routing grid (so it also checks hand-drawn tracks, moved parts and
 * loaded files, and double-checks the router).
 *
 * Copper items: track segments (one layer, width w), vias and through-hole
 * pads (both layers; round, or square for pad 1). For every pair of items of
 * DIFFERENT nets that share a layer, the edge-to-edge gap must be ≥ clearance:
 *
 *   gap = distance between the copper shapes
 *   gap < 0          → short (the copper overlaps)
 *   0 ≤ gap < c      → clearance violation
 *
 * Copper must also stay `clearance` inside the board edge. Unrouted
 * connections are counted separately (they're work left, not an error).
 *
 * ponytail: all pairs, O(n²) in copper items; a uniform-grid bucket if
 * boards ever have thousands of segments.
 */
import type { Point } from '../model/types';
import type { Netlist } from '../schematic/netlist';
import { segSegDist, segSquareDist } from '../routing/grid';
import { netPads, ratsnest } from './ratsnest';
import type { Design, Layer, Trace, Via } from './types';

export type DrcKind = 'short' | 'clearance' | 'edge';
export type ItemKind = 'pad' | 'track' | 'via';

export interface DrcViolation {
  kind: DrcKind;
  message: string;
  /** Where to put the marker (mm). */
  at: Point;
  nets: string[];
  /** The kinds of copper involved (one for an edge violation). */
  between: ItemKind[];
}

export interface DrcReport {
  violations: DrcViolation[];
  /** Connections still shown as airwires. */
  unrouted: number;
}

/** A piece of copper: a segment a–b (a point when a = b) of half-width `hw` on some layers. */
interface Item {
  kind: ItemKind;
  net: string;
  layers: readonly Layer[];
  a: Point;
  b: Point;
  /** Half the track width, the radius, or half the side of a square pad. */
  hw: number;
  square: boolean;
  label: string;
  /** Part of the copper being checked incrementally (see `added`). */
  added: boolean;
}

const BOTH: readonly Layer[] = ['top', 'bottom'];
const TOL = 1e-6; // mm: router output is rounded to 1e-4 and sits exactly at the limit

/**
 * Edge-to-edge gap between two copper items (negative = overlap). A square
 * pad is an axis-aligned box; tracks are horizontal/vertical, so the
 * box–segment distance is exact (segSquareDist). Square vs. square: the
 * Minkowski sum of two squares is a square of the summed half-sides.
 */
function gap(s: Item, t: Item): number {
  if (t.square && !s.square) return gap(t, s);
  if (s.square && t.square) {
    const g = segSquareDist(s.a.x, s.a.y, s.hw + t.hw, t.a.x, t.a.y, t.a.x, t.a.y);
    return g > 0 ? g : -1; // 0 = boxes touch or overlap: only the sign matters for a short
  }
  if (s.square) return segSquareDist(s.a.x, s.a.y, s.hw, t.a.x, t.a.y, t.b.x, t.b.y) - t.hw;
  return segSegDist(s.a, s.b, t.a, t.b) - s.hw - t.hw;
}

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const fmt = (n: number) => n.toFixed(2);

/**
 * @param added  check only these extra tracks/vias against the design (and each other): the live
 *               check while a track is being drawn. The design's own violations aren't repeated
 *               and `unrouted` is 0.
 */
export function checkDrc(d: Design, netlist: Netlist, added?: { traces: readonly Trace[]; vias: readonly Via[] }): DrcReport {
  const { rules, board } = d.pcb;
  const c = rules.clearance;
  const items: Item[] = [];
  const refOf = new Map(d.schematic.components.map((x) => [x.id, x.ref]));
  for (const { net, pads } of netPads(d, netlist)) {
    for (const p of pads) {
      items.push({ kind: 'pad', net, layers: BOTH, a: p.at, b: p.at, hw: p.r, square: p.square, label: `pad ${refOf.get(p.compId)}-${p.pad}`, added: false });
    }
  }
  const addCopper = (traces: readonly Trace[], vias: readonly Via[], isAdded: boolean) => {
    for (const t of traces) {
      for (let i = 1; i < t.points.length; i++) {
        items.push({ kind: 'track', net: t.net, layers: [t.layer], a: t.points[i - 1]!, b: t.points[i]!, hw: rules.traceWidth / 2, square: false, label: 'track', added: isAdded });
      }
    }
    for (const v of vias) items.push({ kind: 'via', net: v.net, layers: BOTH, a: v, b: v, hw: rules.viaDiameter / 2, square: false, label: 'via', added: isAdded });
  };
  addCopper(d.pcb.traces, d.pcb.vias, false);
  if (added) addCopper(added.traces, added.vias, true);
  const relevant = (s: Item, t?: Item) => !added || s.added || !!t?.added;

  const violations: DrcViolation[] = [];
  for (let i = 0; i < items.length; i++) {
    const s = items[i]!;
    for (let j = i + 1; j < items.length; j++) {
      const t = items[j]!;
      if (s.net === t.net || !relevant(s, t) || !s.layers.some((l) => t.layers.includes(l))) continue;
      const g = gap(s, t);
      if (g >= c - TOL) continue;
      const short = g < -TOL;
      violations.push({
        kind: short ? 'short' : 'clearance',
        message: short
          ? `Short: ${s.label} of ${s.net} touches ${t.label} of ${t.net}`
          : `Clearance ${fmt(Math.max(0, g))} mm < ${fmt(c)} mm: ${s.label} of ${s.net} and ${t.label} of ${t.net}`,
        at: closestMidpoint(s, t),
        nets: [s.net, t.net],
        between: [s.kind, t.kind],
      });
    }
  }

  // Board edge: only tracks and vias (parts off the board are the board check's job).
  for (const s of items) {
    if (s.kind === 'pad' || !relevant(s)) continue;
    const m = s.hw + c - TOL;
    const out = [s.a, s.b].find((p) => p.x < m || p.y < m || p.x > board.width - m || p.y > board.height - m);
    if (out) violations.push({ kind: 'edge', message: `${s.label} of ${s.net} is closer than ${fmt(c)} mm to the board edge`, at: out, nets: [s.net], between: [s.kind] });
  }

  return { violations, unrouted: added ? 0 : ratsnest(d, netlist).length };
}

/** A marker spot between two items: the midpoint of their nearest endpoints (good enough to click on). */
function closestMidpoint(s: Item, t: Item): Point {
  let best = { d: Infinity, p: mid(s.a, t.a) };
  for (const p of [s.a, s.b, mid(s.a, s.b)]) {
    for (const q of [t.a, t.b, mid(t.a, t.b)]) {
      const dd = Math.hypot(p.x - q.x, p.y - q.y);
      if (dd < best.d) best = { d: dd, p: mid(p, q) };
    }
  }
  return best.p;
}
