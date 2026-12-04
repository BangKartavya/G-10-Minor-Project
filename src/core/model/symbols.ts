/**
 * Schematic symbols as DATA (ported from the v1 branch, pins normalised to a
 * 10 px grid). Drawing code turns primitives into SVG; nothing about a
 * symbol's shape lives in rendering code.
 *
 * Coordinates are relative to the symbol centre, y pointing down.
 * Arcs go from `start` to `end` (radians, y-down), in the direction of
 * increasing angle if end > start, otherwise decreasing.
 */
import type { ComponentKind, Point, Rotation, SchComponent } from './types';

export type Primitive =
  | { type: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { type: 'polyline'; points: Point[] }
  | { type: 'circle'; cx: number; cy: number; r: number; fill?: boolean }
  | { type: 'arc'; cx: number; cy: number; r: number; start: number; end: number }
  | { type: 'text'; text: string; x: number; y: number; size: number };

export interface SymbolPin {
  id: string; // semantic id, later mapped to footprint pads (e.g. A/K, B/C/E)
  x: number;
  y: number;
}

export interface SymbolDef {
  kind: ComponentKind;
  name: string;
  refPrefix: string;
  defaultValue: string;
  /** Shift+key places this symbol. */
  hotkey: string;
  width: number; // bounding box, centred on (0,0)
  height: number;
  pins: SymbolPin[];
  primitives: Primitive[];
}

const PI = Math.PI;
const line = (x1: number, y1: number, x2: number, y2: number): Primitive => ({ type: 'line', x1, y1, x2, y2 });
const poly = (...pts: [number, number][]): Primitive => ({ type: 'polyline', points: pts.map(([x, y]) => ({ x, y })) });
const twoPin = (a: string, b: string): SymbolPin[] => [
  { id: a, x: -20, y: 0 },
  { id: b, x: 20, y: 0 },
];
const diodeBody = [line(-20, 0, -8, 0), poly([-8, -8], [8, 0], [-8, 8], [-8, -8]), line(8, -8, 8, 8), line(8, 0, 20, 0)];

export const SYMBOLS: Record<ComponentKind, SymbolDef> = {
  resistor: {
    kind: 'resistor', name: 'Resistor', refPrefix: 'R', defaultValue: '1k', hotkey: 'R',
    width: 40, height: 20, pins: twoPin('1', '2'),
    primitives: [line(-20, 0, -12, 0), poly([-12, 0], [-9, -6], [-3, 6], [3, -6], [9, 6], [12, 0]), line(12, 0, 20, 0)],
  },
  capacitor: {
    kind: 'capacitor', name: 'Capacitor', refPrefix: 'C', defaultValue: '100n', hotkey: 'C',
    width: 40, height: 20, pins: twoPin('1', '2'),
    primitives: [line(-20, 0, -4, 0), line(-4, -10, -4, 10), line(4, -10, 4, 10), line(4, 0, 20, 0)],
  },
  inductor: {
    kind: 'inductor', name: 'Inductor', refPrefix: 'L', defaultValue: '10u', hotkey: 'L',
    width: 40, height: 20, pins: twoPin('1', '2'),
    primitives: [
      line(-20, 0, -15, 0),
      { type: 'arc', cx: -10, cy: 0, r: 5, start: PI, end: 2 * PI },
      { type: 'arc', cx: 0, cy: 0, r: 5, start: PI, end: 2 * PI },
      { type: 'arc', cx: 10, cy: 0, r: 5, start: PI, end: 2 * PI },
      line(15, 0, 20, 0),
    ],
  },
  battery: {
    // Long plate = positive terminal (v1 had the +/- labels swapped).
    kind: 'battery', name: 'DC Battery', refPrefix: 'BT', defaultValue: '9V', hotkey: 'B',
    width: 40, height: 30, pins: twoPin('+', '-'),
    primitives: [
      line(-20, 0, -5, 0), line(-5, -12, -5, 12), line(5, -7, 5, 7), line(5, 0, 20, 0),
      { type: 'text', text: '+', x: -12, y: -8, size: 10 },
    ],
  },
  'ac-source': {
    kind: 'ac-source', name: 'AC Source', refPrefix: 'V', defaultValue: '12V 50Hz', hotkey: 'A',
    width: 40, height: 30, pins: twoPin('1', '2'),
    primitives: [
      line(-20, 0, -12, 0),
      { type: 'circle', cx: 0, cy: 0, r: 12 },
      { type: 'arc', cx: -3, cy: 0, r: 3, start: PI, end: 2 * PI }, // upper half-wave
      { type: 'arc', cx: 3, cy: 0, r: 3, start: PI, end: 0 }, // lower half-wave
      line(12, 0, 20, 0),
    ],
  },
  diode: {
    kind: 'diode', name: 'Diode', refPrefix: 'D', defaultValue: '1N4007', hotkey: 'D',
    width: 40, height: 20, pins: twoPin('A', 'K'),
    primitives: diodeBody,
  },
  led: {
    kind: 'led', name: 'LED', refPrefix: 'D', defaultValue: 'Red', hotkey: 'E',
    width: 40, height: 40, pins: twoPin('A', 'K'),
    primitives: [
      ...diodeBody,
      line(0, -10, 6, -16), line(6, -16, 2, -16), line(6, -16, 6, -12), // emitted-light arrows
      line(5, -6, 11, -12), line(11, -12, 7, -12), line(11, -12, 11, -8),
    ],
  },
  switch: {
    kind: 'switch', name: 'Switch (SPST)', refPrefix: 'SW', defaultValue: 'SPST', hotkey: 'H',
    width: 40, height: 20, pins: twoPin('1', '2'),
    primitives: [
      line(-20, 0, -8, 0), { type: 'circle', cx: -8, cy: 0, r: 2, fill: true }, line(-8, 0, 8, -10),
      { type: 'circle', cx: 8, cy: 0, r: 2, fill: true }, line(8, 0, 20, 0),
    ],
  },
  ground: {
    // Not a physical part: merges its pin into the global GND net, no footprint.
    kind: 'ground', name: 'Ground', refPrefix: '#GND', defaultValue: 'GND', hotkey: 'G',
    width: 20, height: 20, pins: [{ id: 'GND', x: 0, y: -10 }],
    primitives: [line(0, -10, 0, 0), line(-10, 0, 10, 0), line(-6, 4, 6, 4), line(-2, 8, 2, 8)],
  },
  bjt: {
    kind: 'bjt', name: 'NPN BJT', refPrefix: 'Q', defaultValue: '2N3904', hotkey: 'Q',
    width: 40, height: 60,
    pins: [
      { id: 'B', x: -20, y: 0 },
      { id: 'C', x: 10, y: -30 },
      { id: 'E', x: 10, y: 30 },
    ],
    primitives: [
      { type: 'circle', cx: 0, cy: 0, r: 16 },
      line(-20, 0, -6, 0), line(-6, -10, -6, 10),
      line(-6, -5, 10, -20), line(10, -20, 10, -30), // collector
      line(-6, 5, 10, 20), line(10, 20, 10, 30), // emitter
      poly([6, 14], [10, 20], [4, 18]), // NPN: arrow points out of the emitter
    ],
  },
};

export const SYMBOL_LIST: SymbolDef[] = Object.values(SYMBOLS);

/** Rotate a local point by rot × 90° clockwise (y-down screen coords): (x, y) -> (-y, x). */
export function rotatePoint(p: Point, rot: Rotation): Point {
  let { x, y } = p;
  for (let i = 0; i < rot; i++) [x, y] = [-y, x];
  return { x: x + 0, y: y + 0 }; // +0 turns -0 into 0
}

/** World position of a component pin. */
export function pinWorld(comp: SchComponent, pinId: string): Point {
  const pin = SYMBOLS[comp.kind].pins.find((p) => p.id === pinId);
  if (!pin) throw new Error(`${comp.ref}: no pin "${pinId}" on ${comp.kind}`);
  const r = rotatePoint(pin, comp.rot);
  return { x: comp.x + r.x, y: comp.y + r.y };
}
