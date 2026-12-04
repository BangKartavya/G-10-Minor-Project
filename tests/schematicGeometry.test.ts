import { describe, expect, it } from 'vitest';
import { addComponent, addWire, updateComponent, updateWire } from '../src/core/schematic/edit';
import { endPosition, resquare, wirePoints } from '../src/core/schematic/geometry';
import { snapMovedCoords } from '../src/core/schematic/wireGeometry';
import { emptySchematic, type Schematic } from '../src/core/model/types';

const P = (x: number, y: number) => ({ x, y });

/** R1 at (100,0): pin 2 at (120,0). W runs from pin 2 right to (220,0); J hangs off W's middle down to (170,80). */
function circuit(): Schematic {
  let s = addComponent(emptySchematic(), 'r', 'resistor', P(100, 0));
  s = addWire(s, { id: 'W', a: { kind: 'pin', compId: 'r', pinId: '2' }, b: { kind: 'point', x: 220, y: 0 }, vertices: [] });
  s = addWire(s, { id: 'J', a: { kind: 'wire', wireId: 'W', ratio: 0.5 }, b: { kind: 'point', x: 170, y: 80 }, vertices: [] });
  return s;
}

describe('wire geometry from the model', () => {
  it('locates pin, point and junction ends', () => {
    const s = circuit();
    expect(wirePoints(s, 'W')).toEqual([P(120, 0), P(220, 0)]);
    expect(endPosition(s, { kind: 'wire', wireId: 'W', ratio: 0.5 })).toEqual(P(170, 0));
    expect(wirePoints(s, 'J')).toEqual([P(170, 0), P(170, 80)]);
  });

  it('reports a missing part or wire instead of returning garbage', () => {
    const s = circuit();
    expect(() => endPosition(s, { kind: 'pin', compId: 'nope', pinId: '1' })).toThrow(/missing component/);
    expect(() => wirePoints(s, 'nope')).toThrow(/missing wire/);
  });

  it('detects junction cycles', () => {
    let s = emptySchematic();
    s = addWire(s, { id: 'A', a: { kind: 'wire', wireId: 'B', ratio: 0.5 }, b: { kind: 'point', x: 0, y: 0 }, vertices: [] });
    s = addWire(s, { id: 'B', a: { kind: 'wire', wireId: 'A', ratio: 0.5 }, b: { kind: 'point', x: 9, y: 9 }, vertices: [] });
    expect(() => wirePoints(s, 'A')).toThrow(/cycle/);
  });
});

describe('resquare', () => {
  it('squares the wire on a moved part AND the junction wire hanging off it', () => {
    let s = updateComponent(circuit(), 'r', { y: -20 }); // pin 2 now at (120,-20)
    s = resquare(s, new Set(['r']));
    // W: (120,-20) -> corner (220,-20) -> (220,0)
    expect(wirePoints(s, 'W')).toEqual([P(120, -20), P(220, -20), P(220, 0)]);
    // J's junction slid to the middle of W's new shape; J must still be orthogonal.
    const j = wirePoints(s, 'J');
    for (let i = 1; i < j.length; i++) {
      expect(j[i - 1]!.x === j[i]!.x || j[i - 1]!.y === j[i]!.y).toBe(true);
    }
  });

  it('squares children of a reshaped wire', () => {
    let s = updateWire(circuit(), 'W', { vertices: [P(150, 0), P(150, 40)] }); // W now has a jog
    s = resquare(s, new Set(), new Set(['W']));
    const j = wirePoints(s, 'J');
    for (let i = 1; i < j.length; i++) expect(j[i - 1]!.x === j[i]!.x || j[i - 1]!.y === j[i]!.y).toBe(true);
  });

  it('returns the same object when nothing needed fixing (no empty undo step)', () => {
    const s = circuit();
    expect(resquare(s, new Set(['r']))).toBe(s);
  });
});

describe('no-op edits', () => {
  it('updateWire / updateComponent return the input when nothing changes', () => {
    const s = circuit();
    expect(updateWire(s, 'W', { vertices: [] })).toBe(s);
    expect(updateComponent(s, 'r', { x: 100, value: '1k' })).toBe(s);
    expect(updateComponent(s, 'missing', { x: 1 })).toBe(s);
    expect(updateComponent(s, 'r', { x: 101 })).not.toBe(s);
  });
});

describe('snapMovedCoords', () => {
  const snap10 = (v: number) => Math.round(v / 10) * 10;
  it('keeps coordinates that already existed, snaps new ones', () => {
    // Wire from an off-grid pin at y=23; bend (60,23) existed; the user dragged the vertical segment to x≈87.
    const before = [P(0, 23), P(60, 23), P(60, 100), P(120, 100)];
    const after = [P(87.4, 23), P(87.4, 100)];
    expect(snapMovedCoords(before, after, snap10)).toEqual([P(90, 23), P(90, 100)]);
  });
});
