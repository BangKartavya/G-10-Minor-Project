import { describe, expect, it } from 'vitest';
import { autoRoute, emptyAutoStats } from '../src/core/autoRoute';
import { anneal, emptyAnnealStats } from '../src/core/placement/anneal';
import { checkDrc } from '../src/core/pcb/drc';
import { ratsnest } from '../src/core/pcb/ratsnest';
import { syncPlacements } from '../src/core/pcb/sync';
import { DEFAULT_ROUTER, DEFAULT_RULES, defaultPcb, type Design } from '../src/core/pcb/types';
import { Congestion } from '../src/core/routing/congestion';
import { RoutingGrid } from '../src/core/routing/grid';
import { emptyStats, routeBoard } from '../src/core/routing/router';
import { NULL_SINK } from '../src/core/routing/search';
import { buildNetlist } from '../src/core/schematic/netlist';
import { SAMPLES } from '../src/ui/samples';

const run = <T,>(gen: Generator<void, T>): T => {
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
  }
};
const PF = { ...DEFAULT_ROUTER, algorithm: 'pathfinder' as const };
const placed = (name: string, seed: number, board = { width: 50, height: 30 }): Design => {
  const d = syncPlacements({ schematic: SAMPLES.find((s) => s.name === name)!.schematic, pcb: { ...defaultPcb(), board } });
  const p = run(anneal(d, buildNetlist(d.schematic), { seed }, emptyAnnealStats(), () => {}));
  return { ...d, pcb: { ...d.pcb, placements: p.placements } };
};

describe('Congestion (PathFinder costs)', () => {
  const g = new RoutingGrid(20, 20, DEFAULT_RULES);
  const c = g.N / 2 + Math.floor(g.W / 2); // a cell mid-board, layer 0

  it('cost = (base + history) · (1 + pres · occupancy)', () => {
    const cg = new Congestion(g);
    expect(cg.cost(c, c + 1, 2)).toBe(2); // nothing shared yet
    cg.add([c + 1], 1);
    expect(cg.cost(c, c + 1, 2)).toBe(2); // pres = 0: sharing is free in iteration 1
    cg.pres = 0.5;
    expect(cg.cost(c, c + 1, 2)).toBe(3);
    cg.hist[c + 1] = 2;
    expect(cg.cost(c, c + 1, 2)).toBe(6);
  });

  it('a via is priced by the most congested cell around it, on either layer', () => {
    const cg = new Congestion(g);
    cg.pres = 1;
    cg.add([g.N + c + 1], 1); // the neighbour, bottom layer
    expect(cg.cost(c, c + g.N, 9)).toBe(18);
    expect(cg.cost(c - 5 * g.W, c - 5 * g.W + g.N, 9)).toBe(9); // far away: untouched
  });

  it('footprint: path cells once each, plus the room a via takes on both layers', () => {
    const cg = new Congestion(g);
    expect(cg.footprint([[c, c + 1, c + 2], [c + 2, c + 1]]).sort()).toEqual([c, c + 1, c + 2]);
    const viaFoot = cg.footprint([[c, c + g.N]]);
    expect(viaFoot).toContain(c + 1);
    expect(viaFoot).toContain(c + 1 + g.N);
    expect(viaFoot.length).toBeGreaterThan(2);
  });

  it('history grows only on overused cells, by the number of extra nets', () => {
    const cg = new Congestion(g);
    cg.add([c, c + 1], 1);
    cg.add([c + 1], 1);
    cg.add([c + 1], 1);
    expect(cg.overused()).toBe(1);
    cg.addHistory(1);
    expect(cg.hist[c]).toBe(0);
    expect(cg.hist[c + 1]).toBe(2);
  });
});

describe('PathFinder negotiated-congestion routing', () => {
  it.each(['Series LED', 'Bridge rectifier', 'Astable LED flasher'])('%s: fully routed, no shared cells left, DRC clean', (name) => {
    const d = placed(name, 1);
    const n = buildNetlist(d.schematic);
    const r = run(routeBoard(d, n, PF, NULL_SINK));
    const done = { ...d, pcb: { ...d.pcb, traces: r.traces, vias: r.vias } };
    expect(r.unrouted).toEqual([]);
    expect(r.stats.overused).toBe(0);
    expect(ratsnest(done, n)).toEqual([]);
    expect(checkDrc(done, n).violations).toEqual([]);
  });

  it('negotiates: nets first overlap, then shared cells get dearer until none are left', () => {
    const d = placed('Astable LED flasher', 1);
    const n = buildNetlist(d.schematic);
    // Watch `overused` at the end of each iteration.
    const overusedPerIter: number[] = [];
    const live = emptyStats();
    const gen = routeBoard(d, n, PF, NULL_SINK, live);
    let it = 0;
    for (let r = gen.next(); !r.done; r = gen.next()) {
      if (live.iterations !== it) {
        if (it > 0) overusedPerIter.push(live.overused);
        it = live.iterations;
      }
    }
    expect(live.iterations).toBeGreaterThan(1);
    expect(overusedPerIter[0]).toBeGreaterThan(0); // iteration 1: everyone took their best path, overlapping
    expect(live.overused).toBe(0);
  });

  it('is deterministic', () => {
    const d = placed('Bridge rectifier', 3, { width: 40, height: 25 });
    const n = buildNetlist(d.schematic);
    expect(run(routeBoard(d, n, PF, NULL_SINK))).toEqual(run(routeBoard(d, n, PF, NULL_SINK)));
  });

  it('works inside one-click Auto Route', () => {
    const d = syncPlacements({ schematic: SAMPLES.find((s) => s.name === 'Astable LED flasher')!.schematic, pcb: defaultPcb() });
    const n = buildNetlist(d.schematic);
    const r = run(autoRoute(d, n, PF, 2, emptyAutoStats(), { sink: NULL_SINK, onParts() {}, onCopper() {} }));
    const done = { ...d, pcb: { ...d.pcb, placements: r.placements, traces: r.traces, vias: r.vias } };
    expect(r.unrouted).toEqual([]);
    expect(checkDrc(done, n)).toEqual({ violations: [], unrouted: 0 });
  });
});
