/**
 * Validate untrusted JSON (sample files now, imported projects in M3) into a
 * Schematic. Throws an Error naming the first problem found; never returns a
 * half-valid document that could crash the editor or the netlist later.
 */
import { SYMBOLS } from '../model/symbols';
import type { ComponentKind, Point, Rotation, SchComponent, Schematic, Wire, WireEnd } from '../model/types';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (where: string, what: string): never => {
  throw new Error(`${where}: ${what}`);
};
const num = (o: Obj, k: string, where: string): number =>
  typeof o[k] === 'number' && Number.isFinite(o[k]) ? o[k] : fail(where, `"${k}" must be a finite number`);
const str = (o: Obj, k: string, where: string): string =>
  typeof o[k] === 'string' ? o[k] : fail(where, `"${k}" must be a string`);
const nonEmpty = (o: Obj, k: string, where: string): string => str(o, k, where) || fail(where, `"${k}" must not be empty`);

function parseComponent(v: unknown, where: string): SchComponent {
  if (!isObj(v)) return fail(where, 'must be an object');
  const kind = str(v, 'kind', where);
  if (!(kind in SYMBOLS)) fail(where, `unknown component kind "${kind}"`);
  const rot = num(v, 'rot', where);
  if (![0, 1, 2, 3].includes(rot)) fail(where, '"rot" must be 0, 1, 2 or 3');
  return {
    id: nonEmpty(v, 'id', where),
    kind: kind as ComponentKind,
    ref: nonEmpty(v, 'ref', where),
    value: str(v, 'value', where),
    x: num(v, 'x', where),
    y: num(v, 'y', where),
    rot: rot as Rotation,
  };
}

function parseEnd(v: unknown, where: string): WireEnd {
  if (!isObj(v)) return fail(where, 'must be an object');
  switch (v.kind) {
    case 'pin':
      return { kind: 'pin', compId: nonEmpty(v, 'compId', where), pinId: nonEmpty(v, 'pinId', where) };
    case 'wire': {
      const ratio = num(v, 'ratio', where);
      if (ratio < 0 || ratio > 1) fail(where, '"ratio" must be between 0 and 1');
      return { kind: 'wire', wireId: nonEmpty(v, 'wireId', where), ratio };
    }
    case 'point':
      return { kind: 'point', x: num(v, 'x', where), y: num(v, 'y', where) };
    default:
      return fail(where, '"kind" must be "pin", "wire" or "point"');
  }
}

function parseWire(v: unknown, where: string): Wire {
  if (!isObj(v)) return fail(where, 'must be an object');
  if (!Array.isArray(v.vertices)) fail(where, '"vertices" must be an array');
  const vertices = (v.vertices as unknown[]).map((p, i): Point => {
    if (!isObj(p)) return fail(`${where}.vertices[${i}]`, 'must be an object');
    return { x: num(p, 'x', `${where}.vertices[${i}]`), y: num(p, 'y', `${where}.vertices[${i}]`) };
  });
  return { id: nonEmpty(v, 'id', where), a: parseEnd(v.a, `${where}.a`), b: parseEnd(v.b, `${where}.b`), vertices };
}

export function parseSchematic(v: unknown, where = 'schematic'): Schematic {
  if (!isObj(v)) return fail(where, 'must be an object');
  if (!Array.isArray(v.components) || !Array.isArray(v.wires)) fail(where, 'needs "components" and "wires" arrays');
  const components = (v.components as unknown[]).map((c, i) => parseComponent(c, `${where}.components[${i}]`));
  const wires = (v.wires as unknown[]).map((w, i) => parseWire(w, `${where}.wires[${i}]`));

  // Cross-references: ids unique, every attachment points at something real, no wire on itself.
  const ids = new Set<string>();
  for (const item of [...components, ...wires]) {
    if (ids.has(item.id)) fail(where, `duplicate id "${item.id}"`);
    ids.add(item.id);
  }
  const comps = new Map(components.map((c) => [c.id, c]));
  const wireIds = new Set(wires.map((w) => w.id));
  for (const w of wires) {
    for (const e of [w.a, w.b]) {
      if (e.kind === 'pin') {
        const c = comps.get(e.compId) ?? fail(`wire ${w.id}`, `attached to missing component "${e.compId}"`);
        if (!SYMBOLS[c.kind].pins.some((p) => p.id === e.pinId)) fail(`wire ${w.id}`, `${c.ref} has no pin "${e.pinId}"`);
      } else if (e.kind === 'wire') {
        if (!wireIds.has(e.wireId)) fail(`wire ${w.id}`, `attached to missing wire "${e.wireId}"`);
        if (e.wireId === w.id) fail(`wire ${w.id}`, 'is attached to itself');
      }
    }
  }
  assertNoJunctionCycle(wires);
  return { components, wires };
}

/** Junction attachments must form a forest (A on B on A has no defined position). DFS with colours. */
function assertNoJunctionCycle(wires: Wire[]): void {
  const parents = new Map(wires.map((w) => [w.id, [w.a, w.b].flatMap((e) => (e.kind === 'wire' ? [e.wireId] : []))]));
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string): void => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') fail(`wire ${id}`, 'junction attachments form a cycle');
    state.set(id, 'visiting');
    for (const p of parents.get(id) ?? []) visit(p);
    state.set(id, 'done');
  };
  for (const w of wires) visit(w.id);
}
