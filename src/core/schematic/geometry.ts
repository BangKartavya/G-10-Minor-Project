/**
 * Where wires actually are, computed from the model alone (no canvas):
 * a wire end on a pin is at the pin, a junction is at a ratio along its
 * parent wire, a dangling end is where it was left.
 */
import { pinWorld } from '../model/symbols';
import type { Point, Schematic, Wire, WireEnd } from '../model/types';
import { orthogonalize, pointAtRatio } from './wireGeometry';
import { updateWire } from './edit';

const round = (v: number) => Math.round(v * 100) / 100;

/** Position of a wire end. `seen` guards against (malformed) junction cycles. */
export function endPosition(s: Schematic, e: WireEnd, seen: ReadonlySet<string> = new Set()): Point {
  switch (e.kind) {
    case 'point':
      return { x: e.x, y: e.y };
    case 'pin': {
      const comp = s.components.find((c) => c.id === e.compId);
      if (!comp) throw new Error(`wire attached to missing component ${e.compId}`);
      return pinWorld(comp, e.pinId);
    }
    case 'wire': {
      if (seen.has(e.wireId)) throw new Error(`junction cycle through wire ${e.wireId}`);
      const p = pointAtRatio(wirePoints(s, e.wireId, new Set([...seen, e.wireId])), e.ratio);
      return { x: round(p.x), y: round(p.y) };
    }
  }
}

/** Full polyline of a wire: start, bends, end. */
export function wirePoints(s: Schematic, wireId: string, seen: ReadonlySet<string> = new Set([wireId])): Point[] {
  const w = s.wires.find((x) => x.id === wireId);
  if (!w) throw new Error(`missing wire ${wireId}`);
  return [endPosition(s, w.a, seen), ...w.vertices, endPosition(s, w.b, seen)];
}

/**
 * After parts moved/rotated or wires were reshaped, put corners back so every
 * affected wire stays horizontal/vertical (like KiCad's drag).
 *
 * Affected = wires on a pin of a moved part, the reshaped wires, and then,
 * transitively, every wire with a junction on an affected wire (its junction
 * point slid along the parent). Parents are handled before children, so each
 * child is squared against its parent's NEW shape.
 */
export function resquare(s: Schematic, movedComps: ReadonlySet<string>, reshapedWires: ReadonlySet<string> = new Set()): Schematic {
  const touches = (w: Wire, ids: ReadonlySet<string>) =>
    [w.a, w.b].some((e) => (e.kind === 'pin' && movedComps.has(e.compId)) || (e.kind === 'wire' && ids.has(e.wireId)));

  // Breadth-first over "is attached to" so parents come first.
  const order: string[] = [];
  const done = new Set<string>(reshapedWires);
  let frontier = new Set<string>(reshapedWires);
  order.push(...reshapedWires);
  for (const w of s.wires) {
    if (!done.has(w.id) && touches(w, new Set())) {
      done.add(w.id);
      order.push(w.id);
      frontier.add(w.id);
    }
  }
  while (frontier.size > 0) {
    const next = new Set<string>();
    for (const w of s.wires) {
      if (!done.has(w.id) && touches(w, frontier)) {
        done.add(w.id);
        order.push(w.id);
        next.add(w.id);
      }
    }
    frontier = next;
  }

  return order.reduce((acc, id) => {
    const w = acc.wires.find((x) => x.id === id);
    if (!w) return acc;
    return updateWire(acc, id, { vertices: orthogonalize(endPosition(acc, w.a), w.vertices, endPosition(acc, w.b)) });
  }, s);
}
