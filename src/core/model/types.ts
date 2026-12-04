/**
 * Schematic data model. This (not the JointJS graph) is the source of truth:
 * the canvas only draws it, and the netlist / ERC / PCB stages read it.
 */
export interface Point {
  x: number;
  y: number;
}

export type ComponentKind =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'battery'
  | 'ac-source'
  | 'led'
  | 'diode'
  | 'switch'
  | 'ground'
  | 'bjt';

/** Rotation in 90° steps, clockwise on screen. Integers avoid float drift. */
export type Rotation = 0 | 1 | 2 | 3;

export interface SchComponent {
  id: string;
  kind: ComponentKind;
  ref: string; // reference designator, e.g. "R1"
  value: string; // e.g. "330", "100n"
  x: number; // symbol centre, schematic px
  y: number;
  rot: Rotation;
}

/**
 * Where a wire end is attached. Connectivity is stored explicitly, never
 * inferred from geometry: two wires that merely cross are NOT connected.
 *  - pin:   on a component pin
 *  - wire:  on another wire (a junction), at a fraction 0..1 of its length
 *  - point: dangling end at a fixed position
 */
export type WireEnd =
  | { kind: 'pin'; compId: string; pinId: string }
  | { kind: 'wire'; wireId: string; ratio: number }
  | { kind: 'point'; x: number; y: number };

export interface Wire {
  id: string;
  a: WireEnd;
  b: WireEnd;
  /** Bend points between a and b (segments are drawn straight between them). */
  vertices: Point[];
}

export interface Schematic {
  components: SchComponent[];
  wires: Wire[];
}

export const emptySchematic = (): Schematic => ({ components: [], wires: [] });

/** Grid snap in units (1 unit = 10 schematic px). 0 = off. */
export type SnapUnits = 0 | 1 | 2 | 5 | 10;
export const SNAP_OPTIONS: readonly SnapUnits[] = [0, 1, 2, 5, 10];
