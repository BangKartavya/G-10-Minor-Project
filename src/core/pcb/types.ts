/** PCB side of the design. All lengths in millimetres; board origin is its top-left corner, y down. */
import type { Point, Rotation, Schematic } from '../model/types';

export interface Board {
  width: number;
  height: number;
}

/** User-configurable design rules (mm). The routing grid is derived from them (see rules.ts). */
export interface DesignRules {
  traceWidth: number;
  clearance: number;
  viaDiameter: number;
  viaDrill: number;
}

/** Where a component's footprint sits. One per schematic part that has a footprint. */
export interface Placement {
  compId: string;
  x: number; // footprint origin
  y: number;
  rot: Rotation;
  /** Frozen parts keep their exact position and rotation: no dragging, no automatic placement. */
  frozen: boolean;
}

export type Layer = 'top' | 'bottom';

/** A copper track: a polyline (mm) on one layer, as wide as rules.traceWidth. */
export interface Trace {
  net: string;
  layer: Layer;
  points: Point[];
}

/** A plated hole joining the two layers (size from rules.viaDiameter/viaDrill). */
export interface Via {
  net: string;
  x: number;
  y: number;
}

export type RouteAlgorithm = 'astar' | 'lee' | 'pathfinder';
export type NetOrder = 'hpwl-asc' | 'hpwl-desc' | 'pins-asc';

/** Router choices, saved with the project. Penalties are extra cost in "cells" (one step = 1). */
export interface RouterSettings {
  algorithm: RouteAlgorithm;
  order: NetOrder;
  bendPenalty: number;
  viaPenalty: number;
  wrongDirPenalty: number;
}

export interface Pcb {
  board: Board;
  rules: DesignRules;
  placements: Placement[];
  traces: Trace[];
  vias: Via[];
  router: RouterSettings;
}

/** The whole design: one document, one undo history, one saved file. */
export interface Design {
  schematic: Schematic;
  pcb: Pcb;
}

export const BOARD_LIMITS = { min: 10, max: 300 } as const;
export const DEFAULT_BOARD: Board = { width: 50, height: 30 };
export const DEFAULT_RULES: DesignRules = { traceWidth: 0.4, clearance: 0.25, viaDiameter: 0.8, viaDrill: 0.4 };
/** Parts move on the classic 0.05" through-hole grid. */
export const PLACEMENT_GRID = 1.27;

export const DEFAULT_ROUTER: RouterSettings = { algorithm: 'astar', order: 'hpwl-asc', bendPenalty: 1, viaPenalty: 8, wrongDirPenalty: 0.5 };

export const defaultPcb = (): Pcb => ({
  board: { ...DEFAULT_BOARD },
  rules: { ...DEFAULT_RULES },
  placements: [],
  traces: [],
  vias: [],
  router: { ...DEFAULT_ROUTER },
});
