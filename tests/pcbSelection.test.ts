import { describe, expect, it } from 'vitest';
import { movePlacements, setBoard, setFrozen } from '../src/core/pcb/edit';
import { courtyardRect, footprintOf } from '../src/core/pcb/geometry';
import { checkRules } from '../src/core/pcb/rules';
import { syncPlacements } from '../src/core/pcb/sync';
import { DEFAULT_RULES, defaultPcb } from '../src/core/pcb/types';
import { nextSelection } from '../src/ui/pcb/selection';
import { SAMPLES } from '../src/ui/samples';

describe('PCB selection rules', () => {
  it('click replaces, Shift+click toggles, Shift+box adds', () => {
    expect(nextSelection(['a'], ['b'], 'replace')).toEqual(['b']);
    expect(nextSelection(['a'], ['b'], 'toggle')).toEqual(['a', 'b']); // Shift+click adds an unselected part...
    expect(nextSelection(['a', 'b'], ['b'], 'toggle')).toEqual(['a']); // ...and removes a selected one
    expect(nextSelection(['a', 'b'], ['b', 'c'], 'add')).toEqual(['a', 'b', 'c']); // box never deselects
  });
});

const bridge = () => syncPlacements({ schematic: SAMPLES.find((s) => s.name === 'Bridge rectifier')!.schematic, pcb: defaultPcb() });

describe('moving several parts', () => {
  it('moves all of them in one edit, skipping frozen ones', () => {
    let d = bridge();
    d = setFrozen(d, new Set(['D2']), true);
    const before = new Map(d.pcb.placements.map((p) => [p.compId, p]));
    const moved = movePlacements(d, ['D1', 'D2'].map((id) => ({ compId: id, x: 10.16, y: 5.08 })));
    expect(moved.pcb.placements.find((p) => p.compId === 'D1')).toMatchObject({ x: 10.16, y: 5.08 });
    expect(moved.pcb.placements.find((p) => p.compId === 'D2')).toEqual(before.get('D2'));
  });
});

describe('resizing the board', () => {
  const kind = (id: string) => bridge().schematic.components.find((c) => c.id === id)!.kind;

  it('keeps parts waiting below the board below it when it grows (never "places" them by accident)', () => {
    const d = bridge();
    const grown = setBoard(d, { width: 50, height: 60 });
    for (const p of grown.pcb.placements) expect(courtyardRect(p, footprintOf(kind(p.compId))).y).toBeGreaterThanOrEqual(60);
  });

  it('leaves parts on the board, and frozen parts, where they are', () => {
    let d = movePlacements(bridge(), [{ compId: 'R1', x: 20.32, y: 10.16 }]);
    d = setFrozen(d, new Set(['V1']), true); // frozen in the staging row
    const grown = setBoard(d, { width: 50, height: 60 });
    expect(grown.pcb.placements.find((p) => p.compId === 'R1')).toMatchObject({ x: 20.32, y: 10.16 });
    expect(grown.pcb.placements.find((p) => p.compId === 'V1')).toEqual(d.pcb.placements.find((p) => p.compId === 'V1'));
  });
});

describe('rule warnings only for parts in the design', () => {
  it('a coarse grid warns about TO-92 pads only when a transistor is used', () => {
    // pitch 1.1 -> pads need radius ≥ 0.78: resistor (0.8) and diode (1.0) pass, TO-92 (0.75) doesn't.
    const rules = { ...DEFAULT_RULES, traceWidth: 0.6, clearance: 0.5, viaDiameter: 1.0, viaDrill: 0.5 };
    expect(checkRules(rules, ['resistor', 'diode'])).toEqual([]);
    expect(checkRules(rules, ['bjt', 'resistor'])[0]!.message).toMatch(/bjt/);
  });
});
