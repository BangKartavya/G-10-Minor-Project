import { describe, expect, it } from 'vitest';
import {
  addComponent,
  addWire,
  componentBounds,
  deleteItems,
  nextRef,
  rotateComponent,
  updateComponent,
} from '../src/core/schematic/edit';
import { emptySchematic, type Schematic } from '../src/core/model/types';

const noAttach = () => {
  throw new Error('attachPoint should not be needed');
};

describe('reference designators', () => {
  it('numbers per prefix, one above the highest existing', () => {
    let s = emptySchematic();
    s = addComponent(s, 'a', 'resistor', { x: 0, y: 0 });
    s = addComponent(s, 'b', 'resistor', { x: 0, y: 0 });
    s = addComponent(s, 'c', 'capacitor', { x: 0, y: 0 });
    expect(s.components.map((c) => c.ref)).toEqual(['R1', 'R2', 'C1']);
    s = updateComponent(s, 'b', { ref: 'R7' });
    expect(nextRef(s, 'R')).toBe('R8');
  });

  it('does not confuse prefixes that start the same (D vs nothing, SW vs S)', () => {
    let s = emptySchematic();
    s = addComponent(s, 'a', 'switch', { x: 0, y: 0 });
    expect(s.components[0]!.ref).toBe('SW1');
    expect(nextRef(s, 'S')).toBe('S1'); // "SW1" is not "S" + number
  });

  it('LED and diode share the D prefix', () => {
    let s = addComponent(emptySchematic(), 'a', 'diode', { x: 0, y: 0 });
    s = addComponent(s, 'b', 'led', { x: 0, y: 0 });
    expect(s.components.map((c) => c.ref)).toEqual(['D1', 'D2']);
  });
});

describe('edits are pure', () => {
  it('never mutates the input schematic', () => {
    const s0 = addComponent(emptySchematic(), 'a', 'resistor', { x: 0, y: 0 });
    const frozen = JSON.stringify(s0);
    rotateComponent(s0, 'a');
    updateComponent(s0, 'a', { value: '330' });
    deleteItems(s0, new Set(['a']), new Set(), noAttach);
    expect(JSON.stringify(s0)).toBe(frozen);
  });

  it('rotates through 0..3 and wraps', () => {
    let s = addComponent(emptySchematic(), 'a', 'resistor', { x: 0, y: 0 });
    for (let i = 0; i < 4; i++) s = rotateComponent(s, 'a');
    expect(s.components[0]!.rot).toBe(0);
    expect(rotateComponent(s, 'missing')).toBe(s);
  });

  it('swaps bounding-box width/height at 90°', () => {
    const s = rotateComponent(addComponent(emptySchematic(), 'a', 'resistor', { x: 100, y: 100 }), 'a');
    expect(componentBounds(s.components[0]!)).toEqual({ x: 90, y: 80, width: 20, height: 40 });
  });
});

describe('deleteItems (KiCad behaviour: wires stay, ends become dangling)', () => {
  const base = (): Schematic => {
    let s = addComponent(emptySchematic(), 'r', 'resistor', { x: 100, y: 0 });
    s = addWire(s, { id: 'w1', a: { kind: 'pin', compId: 'r', pinId: '2' }, b: { kind: 'point', x: 200, y: 0 }, vertices: [] });
    s = addWire(s, { id: 'w2', a: { kind: 'wire', wireId: 'w1', ratio: 0.5 }, b: { kind: 'point', x: 160, y: 50 }, vertices: [] });
    return s;
  };

  it('turns a pin end into a point at the pin position', () => {
    const s = deleteItems(base(), new Set(['r']), new Set(), noAttach);
    expect(s.components).toHaveLength(0);
    expect(s.wires.find((w) => w.id === 'w1')!.a).toEqual({ kind: 'point', x: 120, y: 0 });
  });

  it('turns a junction on a deleted wire into a point (position from the canvas)', () => {
    const s = deleteItems(base(), new Set(), new Set(['w1']), (id, ratio) => {
      expect([id, ratio]).toEqual(['w1', 0.5]);
      return { x: 160, y: 0 };
    });
    expect(s.wires.map((w) => w.id)).toEqual(['w2']);
    expect(s.wires[0]!.a).toEqual({ kind: 'point', x: 160, y: 0 });
  });
});
