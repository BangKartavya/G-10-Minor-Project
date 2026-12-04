/**
 * Pure edit operations on the schematic. Each returns a NEW Schematic and
 * never mutates its input, so undo/redo is just keeping old snapshots.
 */
import { SYMBOLS, pinWorld, rotatePoint } from '../model/symbols';
import type { ComponentKind, Point, Rotation, SchComponent, Schematic, Wire, WireEnd } from '../model/types';

/** Next free reference for a prefix: one above the highest existing number (R1, R2, ... like KiCad annotation). */
export function nextRef(s: Schematic, prefix: string): string {
  let max = 0;
  for (const c of s.components) {
    if (!c.ref.startsWith(prefix)) continue;
    const rest = c.ref.slice(prefix.length);
    if (/^\d+$/.test(rest)) max = Math.max(max, Number(rest));
  }
  return `${prefix}${max + 1}`;
}

export function addComponent(s: Schematic, id: string, kind: ComponentKind, at: Point, rot: Rotation = 0): Schematic {
  const sym = SYMBOLS[kind];
  const comp: SchComponent = { id, kind, ref: nextRef(s, sym.refPrefix), value: sym.defaultValue, x: at.x, y: at.y, rot };
  return { ...s, components: [...s.components, comp] };
}

export type ComponentPatch = Partial<Pick<SchComponent, 'ref' | 'value' | 'x' | 'y' | 'rot'>>;

/** True if applying `patch` to `obj` would change nothing (so no new snapshot / undo step is needed). */
function isNoop<T extends object>(obj: T, patch: Partial<T>): boolean {
  return (Object.keys(patch) as (keyof T)[]).every((k) => JSON.stringify(obj[k]) === JSON.stringify(patch[k]));
}

export function updateComponent(s: Schematic, id: string, patch: ComponentPatch): Schematic {
  const c = s.components.find((x) => x.id === id);
  if (!c || isNoop(c, patch)) return s;
  return { ...s, components: s.components.map((x) => (x.id === id ? { ...x, ...patch } : x)) };
}

export function rotateComponent(s: Schematic, id: string): Schematic {
  const c = s.components.find((x) => x.id === id);
  return c ? updateComponent(s, id, { rot: ((c.rot + 1) % 4) as Rotation }) : s;
}

export function addWire(s: Schematic, wire: Wire): Schematic {
  return { ...s, wires: [...s.wires, wire] };
}

export function updateWire(s: Schematic, id: string, patch: Partial<Omit<Wire, 'id'>>): Schematic {
  const w = s.wires.find((x) => x.id === id);
  if (!w || isNoop(w, patch)) return s;
  return { ...s, wires: s.wires.map((x) => (x.id === id ? { ...x, ...patch } : x)) };
}

/**
 * Delete components and wires. Like KiCad, wires attached to a deleted item
 * are kept and their end becomes a dangling point where the attachment was.
 *
 * @param attachPoint position of a junction on a wire (geometry of the drawn
 *                    path is known to the canvas, not to the model)
 */
export function deleteItems(
  s: Schematic,
  compIds: ReadonlySet<string>,
  wireIds: ReadonlySet<string>,
  attachPoint: (wireId: string, ratio: number) => Point,
): Schematic {
  const byId = new Map(s.components.map((c) => [c.id, c]));
  const detach = (end: WireEnd): WireEnd => {
    if (end.kind === 'pin' && compIds.has(end.compId)) {
      return { kind: 'point', ...pinWorld(byId.get(end.compId)!, end.pinId) };
    }
    if (end.kind === 'wire' && wireIds.has(end.wireId)) {
      return { kind: 'point', ...attachPoint(end.wireId, end.ratio) };
    }
    return end;
  };
  return {
    components: s.components.filter((c) => !compIds.has(c.id)),
    wires: s.wires.filter((w) => !wireIds.has(w.id)).map((w) => ({ ...w, a: detach(w.a), b: detach(w.b) })),
  };
}

/** Axis-aligned bounding box of a placed symbol (rotation-aware). */
export function componentBounds(c: SchComponent): { x: number; y: number; width: number; height: number } {
  const sym = SYMBOLS[c.kind];
  const corner = rotatePoint({ x: sym.width / 2, y: sym.height / 2 }, c.rot);
  const w = Math.abs(corner.x) * 2;
  const h = Math.abs(corner.y) * 2;
  return { x: c.x - w / 2, y: c.y - h / 2, width: w, height: h };
}
