/**
 * Netlist generation with Union-Find.
 *
 * Elements (one integer index each):
 *   - every component pin
 *   - every wire (a wire is one conductor: all its points are the same node)
 *   - one "global net" node per distinct ground-symbol value ("GND", "AGND", ...)
 *
 * Unions (= "is electrically connected to"):
 *   - each wire with whatever its two ends are attached to
 *     (a pin, or another wire for a junction; a dangling end joins nothing)
 *   - each Ground symbol's pin with the global node for its value, so all
 *     ground symbols with the same value are one net anywhere on the sheet,
 *     exactly like KiCad power symbols (the value IS the net name)
 *
 * Each resulting set that contains at least one pin is a net.
 * Cost: O((P + W) · α(P + W)), i.e. effectively linear.
 */
import { UnionFind } from '../ds/unionFind';
import { SYMBOLS } from '../model/symbols';
import type { SchComponent, Schematic } from '../model/types';

export interface PinRef {
  compId: string;
  pinId: string;
}

export interface Net {
  /**
   * Unique, readable name: a ground symbol's value (e.g. "GND"), or
   * KiCad-style "Net-(R1-2)" after its first pin. Duplicate designators can
   * make two nets want the same name; the later one gets a "#2" suffix.
   */
  name: string;
  isGround: boolean;
  pins: PinRef[];
  wireIds: string[];
}

export interface Netlist {
  nets: Net[];
  /** "compId:pinId" -> index into nets */
  netOfPin: Map<string, number>;
}

export const pinKey = (p: PinRef): string => `${p.compId}:${p.pinId}`;

/** The net a ground symbol puts its pin on. An empty value still means ground. */
export const groundNetName = (c: SchComponent): string => c.value.trim() || 'GND';

export function buildNetlist(s: Schematic): Netlist {
  // 1. Number every element.
  const pins: PinRef[] = [];
  const pinIndex = new Map<string, number>();
  for (const c of s.components) {
    for (const p of SYMBOLS[c.kind].pins) {
      pinIndex.set(pinKey({ compId: c.id, pinId: p.id }), pins.length);
      pins.push({ compId: c.id, pinId: p.id });
    }
  }
  const wireIndex = new Map<string, number>();
  s.wires.forEach((w, i) => wireIndex.set(w.id, pins.length + i));
  const globalIndex = new Map<string, number>(); // ground value -> element index
  for (const c of s.components) {
    if (c.kind === 'ground' && !globalIndex.has(groundNetName(c))) {
      globalIndex.set(groundNetName(c), pins.length + s.wires.length + globalIndex.size);
    }
  }
  const uf = new UnionFind(pins.length + s.wires.length + globalIndex.size);

  // 2. Union everything that is connected.
  for (const w of s.wires) {
    const wi = wireIndex.get(w.id)!;
    for (const end of [w.a, w.b]) {
      const other =
        end.kind === 'pin' ? pinIndex.get(pinKey(end)) : end.kind === 'wire' ? wireIndex.get(end.wireId) : undefined;
      // A reference to something that doesn't exist is a corrupt document, not a quiet "no connection".
      if (end.kind !== 'point' && other === undefined) throw new Error(`wire ${w.id} is attached to a missing item`);
      if (other !== undefined) uf.union(wi, other);
    }
  }
  for (const c of s.components) {
    if (c.kind !== 'ground') continue;
    for (const p of SYMBOLS.ground.pins) uf.union(pinIndex.get(pinKey({ compId: c.id, pinId: p.id }))!, globalIndex.get(groundNetName(c))!);
  }

  // 3. Collect sets that contain at least one pin.
  const byRoot = new Map<number, Net>();
  pins.forEach((p, i) => {
    const r = uf.find(i);
    let net = byRoot.get(r);
    if (!net) byRoot.set(r, (net = { name: '', isGround: false, pins: [], wireIds: [] }));
    net.pins.push(p);
  });
  for (const w of s.wires) byRoot.get(uf.find(wireIndex.get(w.id)!))?.wireIds.push(w.id);

  // 4. Name nets deterministically (independent of drawing order).
  const compOf = new Map(s.components.map((c) => [c.id, c]));
  const label = (p: PinRef) => `${compOf.get(p.compId)!.ref}-${p.pinId}`;
  const nets = [...byRoot.values()];
  for (const net of nets) {
    // A ground symbol's value names its net. Two different values joined by a
    // wire are still one net; take the alphabetically first name.
    const globals = net.pins.flatMap((p) => {
      const c = compOf.get(p.compId)!;
      return c.kind === 'ground' ? [groundNetName(c)] : [];
    });
    if (globals.length > 0) {
      net.isGround = true;
      net.name = globals.sort(naturalCompare)[0]!;
      continue;
    }
    // Every ground-symbol pin is on a global net (handled above), so this net has only real pins.
    net.name = `Net-(${net.pins.map(label).sort(naturalCompare)[0]!})`;
  }
  nets.sort((a, b) => (a.isGround !== b.isGround ? (a.isGround ? -1 : 1) : naturalCompare(a.name, b.name)));

  // 5. Make names unique (duplicate refs, which ERC reports, could collide).
  const used = new Map<string, number>();
  for (const net of nets) {
    const n = (used.get(net.name) ?? 0) + 1;
    used.set(net.name, n);
    if (n > 1) net.name = `${net.name}#${n}`;
  }

  const netOfPin = new Map<string, number>();
  nets.forEach((n, i) => n.pins.forEach((p) => netOfPin.set(pinKey(p), i)));
  return { nets, netOfPin };
}

/** "R2" < "R10" (numbers compared by value), like KiCad's ordering. */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}
