import { describe, expect, it } from 'vitest';
import { FOOTPRINTS } from '../src/core/model/footprints';
import { SYMBOLS } from '../src/core/model/symbols';
import type { ComponentKind, Schematic } from '../src/core/model/types';
import { checkBoard } from '../src/core/pcb/boardCheck';
import { movePlacement, rotatePlacements, setBoard, setFrozen, setRules } from '../src/core/pcb/edit';
import { courtyardRect, footprintOf, insideBoard, overlapArea, padWorld, snapMm } from '../src/core/pcb/geometry';
import { netPads, ratsnest } from '../src/core/pcb/ratsnest';
import { checkBoardSize, checkRules, gridPitch } from '../src/core/pcb/rules';
import { syncPlacements } from '../src/core/pcb/sync';
import { DEFAULT_RULES, defaultPcb, type Design, type Placement } from '../src/core/pcb/types';
import { addComponent } from '../src/core/schematic/edit';
import { buildNetlist } from '../src/core/schematic/netlist';
import { SAMPLES } from '../src/ui/samples';

const sample = (name: string): Schematic => SAMPLES.find((s) => s.name === name)!.schematic;
const designOf = (schematic: Schematic): Design => syncPlacements({ schematic, pcb: defaultPcb() });
const place = (compId: string, x: number, y: number, extra: Partial<Placement> = {}): Placement => ({ compId, x, y, rot: 0, frozen: false, ...extra });

describe('footprint table (data sanity)', () => {
  for (const [kind, fp] of Object.entries(FOOTPRINTS)) {
    it(`${kind}: pads unique, inside the courtyard, drill smaller than pad; every pin has a pad`, () => {
      const nums = fp!.pads.map((p) => p.num);
      expect(new Set(nums).size).toBe(nums.length);
      for (const p of fp!.pads) {
        expect(p.drill).toBeLessThan(p.dia);
        expect(Math.abs(p.x) + p.dia / 2).toBeLessThanOrEqual(fp!.courtyard.w / 2);
        expect(Math.abs(p.y) + p.dia / 2).toBeLessThanOrEqual(fp!.courtyard.h / 2);
      }
      const pins = SYMBOLS[kind as ComponentKind].pins.map((p) => p.id).sort();
      expect(Object.keys(fp!.pinToPad).sort()).toEqual(pins);
      expect(Object.values(fp!.pinToPad).sort()).toEqual([...nums].sort());
    });
  }
  it('ground symbols have no footprint; diode pad 1 is the cathode; BJT is E-B-C', () => {
    expect(FOOTPRINTS.ground).toBeUndefined();
    expect(FOOTPRINTS.diode!.pinToPad.K).toBe('1');
    expect(FOOTPRINTS.bjt!.pinToPad).toEqual({ E: '1', B: '2', C: '3' });
  });
});

describe('PCB geometry', () => {
  const pad = { num: '2', x: 5.08, y: 0, dia: 1.6, drill: 0.8 };
  it('places pads under all four rotations (clockwise, y down)', () => {
    expect(padWorld(place('r', 10, 10), pad)).toEqual({ x: 15.08, y: 10 });
    expect(padWorld(place('r', 10, 10, { rot: 1 }), pad)).toEqual({ x: 10, y: 15.08 });
    expect(padWorld(place('r', 10, 10, { rot: 2 }), pad)).toEqual({ x: 4.92, y: 10 });
    expect(padWorld(place('r', 10, 10, { rot: 3 }), pad)).toEqual({ x: 10, y: 4.92 });
  });
  it('swaps courtyard width/height at 90°', () => {
    const fp = footprintOf('resistor');
    expect(courtyardRect(place('r', 10, 10), fp)).toEqual({ x: 3.8, y: 8.5, w: 12.4, h: 3 });
    expect(courtyardRect(place('r', 10, 10, { rot: 1 }), fp)).toEqual({ x: 8.5, y: 3.8, w: 3, h: 12.4 });
  });
  it('measures overlap; touching is not overlapping', () => {
    expect(overlapArea({ x: 0, y: 0, w: 2, h: 2 }, { x: 1, y: 1, w: 2, h: 2 })).toBe(1);
    expect(overlapArea({ x: 0, y: 0, w: 2, h: 2 }, { x: 2, y: 0, w: 2, h: 2 })).toBe(0);
  });
  it('checks the board boundary and snaps to the 1.27 mm grid without float noise', () => {
    expect(insideBoard({ x: 0, y: 0, w: 50, h: 30 }, { width: 50, height: 30 })).toBe(true);
    expect(insideBoard({ x: -0.1, y: 0, w: 5, h: 5 }, { width: 50, height: 30 })).toBe(false);
    expect(snapMm(3.9)).toBe(3.81);
    expect(snapMm(-0.7)).toBe(-1.27);
  });
});

describe('syncPlacements', () => {
  it('gives every part with a footprint a placement in the staging row below the board', () => {
    const d = designOf(sample('Bridge rectifier'));
    expect(d.pcb.placements).toHaveLength(7); // 8 parts minus the ground symbol
    for (const p of d.pcb.placements) {
      const r = courtyardRect(p, footprintOf(d.schematic.components.find((c) => c.id === p.compId)!.kind));
      expect(r.y).toBeGreaterThanOrEqual(d.pcb.board.height); // below the board
    }
    // Staged parts don't overlap each other.
    const rects = d.pcb.placements.map((p) => courtyardRect(p, footprintOf(d.schematic.components.find((c) => c.id === p.compId)!.kind)));
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(overlapArea(rects[i]!, rects[j]!)).toBe(0);
  });
  it('drops placements of deleted parts, adds new ones after the existing row, and is a no-op otherwise', () => {
    const d = designOf(sample('Series LED'));
    expect(syncPlacements(d)).toBe(d);
    const withC = syncPlacements({ ...d, schematic: addComponent(d.schematic, 'c9', 'capacitor', { x: 0, y: 0 }) });
    const c9 = withC.pcb.placements.find((p) => p.compId === 'c9')!;
    const maxRight = Math.max(...d.pcb.placements.map((p) => courtyardRect(p, footprintOf(d.schematic.components.find((c) => c.id === p.compId)!.kind)).x + 12.4));
    expect(c9.x).toBeGreaterThan(maxRight - 12.4); // to the right of the others
    const without = syncPlacements({ ...withC, schematic: d.schematic });
    expect(without.pcb.placements.map((p) => p.compId)).toEqual(d.pcb.placements.map((p) => p.compId));
  });
});

describe('ratsnest', () => {
  it('bridge rectifier: n-1 airwires per net, ground symbol excluded (10 in total)', () => {
    const d = designOf(sample('Bridge rectifier'));
    const n = buildNetlist(d.schematic);
    const pads = netPads(d, n);
    expect(pads.map((x) => x.pads.length).sort()).toEqual([3, 3, 4, 4]);
    const wires = ratsnest(d, n);
    expect(wires).toHaveLength(10);
    for (const { net, pads: ps } of pads) expect(wires.filter((w) => w.net === net)).toHaveLength(ps.length - 1);
  });
  it('airwires join the actual pad positions (rotation applied)', () => {
    let d = designOf(sample('Series LED'));
    d = movePlacement(d, 'R1', 20, 10);
    d = rotatePlacements(d, new Set(['R1']));
    const r1Pads = netPads(d, buildNetlist(d.schematic)).flatMap((x) => x.pads).filter((p) => p.compId === 'R1');
    expect(r1Pads.map((p) => p.at).sort((a, b) => a.y - b.y)).toEqual([{ x: 20.32, y: 5.08 }, { x: 20.32, y: 15.24 }]);
  });
});

describe('PCB edits', () => {
  const d = designOf(sample('Series LED'));
  it('moves (snapped) and rotates, but never a frozen part', () => {
    const moved = movePlacement(d, 'R1', 10, 10);
    expect(moved.pcb.placements.find((p) => p.compId === 'R1')).toMatchObject({ x: 10.16, y: 10.16 });
    const frozen = setFrozen(moved, new Set(['R1']), true);
    expect(movePlacement(frozen, 'R1', 30, 20)).toBe(frozen);
    expect(rotatePlacements(frozen, new Set(['R1']))).toBe(frozen);
  });
  it('returns the same object for no-op edits (no empty undo steps)', () => {
    expect(setFrozen(d, new Set(['R1']), false)).toBe(d);
    expect(setBoard(d, { width: 50, height: 30 })).toBe(d);
    expect(setRules(d, { ...DEFAULT_RULES })).toBe(d);
    expect(setBoard(d, { width: 60, height: 30 }).pcb.board.width).toBe(60);
  });
});

describe('board check', () => {
  it('flags frozen parts outside the board or overlapping each other, and warns about unplaced parts', () => {
    let d = designOf(sample('Series LED'));
    expect(checkBoard(d).map((i) => i.severity)).toEqual(['warning']); // all still in the staging row
    d = movePlacement(d, 'R1', 20, 10);
    d = movePlacement(d, 'D1', 22, 10); // overlaps R1
    d = setFrozen(d, new Set(['R1', 'D1', 'BT1']), true); // BT1 frozen in the staging row
    const msgs = checkBoard(d).map((i) => i.message);
    expect(msgs).toContain('BT1 is frozen outside the board');
    expect(msgs).toContain('Frozen parts R1 and D1 overlap');
  });
});

describe('design rules', () => {
  it('derives the routing grid pitch = trace width + clearance', () => {
    expect(gridPitch(DEFAULT_RULES)).toBeCloseTo(0.65);
    expect(checkRules(DEFAULT_RULES)).toEqual([]);
  });
  it('rejects impossible rules and warns when the grid is too coarse for the pads', () => {
    expect(checkRules({ ...DEFAULT_RULES, viaDrill: 0.8 }).map((i) => i.severity)).toEqual(['error']);
    expect(checkRules({ ...DEFAULT_RULES, traceWidth: 0 })[0]!.message).toMatch(/Trace width/);
    const coarse = checkRules({ ...DEFAULT_RULES, traceWidth: 1.2, clearance: 0.8, viaDiameter: 1.6, viaDrill: 0.8 });
    expect(coarse.map((i) => i.severity)).toEqual(['warning']);
  });
  it('limits the board size', () => {
    expect(checkBoardSize({ width: 50, height: 30 })).toBeNull();
    expect(checkBoardSize({ width: 5, height: 30 })).toMatch(/between 10 and 300/);
  });
});
