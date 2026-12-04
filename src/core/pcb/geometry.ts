/** Where pads and courtyards are on the board, from a placement + footprint data. */
import { FOOTPRINTS, type FootprintDef, type PadDef } from '../model/footprints';
import { rotatePoint } from '../model/symbols';
import type { ComponentKind, Point } from '../model/types';
import { PLACEMENT_GRID, type Board, type Placement } from './types';

/** Axis-aligned rectangle, top-left corner + size (mm). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function footprintOf(kind: ComponentKind): FootprintDef {
  const fp = FOOTPRINTS[kind];
  if (!fp) throw new Error(`${kind} has no footprint`);
  return fp;
}

/** Pad centre on the board: rotate the pad offset (90° steps, same convention as symbols), then move. */
export function padWorld(p: Placement, pad: PadDef): Point {
  const r = rotatePoint({ x: pad.x, y: pad.y }, p.rot);
  return { x: p.x + r.x, y: p.y + r.y };
}

/** Courtyard on the board (90° rotations just swap width and height). */
export function courtyardRect(p: Placement, fp: FootprintDef): Rect {
  const { w, h } = p.rot % 2 === 0 ? fp.courtyard : { w: fp.courtyard.h, h: fp.courtyard.w };
  return { x: p.x - w / 2, y: p.y - h / 2, w, h };
}

/** Area shared by two rectangles (0 if they only touch or are apart). */
export function overlapArea(a: Rect, b: Rect): number {
  const dx = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const dy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return dx > 0 && dy > 0 ? dx * dy : 0;
}

export function insideBoard(r: Rect, b: Board): boolean {
  const eps = 1e-9; // tolerance for floating-point grid positions
  return r.x >= -eps && r.y >= -eps && r.x + r.w <= b.width + eps && r.y + r.h <= b.height + eps;
}

/** Snap to the placement grid; rounding to 1e-4 mm removes float noise (3 × 1.27 = 3.8100000000000005). */
export function snapMm(v: number, grid = PLACEMENT_GRID): number {
  return Math.round(Math.round(v / grid) * grid * 1e4) / 1e4;
}
