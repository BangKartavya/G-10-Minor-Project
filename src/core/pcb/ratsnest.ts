/**
 * Pads grouped by net, and the ratsnest (airwires) between them.
 *
 * For each net, the airwires are the edges of a minimum spanning tree over
 * its pads (Prim, from core/graph/mst.ts) with straight-line distance: the
 * shortest set of connections that still joins every pad, which is what a
 * PCB designer needs to see. Cost: O(V²) per net.
 */
import { primMST } from '../graph/mst';
import type { Point } from '../model/types';
import type { Netlist } from '../schematic/netlist';
import { padIslands } from './connectivity';
import { footprintOf, padWorld } from './geometry';
import type { Design } from './types';

export interface NetPad {
  compId: string;
  pad: string; // pad number
  at: Point;
  r: number; // copper radius, or half the side of a square pad
  /** Pad 1 is square (KiCad convention); others are round. */
  square: boolean;
}

/** Is point q on the pad's copper (within `eps`)? Square pads are axis-aligned at any 90° rotation. */
export function padContains(p: NetPad, q: Point, eps = 0): boolean {
  const dx = Math.abs(q.x - p.at.x);
  const dy = Math.abs(q.y - p.at.y);
  return p.square ? dx <= p.r + eps && dy <= p.r + eps : Math.hypot(dx, dy) <= p.r + eps;
}

export interface Airwire {
  net: string;
  from: Point;
  to: Point;
}

/** The pads of every net that has a placed footprint (ground symbols have no pads). */
export function netPads(d: Design, n: Netlist): { net: string; pads: NetPad[] }[] {
  const comps = new Map(d.schematic.components.map((c) => [c.id, c]));
  const places = new Map(d.pcb.placements.map((p) => [p.compId, p]));
  return n.nets.map((net) => ({
    net: net.name,
    pads: net.pins.flatMap((pin) => {
      const c = comps.get(pin.compId)!;
      const place = places.get(pin.compId);
      if (c.kind === 'ground' || !place) return [];
      const fp = footprintOf(c.kind);
      const num = fp.pinToPad[pin.pinId];
      const pad = fp.pads.find((p) => p.num === num);
      if (!pad) throw new Error(`${c.ref}: pin ${pin.pinId} has no pad in ${fp.name}`);
      return [{ compId: c.id, pad: pad.num, at: padWorld(place, pad), r: pad.dia / 2, square: pad.num === '1' }];
    }),
  }));
}

/**
 * Airwires that are still needed: pads already joined by copper form one
 * island (see connectivity.ts); the MST runs over ISLANDS, with the distance
 * between two islands = their closest pair of pads. A fully routed net has
 * one island and therefore no airwires.
 */
export function ratsnest(d: Design, n: Netlist): Airwire[] {
  return netPads(d, n).flatMap(({ net, pads }) => {
    const islandOf = padIslands(
      pads,
      d.pcb.traces.filter((t) => t.net === net),
      d.pcb.vias.filter((v) => v.net === net),
    );
    const islands = [...new Set(islandOf)].map((root) => pads.filter((_, i) => islandOf[i] === root));
    if (islands.length < 2) return [];
    const closest = (a: NetPad[], b: NetPad[]) => {
      let best = { d: Infinity, from: a[0]!.at, to: b[0]!.at };
      for (const p of a) for (const q of b) {
        const dd = Math.hypot(p.at.x - q.at.x, p.at.y - q.at.y);
        if (dd < best.d) best = { d: dd, from: p.at, to: q.at };
      }
      return best;
    };
    return primMST(islands.length, (i, j) => closest(islands[i]!, islands[j]!).d).edges.map((e) => {
      const c = closest(islands[e.a]!, islands[e.b]!);
      return { net, from: c.from, to: c.to };
    });
  });
}
