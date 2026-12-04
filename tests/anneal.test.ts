import { describe, expect, it } from 'vitest';
import { anneal, Annealer, placementProblems } from '../src/core/placement/anneal';
import { checkBoard } from '../src/core/pcb/boardCheck';
import { movePlacements, setBoard, setFrozen } from '../src/core/pcb/edit';
import { courtyardRect, footprintOf, insideBoard, overlapArea } from '../src/core/pcb/geometry';
import { syncPlacements } from '../src/core/pcb/sync';
import { DEFAULT_ROUTER, defaultPcb, type Design } from '../src/core/pcb/types';
import { routeBoard } from '../src/core/routing/router';
import { NULL_SINK } from '../src/core/routing/search';
import { buildNetlist } from '../src/core/schematic/netlist';
import { mulberry32 } from '../src/core/util/prng';
import { SAMPLES } from '../src/ui/samples';

function run<T>(gen: Generator<void, T>): T {
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
  }
}
const sample = (name: string): Design => syncPlacements({ schematic: SAMPLES.find((s) => s.name === name)!.schematic, pcb: defaultPcb() });
const idOf = (d: Design, ref: string) => d.schematic.components.find((c) => c.ref === ref)!.id;
const rects = (d: Design) => d.pcb.placements.map((p) => courtyardRect(p, footprintOf(d.schematic.components.find((c) => c.id === p.compId)!.kind)));

describe('simulated annealing placement', () => {
  it('incremental HPWL and overlap always equal a full recompute', () => {
    const d = sample('Bridge rectifier');
    const s = new Annealer(d, buildNetlist(d.schematic), { inflate: 0, overlapWeight: 10 });
    s.initialPlacement();
    const rng = mulberry32(7);
    for (let k = 0; k < 2000; k++) {
      const mv = s.move(rng, 10);
      if (rng.next() < 0.5) mv.undo();
      if (k % 97 === 0) {
        const [h, o] = [s.hpwl, s.overlap];
        const full = s.fullCost();
        expect(h).toBeCloseTo(full.hpwl, 6);
        expect(o).toBeCloseTo(full.overlap, 6);
      }
    }
  });

  it('the result is legal (on the board, no overlaps) and much shorter than the greedy start', () => {
    const d = sample('Bridge rectifier');
    const r = run(anneal(d, buildNetlist(d.schematic), { seed: 1 }));
    const placed: Design = { ...d, pcb: { ...d.pcb, placements: r.placements } };
    expect(r.warning).toBeNull();
    expect(checkBoard(placed)).toEqual([]); // no errors, and every part on the board
    const rs = rects(placed);
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) expect(overlapArea(rs[i]!, rs[j]!)).toBe(0);
    expect(rs.every((x) => insideBoard(x, d.pcb.board))).toBe(true);
    expect(r.stats.hpwl).toBeLessThan(r.stats.history[0]!.cost);
    expect(r.stats.history.length).toBeGreaterThan(5);
  });

  // Regression: overlap is a soft penalty, so before legalization a sliver of overlap that saved
  // wire survived on roomy boards (~1 seed in 3 for this sample, whatever the board size).
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('roomy board, seed %i: no overlap left (legalization)', (seed) => {
    const d = syncPlacements({ schematic: SAMPLES.find((s) => s.name === 'Astable LED flasher')!.schematic, pcb: { ...defaultPcb(), board: { width: 50, height: 50 } } });
    const r = run(anneal(d, buildNetlist(d.schematic), { seed }));
    expect(r.warning).toBeNull();
    const rs = rects({ ...d, pcb: { ...d.pcb, placements: r.placements } });
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) expect(overlapArea(rs[i]!, rs[j]!)).toBe(0);
  });

  it('is reproducible: same seed, same placement; another seed may differ', () => {
    const d = sample('Bridge rectifier');
    const n = buildNetlist(d.schematic);
    const a = run(anneal(d, n, { seed: 42 }));
    const b = run(anneal(d, n, { seed: 42 }));
    expect(a.placements).toEqual(b.placements);
    expect(a.stats.iteration).toBe(b.stats.iteration);
  });

  it('never moves frozen parts, and places the others around them', () => {
    let d = sample('Bridge rectifier');
    d = movePlacements(d, [{ compId: idOf(d, 'R1'), x: 25.4, y: 15.24 }]);
    d = setFrozen(d, new Set([idOf(d, 'R1')]), true);
    const r = run(anneal(d, buildNetlist(d.schematic), { seed: 3 }));
    const r1 = r.placements.find((p) => p.compId === idOf(d, 'R1'))!;
    expect(r1).toEqual(d.pcb.placements.find((p) => p.compId === idOf(d, 'R1')));
    expect(r.warning).toBeNull();
  });

  it('inflated courtyards leave room between parts', () => {
    const d = setBoard(sample('Series LED'), { width: 60, height: 40 });
    const r = run(anneal(d, buildNetlist(d.schematic), { seed: 5, inflate: 1 }));
    const rs = rects({ ...d, pcb: { ...d.pcb, placements: r.placements } });
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const [a, b] = [rs[i]!, rs[j]!];
        const gap = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), b.y - (a.y + a.h), a.y - (b.y + b.h));
        expect(gap).toBeGreaterThanOrEqual(2 - 1e-6);
      }
    }
  });

  it('the annealed bridge rectifier routes completely', () => {
    const d = sample('Bridge rectifier');
    const n = buildNetlist(d.schematic);
    const r = run(anneal(d, n, { seed: 1 }));
    const res = run(routeBoard({ ...d, pcb: { ...d.pcb, placements: r.placements } }, n, DEFAULT_ROUTER, NULL_SINK));
    expect(res.unrouted).toEqual([]);
  });

  it('on a long narrow board every part stays on it, whatever rotations were tried', () => {
    const d = setBoard(sample('Bridge rectifier'), { width: 90, height: 12 });
    expect(placementProblems(d)).toEqual([]);
    for (const seed of [1, 2, 3]) {
      const r = run(anneal(d, buildNetlist(d.schematic), { seed }));
      const rs = rects({ ...d, pcb: { ...d.pcb, placements: r.placements } });
      expect(rs.every((x) => insideBoard(x, d.pcb.board)), `seed ${seed}`).toBe(true);
    }
  });

  it('a part that fits in neither orientation is refused (long side checked too)', () => {
    const d = sample('Bridge rectifier'); // the resistor courtyard is long and thin
    const fp = footprintOf('resistor').courtyard;
    const long = Math.max(fp.w, fp.h);
    expect(placementProblems(setBoard(d, { width: long - 1, height: long - 1 })).join(' ')).toMatch(/too small/);
  });

  it('refuses to start with frozen-part errors, a too-small board, or nothing to place', () => {
    let d = sample('Series LED');
    expect(placementProblems(d)).toEqual([]);
    expect(placementProblems(setBoard(d, { width: 10, height: 10 })).join(' ')).toMatch(/too small|need/);
    const all = new Set(d.pcb.placements.map((p) => p.compId));
    expect(placementProblems(setFrozen(d, all, true)).join(' ')).toMatch(/All parts are frozen/);
    d = setFrozen(d, new Set([d.pcb.placements[0]!.compId]), true); // frozen in the staging row = outside the board
    expect(placementProblems(d).join(' ')).toMatch(/frozen outside the board/);
  });
});
