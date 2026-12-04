import { describe, expect, it } from 'vitest';
import { autoRoute, emptyAutoStats, type AutoResult } from '../src/core/autoRoute';
import { checkDrc } from '../src/core/pcb/drc';
import { checkBoard } from '../src/core/pcb/boardCheck';
import { ratsnest } from '../src/core/pcb/ratsnest';
import { setFrozen, movePlacements } from '../src/core/pcb/edit';
import { syncPlacements } from '../src/core/pcb/sync';
import { DEFAULT_ROUTER, defaultPcb, type Design, type DesignRules } from '../src/core/pcb/types';
import { routeBoard } from '../src/core/routing/router';
import { NULL_SINK } from '../src/core/routing/search';
import { buildNetlist } from '../src/core/schematic/netlist';
import { SAMPLES } from '../src/ui/samples';

function run<T>(gen: Generator<void, T>): T {
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
  }
}
const design = (name: string, board = { width: 50, height: 30 }, rules?: DesignRules): Design =>
  syncPlacements({ schematic: SAMPLES.find((s) => s.name === name)!.schematic, pcb: { ...defaultPcb(), board, ...(rules ? { rules } : {}) } });
const auto = (d: Design, seed = 1): AutoResult =>
  run(autoRoute(d, buildNetlist(d.schematic), DEFAULT_ROUTER, seed, emptyAutoStats(), { sink: NULL_SINK, onParts() {}, onCopper() {} }));
const applied = (d: Design, r: AutoResult): Design => ({ ...d, pcb: { ...d.pcb, placements: r.placements, traces: r.traces, vias: r.vias } });
const COARSE: DesignRules = { traceWidth: 0.8, clearance: 0.6, viaDiameter: 1.6, viaDrill: 0.6 };

describe('one-click Auto Route (place + route)', () => {
  it.each(['Series LED', 'Bridge rectifier', 'Astable LED flasher'])('%s: everything placed on the board, routed, DRC clean, first attempt', (name) => {
    const d = design(name);
    const n = buildNetlist(d.schematic);
    const r = auto(d);
    const done = applied(d, r);
    expect(r.unrouted).toEqual([]);
    expect(r.attempts).toBe(1);
    expect(checkBoard(done)).toEqual([]);
    expect(ratsnest(done, n)).toEqual([]);
    expect(checkDrc(done, n)).toEqual({ violations: [], unrouted: 0 });
  });

  // Regression: the router joined these through mid-track copper the connection check didn't see.
  it.each([[50, 40, 1], [50, 30, 5], [50, 50, 4]])('Astable LED flasher %ix%i seed %i: "fully routed" agrees with the ratsnest', (width, height, seed) => {
    const d = design('Astable LED flasher', { width, height });
    const n = buildNetlist(d.schematic);
    const r = auto(d, seed);
    expect(r.unrouted).toEqual([]);
    expect(ratsnest(applied(d, r), n)).toEqual([]);
  });

  it('is reproducible for a seed', () => {
    const d = design('Bridge rectifier');
    expect(auto(d, 9)).toEqual(auto(d, 9));
  });

  it('clears old tracks: they are replaced by the new routing', () => {
    const d0 = design('Series LED');
    const d = { ...d0, pcb: { ...d0.pcb, traces: [{ net: 'X', layer: 'top' as const, points: [{ x: 1, y: 1 }, { x: 40, y: 1 }] }] } };
    const r = auto(d);
    expect(r.traces.some((t) => t.net === 'X')).toBe(false);
    expect(r.unrouted).toEqual([]);
  });

  it('retries with a new seed and more room when the first attempt leaves nets unrouted', () => {
    const r = auto(design('Bridge rectifier', { width: 30, height: 22 }, COARSE), 3);
    expect(r.attempts).toBe(2);
    expect(r.kept).toBe(2);
    expect(r.unrouted).toEqual([]);
  });

  it('keeps the first attempt when the retry is worse, and reports what is unrouted', () => {
    const r = auto(design('Bridge rectifier', { width: 30, height: 22 }, COARSE), 7);
    expect(r.attempts).toBe(2);
    expect(r.kept).toBe(1);
    expect(r.unrouted.length).toBeGreaterThan(0);
    expect(r.unrouted.every((u) => u.blocked && u.reason.length > 0)).toBe(true);
  });

  it('does not retry when the rules, not other nets, are the problem', () => {
    const r = auto(design('Bridge rectifier', { width: 32, height: 20 }, { ...COARSE, traceWidth: 1, clearance: 0.8 }), 1);
    expect(r.unrouted.length).toBeGreaterThan(0);
    expect(r.unrouted.some((u) => u.blocked)).toBe(false);
    expect(r.attempts).toBe(1);
  });

  it('keeps frozen parts where they are', () => {
    let d = design('Bridge rectifier');
    const id = d.schematic.components.find((c) => c.ref === 'C1')!.id;
    d = setFrozen(movePlacements(d, [{ compId: id, x: 40.64, y: 15.24 }]), new Set([id]), true);
    const r = auto(d);
    expect(r.placements.find((p) => p.compId === id)).toEqual(d.pcb.placements.find((p) => p.compId === id));
  });

  it('refuses to start when placement is impossible', () => {
    expect(() => auto(design('Bridge rectifier', { width: 10, height: 10 }))).toThrow(/too small|need/);
  });
});

describe('Route only (keeps existing tracks)', () => {
  it('routes just the missing connections around a kept track, and the board ends up complete and clean', () => {
    const d0 = design('Series LED');
    const r0 = auto(d0);
    const placed = applied(d0, r0);
    const n = buildNetlist(placed.schematic);
    // Keep one net's tracks, drop the rest, then Route only.
    const keepNet = placed.pcb.traces[0]!.net;
    const kept = { traces: placed.pcb.traces.filter((t) => t.net === keepNet), vias: placed.pcb.vias.filter((v) => v.net === keepNet) };
    const partial = { ...placed, pcb: { ...placed.pcb, ...kept } };
    const r = run(routeBoard(partial, n, DEFAULT_ROUTER, NULL_SINK, undefined, undefined, kept));
    expect(r.traces.some((t) => t.net === keepNet)).toBe(false); // already connected: nothing new for it
    const done = { ...partial, pcb: { ...partial.pcb, traces: [...kept.traces, ...r.traces], vias: [...kept.vias, ...r.vias] } };
    expect(ratsnest(done, n)).toEqual([]);
    expect(checkDrc(done, n).violations).toEqual([]);
  });

  it('other nets route around a kept track instead of through it', () => {
    const d0 = design('Series LED');
    const placed = applied(d0, auto(d0));
    const n = buildNetlist(placed.schematic);
    // A long kept track of one net across the middle of the board, on both layers' worth of space? One layer: the others must avoid it there.
    const net = n.nets[0]!.name;
    const wall = { traces: [{ net, layer: 'top' as const, points: [{ x: 2, y: 15 }, { x: 48, y: 15 }] }], vias: [] };
    const r = run(routeBoard({ ...placed, pcb: { ...placed.pcb, ...wall } }, n, DEFAULT_ROUTER, NULL_SINK, undefined, undefined, wall));
    const done = { ...placed, pcb: { ...placed.pcb, traces: [...wall.traces, ...r.traces], vias: r.vias } };
    expect(checkDrc(done, n).violations.filter((v) => v.between.includes('track') && v.nets.includes(net) && !v.between.includes('pad'))).toEqual([]);
  });
});
