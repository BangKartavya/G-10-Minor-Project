import { describe, expect, it } from 'vitest';
import { SYMBOL_LIST, pinWorld, rotatePoint } from '../src/core/model/symbols';
import type { SchComponent } from '../src/core/model/types';

describe('symbol library', () => {
  it('has the 10 agreed parts', () => {
    expect(SYMBOL_LIST.map((s) => s.kind).sort()).toEqual(
      ['ac-source', 'battery', 'bjt', 'capacitor', 'diode', 'ground', 'inductor', 'led', 'resistor', 'switch'],
    );
  });

  it('puts every pin on the 10 px grid and on the edge of its bounding box', () => {
    for (const s of SYMBOL_LIST) {
      for (const p of s.pins) {
        expect(Math.abs(p.x % 10), `${s.kind}.${p.id}`).toBe(0); // abs: -20 % 10 is -0
        expect(Math.abs(p.y % 10), `${s.kind}.${p.id}`).toBe(0);
        const onEdge = Math.abs(p.x) === s.width / 2 || Math.abs(p.y) === s.height / 2;
        expect(onEdge, `${s.kind}.${p.id} should sit on the bbox edge`).toBe(true);
      }
    }
  });

  it('uses unique, unambiguous hotkeys and pin ids', () => {
    const keys = SYMBOL_LIST.map((s) => s.hotkey);
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of SYMBOL_LIST) expect(new Set(s.pins.map((p) => p.id)).size).toBe(s.pins.length);
  });

  it('labels battery polarity on the long plate (+) side', () => {
    const bt = SYMBOL_LIST.find((s) => s.kind === 'battery')!;
    expect(bt.pins.map((p) => p.id)).toEqual(['+', '-']);
  });
});

describe('rotation', () => {
  it('rotates clockwise on screen in 90° steps', () => {
    expect(rotatePoint({ x: 1, y: 0 }, 1)).toEqual({ x: 0, y: 1 }); // right -> down
    expect(rotatePoint({ x: 1, y: 0 }, 2)).toEqual({ x: -1, y: 0 });
    expect(rotatePoint({ x: 1, y: 0 }, 3)).toEqual({ x: 0, y: -1 });
    expect(rotatePoint({ x: 3, y: -7 }, 0)).toEqual({ x: 3, y: -7 });
  });

  it('places pins in world space', () => {
    const r: SchComponent = { id: 'r', kind: 'resistor', ref: 'R1', value: '1k', x: 100, y: 50, rot: 1 };
    expect(pinWorld(r, '1')).toEqual({ x: 100, y: 30 }); // left pin turned upward
    expect(pinWorld(r, '2')).toEqual({ x: 100, y: 70 });
    expect(() => pinWorld(r, 'X')).toThrow();
  });
});
