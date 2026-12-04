/**
 * Validate the PCB part of a project file against its (already validated)
 * schematic.
 *
 * Only STRUCTURE is checked here (types, references, positive numbers). Design
 * choices such as "clearance too small" or "board too big" are shown in the
 * rules/board panels instead: if a later version tightens a limit, older
 * projects must still open (a rejected file would be set aside as damaged).
 */
import { hasFootprint } from '../model/footprints';
import type { Rotation, Schematic } from '../model/types';
import { DEFAULT_ROUTER, type Layer, type Pcb, type Placement, type RouterSettings, type Trace, type Via } from '../pcb/types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (what: string): never => {
  throw new Error(`project pcb: ${what}`);
};
const num = (o: Obj, k: string, where: string): number =>
  typeof o[k] === 'number' && Number.isFinite(o[k]) ? o[k] : fail(`${where} "${k}" must be a finite number`);
const positive = (o: Obj, k: string, where: string): number => {
  const v = num(o, k, where);
  return v > 0 ? v : fail(`${where} "${k}" must be greater than 0`);
};

export function parsePcb(v: unknown, schematic: Schematic): Pcb {
  if (!isObj(v)) return fail('missing');
  if (!isObj(v.board)) fail('"board" is missing');
  if (!isObj(v.rules)) fail('"rules" is missing');
  if (!Array.isArray(v.placements)) fail('"placements" must be an array');
  const b = v.board as Obj;
  const r = v.rules as Obj;
  const board = { width: positive(b, 'width', 'board'), height: positive(b, 'height', 'board') };
  const rules = {
    traceWidth: positive(r, 'traceWidth', 'rules'),
    clearance: positive(r, 'clearance', 'rules'),
    viaDiameter: positive(r, 'viaDiameter', 'rules'),
    viaDrill: positive(r, 'viaDrill', 'rules'),
  };

  const comps = new Map(schematic.components.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const placements = (v.placements as unknown[]).map((p, i): Placement => {
    const where = `placements[${i}]`;
    if (!isObj(p)) return fail(`${where} must be an object`);
    const compId = typeof p.compId === 'string' ? p.compId : fail(`${where} "compId" must be a string`);
    const c = comps.get(compId) ?? fail(`${where} refers to missing component "${compId}"`);
    if (!hasFootprint(c.kind)) fail(`${where}: ${c.ref} has no footprint`);
    if (seen.has(compId)) fail(`${c.ref} is placed twice`);
    seen.add(compId);
    const rot = num(p, 'rot', where);
    if (![0, 1, 2, 3].includes(rot)) fail(`${where} "rot" must be 0, 1, 2 or 3`);
    if (typeof p.frozen !== 'boolean') fail(`${where} "frozen" must be true or false`);
    return { compId, x: num(p, 'x', where), y: num(p, 'y', where), rot: rot as Rotation, frozen: p.frozen as boolean };
  });

  if (!Array.isArray(v.traces)) fail('"traces" must be an array');
  if (!Array.isArray(v.vias)) fail('"vias" must be an array');
  const traces = (v.traces as unknown[]).map((t, i): Trace => {
    const where = `traces[${i}]`;
    if (!isObj(t)) return fail(`${where} must be an object`);
    if (typeof t.net !== 'string') fail(`${where} "net" must be a string`);
    if (t.layer !== 'top' && t.layer !== 'bottom') fail(`${where} "layer" must be "top" or "bottom"`);
    if (!Array.isArray(t.points) || t.points.length < 2) fail(`${where} needs at least 2 points`);
    const points = (t.points as unknown[]).map((q, k) => {
      if (!isObj(q)) return fail(`${where}.points[${k}] must be an object`);
      return { x: num(q, 'x', `${where}.points[${k}]`), y: num(q, 'y', `${where}.points[${k}]`) };
    });
    return { net: t.net as string, layer: t.layer as Layer, points };
  });
  const vias = (v.vias as unknown[]).map((q, i): Via => {
    const where = `vias[${i}]`;
    if (!isObj(q)) return fail(`${where} must be an object`);
    if (typeof q.net !== 'string') fail(`${where} "net" must be a string`);
    return { net: q.net as string, x: num(q, 'x', where), y: num(q, 'y', where) };
  });
  return { board, rules, placements, traces, vias, router: parseRouter(v.router) };
}

/** Router settings: anything missing or out of range falls back to the default (they're preferences, not data). */
function parseRouter(v: unknown): RouterSettings {
  const o = isObj(v) ? v : {};
  const pick = <T extends string>(val: unknown, allowed: readonly T[], dflt: T): T => (allowed.includes(val as T) ? (val as T) : dflt);
  const pen = (val: unknown, dflt: number) => (typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : dflt);
  return {
    algorithm: pick(o.algorithm, ['astar', 'lee', 'pathfinder'] as const, DEFAULT_ROUTER.algorithm),
    order: pick(o.order, ['hpwl-asc', 'hpwl-desc', 'pins-asc'] as const, DEFAULT_ROUTER.order),
    bendPenalty: pen(o.bendPenalty, DEFAULT_ROUTER.bendPenalty),
    viaPenalty: pen(o.viaPenalty, DEFAULT_ROUTER.viaPenalty),
    wrongDirPenalty: pen(o.wrongDirPenalty, DEFAULT_ROUTER.wrongDirPenalty),
  };
}
