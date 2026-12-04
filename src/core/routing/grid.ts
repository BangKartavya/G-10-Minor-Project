/**
 * The routing grid: a 2-layer graph of cells the router searches.
 *
 * Geometry (see rules.ts): pitch p = trace width w + clearance c. Track
 * centrelines run through cell centres, horizontally or vertically.
 *
 * Every cell and every edge between neighbouring cells has an OWNER:
 *   FREE (-1)      anyone may use it
 *   net id (≥ 0)   only that net may use it (its pad/track/via or their keepout)
 *   BLOCKED (-2)   nobody (board edge, or keepouts of two different nets)
 *
 * Why edges as well as cells: a track between two free cell centres can pass
 * closer to a pad than either centre does. Stamping each edge whose segment
 * comes within (r + c + w/2) of a pad's centre makes clearance exact: any
 * path made only of passable cells and edges keeps ≥ c from other copper.
 *
 * Index of a cell: layer * N + j * W + i (N = W * H). Layer 0 = top, 1 = bottom.
 * Flat typed arrays: O(1) access, cheap to copy, no per-cell objects.
 */
import type { Point } from '../model/types';
import type { DesignRules } from '../pcb/types';
import { gridPitch } from '../pcb/rules';

export const FREE = -1;
export const BLOCKED = -2;
export const LAYERS = 2;

export class RoutingGrid {
  readonly pitch: number;
  readonly W: number;
  readonly H: number;
  readonly N: number;
  /** Owner of each cell (per layer). */
  readonly owner: Int32Array;
  /** Owner of the edge from a cell to its east neighbour / south neighbour (per layer). */
  readonly edgeE: Int32Array;
  readonly edgeS: Int32Array;

  /** Grid size for a board, without building the arrays (the UI sizes its heatmap with this). */
  static dims(width: number, height: number, rules: DesignRules): { pitch: number; W: number; H: number } {
    const pitch = gridPitch(rules);
    return { pitch, W: Math.max(1, Math.floor(width / pitch)), H: Math.max(1, Math.floor(height / pitch)) };
  }

  constructor(
    readonly width: number,
    readonly height: number,
    readonly rules: DesignRules,
  ) {
    const dims = RoutingGrid.dims(width, height, rules);
    this.pitch = dims.pitch;
    this.W = dims.W;
    this.H = dims.H;
    this.N = this.W * this.H;
    this.owner = new Int32Array(LAYERS * this.N).fill(FREE);
    this.edgeE = new Int32Array(LAYERS * this.N).fill(FREE);
    this.edgeS = new Int32Array(LAYERS * this.N).fill(FREE);
    this.blockBoardEdge();
  }

  // ------------------------------------------------------------ coordinates

  centre(cell: number): Point {
    const c = cell % this.N;
    return { x: ((c % this.W) + 0.5) * this.pitch, y: (Math.floor(c / this.W) + 0.5) * this.pitch };
  }
  layerOf = (idx: number): number => (idx >= this.N ? 1 : 0);
  /** Cell index in layer 0 nearest to a point (clamped). */
  cellAt(x: number, y: number): number {
    const i = Math.min(this.W - 1, Math.max(0, Math.floor(x / this.pitch)));
    const j = Math.min(this.H - 1, Math.max(0, Math.floor(y / this.pitch)));
    return j * this.W + i;
  }

  static passable(v: number, net: number): boolean {
    return v === FREE || v === net;
  }

  /** Give `net` a claim on a slot: free -> net; another net's claim -> blocked for both. */
  private static claim(arr: Int32Array, idx: number, net: number): void {
    const v = arr[idx]!;
    if (v === FREE) arr[idx] = net;
    else if (v !== net) arr[idx] = BLOCKED;
  }

  // ------------------------------------------------------------ stamping

  /** Tracks must keep w/2 + c from the board edge. */
  private blockBoardEdge(): void {
    const m = this.rules.traceWidth / 2 + this.rules.clearance;
    for (let j = 0; j < this.H; j++) {
      for (let i = 0; i < this.W; i++) {
        const x = (i + 0.5) * this.pitch;
        const y = (j + 0.5) * this.pitch;
        if (x < m || y < m || x > this.width - m || y > this.height - m) {
          for (let l = 0; l < LAYERS; l++) this.owner[l * this.N + j * this.W + i] = BLOCKED;
        }
      }
    }
  }

  /**
   * Stamp a pad or via at (x, y) on the given layers: round of radius r, or
   * square of half-side r (pad 1). Cells and edges that a track of ANOTHER
   * net could not use without coming closer than the clearance (track centre
   * within c + w/2 of the copper) get claimed by `net`.
   * Returns the cells whose centre lies inside the copper (where a track of
   * this net may start or end).
   */
  stampDisc(net: number, x: number, y: number, r: number, layers: readonly number[], square = false): number[] {
    const lim = this.rules.clearance + this.rules.traceWidth / 2;
    const R = r * (square ? Math.SQRT2 : 1) + lim;
    // Distance from a cell centre or cell-to-cell edge to the copper (0 when touching it).
    const cu = (ax: number, ay: number, bx: number, by: number) =>
      square ? segSquareDist(x, y, r, ax, ay, bx, by) : Math.max(0, segDist(x, y, ax, ay, bx, by) - r);
    const p = this.pitch;
    const i0 = Math.max(0, Math.floor((x - R) / p - 1));
    const i1 = Math.min(this.W - 1, Math.ceil((x + R) / p));
    const j0 = Math.max(0, Math.floor((y - R) / p - 1));
    const j1 = Math.min(this.H - 1, Math.ceil((y + R) / p));
    const inside: number[] = [];
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cx = (i + 0.5) * p;
        const cy = (j + 0.5) * p;
        const cell = j * this.W + i;
        const dCell = cu(cx, cy, cx, cy);
        // East edge: segment (cx,cy)-(cx+p,cy); south edge: (cx,cy)-(cx,cy+p).
        const dEast = cu(cx, cy, cx + p, cy);
        const dSouth = cu(cx, cy, cx, cy + p);
        const isInside = square ? Math.abs(cx - x) < r && Math.abs(cy - y) < r : Math.hypot(cx - x, cy - y) < r;
        for (const l of layers) {
          const k = l * this.N + cell;
          if (dCell < lim) RoutingGrid.claim(this.owner, k, net);
          if (i + 1 < this.W && dEast < lim) RoutingGrid.claim(this.edgeE, k, net);
          if (j + 1 < this.H && dSouth < lim) RoutingGrid.claim(this.edgeS, k, net);
        }
        if (isInside) inside.push(cell);
      }
    }
    return inside;
  }

  /**
   * Stamp an existing track segment (half-width hw) of `net` on one layer:
   * cells and edges a track of another net couldn't use without coming
   * closer than the clearance are claimed by `net`, like stampDisc.
   */
  stampSegment(net: number, a: Point, b: Point, hw: number, layer: number): void {
    const lim = this.rules.clearance + this.rules.traceWidth / 2 + hw;
    const p = this.pitch;
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - lim) / p - 1));
    const i1 = Math.min(this.W - 1, Math.ceil((Math.max(a.x, b.x) + lim) / p));
    const j0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - lim) / p - 1));
    const j1 = Math.min(this.H - 1, Math.ceil((Math.max(a.y, b.y) + lim) / p));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const c = { x: (i + 0.5) * p, y: (j + 0.5) * p };
        const k = layer * this.N + j * this.W + i;
        if (segSegDist(c, c, a, b) < lim) RoutingGrid.claim(this.owner, k, net);
        if (i + 1 < this.W && segSegDist(c, { x: c.x + p, y: c.y }, a, b) < lim) RoutingGrid.claim(this.edgeE, k, net);
        if (j + 1 < this.H && segSegDist(c, { x: c.x, y: c.y + p }, a, b) < lim) RoutingGrid.claim(this.edgeS, k, net);
      }
    }
  }

  /** Can `net` drill a via at this (layer-0) cell? Checks both layers around it. */
  viaAllowed(cell: number, net: number): boolean {
    const { viaDiameter, clearance, traceWidth } = this.rules;
    const rv = viaDiameter / 2;
    // Any other-net claim this close means its copper (or keepout) is within reach of the via:
    // radius covers track segments between cells (+p/2) and other vias (2rv + c).
    const S = Math.max(rv + clearance + traceWidth / 2 + this.pitch / 2, 2 * rv + clearance);
    const { x, y } = this.centre(cell);
    const p = this.pitch;
    const ci = cell % this.W;
    const cj = Math.floor(cell / this.W);
    const k = Math.ceil(S / p);
    for (let j = Math.max(0, cj - k); j <= Math.min(this.H - 1, cj + k); j++) {
      for (let i = Math.max(0, ci - k); i <= Math.min(this.W - 1, ci + k); i++) {
        if (Math.hypot((i + 0.5) * p - x, (j + 0.5) * p - y) >= S) continue;
        for (let l = 0; l < LAYERS; l++) {
          // Another net's claim, or BLOCKED (board-edge band / overlapping keepouts): too close for a via.
          // ponytail: conservative (refuses some legal vias near pads); exact disc tests if vias get scarce.
          if (!RoutingGrid.passable(this.owner[l * this.N + j * this.W + i]!, net)) return false;
        }
      }
    }
    return true;
  }

  /** Record a routed path (layered cell indices) as copper of `net`. Vias are stamped as discs. */
  commitPath(net: number, path: readonly number[]): void {
    for (let s = 0; s < path.length; s++) {
      const a = path[s]!;
      RoutingGrid.claim(this.owner, a, net);
      const b = path[s + 1];
      if (b === undefined) continue;
      if (this.layerOf(a) !== this.layerOf(b)) {
        const { x, y } = this.centre(a);
        this.stampDisc(net, x, y, this.rules.viaDiameter / 2, [0, 1]);
        continue;
      }
      const edge = this.edgeBetween(a, b);
      if (edge) RoutingGrid.claim(edge.arr, edge.idx, net);
    }
  }

  /** The edge slot between two neighbouring cells on the same layer. */
  edgeBetween(a: number, b: number): { arr: Int32Array; idx: number } | null {
    if (b === a + 1) return { arr: this.edgeE, idx: a };
    if (a === b + 1) return { arr: this.edgeE, idx: b };
    if (b === a + this.W) return { arr: this.edgeS, idx: a };
    if (a === b + this.W) return { arr: this.edgeS, idx: b };
    return null;
  }
}

/** Distance from point (px,py) to segment (ax,ay)-(bx,by). */
export function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Gap between intervals [a0, a1] and [b0, b1] (0 when they overlap). */
const gap1 = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, a0 - b1, b0 - a1);

/**
 * Distance from an axis-aligned segment (or a point) to the square of
 * half-side r centred at (x, y); 0 when they touch. Exact because both are
 * axis-aligned boxes: the gap is the Euclidean length of the per-axis gaps.
 */
export function segSquareDist(x: number, y: number, r: number, ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(gap1(Math.min(ax, bx), Math.max(ax, bx), x - r, x + r), gap1(Math.min(ay, by), Math.max(ay, by), y - r, y + r));
}

/** Shortest distance between segments p1–p2 and q1–q2 (0 if they cross). */
export function segSegDist(p1: Point, p2: Point, q1: Point, q2: Point): number {
  if (segmentsCross(p1, p2, q1, q2)) return 0;
  return Math.min(
    segDist(p1.x, p1.y, q1.x, q1.y, q2.x, q2.y),
    segDist(p2.x, p2.y, q1.x, q1.y, q2.x, q2.y),
    segDist(q1.x, q1.y, p1.x, p1.y, p2.x, p2.y),
    segDist(q2.x, q2.y, p1.x, p1.y, p2.x, p2.y),
  );
}

function segmentsCross(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const d1 = cross(q1, q2, p1);
  const d2 = cross(q1, q2, p2);
  const d3 = cross(p1, p2, q1);
  const d4 = cross(p1, p2, q2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
