/**
 * Shared by A* and Lee: the moves allowed from a grid cell, the hooks a
 * viewer uses to watch the search, and the reusable working memory.
 * Both algorithms search exactly the same graph, so their results can be
 * compared fairly.
 */
import { RoutingGrid } from './grid';

/** Directions; DIR_NONE = start of a path (no previous move). */
export const EAST = 0;
export const WEST = 1;
export const SOUTH = 2;
export const NORTH = 3;
export const VIA = 4;
export const DIR_NONE = 4;
export const DIRS = 5; // E, W, S, N, none/via

/**
 * Called by the algorithms as they work. The UI paints a heatmap from these;
 * tests pass NULL_SINK. Plain method calls with numbers: no objects are
 * created per step, which keeps the search fast and garbage-free.
 */
export interface SearchSink {
  /** A state was taken from the queue/wavefront and expanded. */
  expand(cell: number, cost: number): void;
  /** A cell was added to the open set / wavefront. */
  frontier(cell: number): void;
  /** A new search starts (clear the heatmap). */
  reset(): void;
}

export const NULL_SINK: SearchSink = { expand() {}, frontier() {}, reset() {} };

/**
 * Working memory for searches on one grid, allocated ONCE per routing run
 * and cleared (fill) before each search: a board with dozens of connections
 * doesn't allocate dozens of multi-megabyte arrays.
 */
export class Workspace {
  readonly gCost: Float64Array; // A*: best cost per (cell, direction) state
  readonly parent: Int32Array; // A*: previous state on the best path
  readonly closed: Uint8Array; // A*: state finished
  readonly wave: Int32Array; // Lee: wave number per cell (-1 = not reached)
  readonly queue: Int32Array; // Lee: BFS ring
  readonly isTarget: Uint8Array;
  /** Via legality per (layer-0) cell for the current search: 0 unknown, 1 allowed, 2 forbidden. */
  readonly viaOk: Uint8Array;

  constructor(readonly grid: RoutingGrid) {
    const V = grid.owner.length;
    this.gCost = new Float64Array(V * DIRS);
    this.parent = new Int32Array(V * DIRS);
    this.closed = new Uint8Array(V * DIRS);
    this.wave = new Int32Array(V);
    this.queue = new Int32Array(V);
    this.isTarget = new Uint8Array(V);
    this.viaOk = new Uint8Array(grid.N);
  }

  /** Clear before a search. The via cache must be cleared too: earlier connections added copper. */
  reset(): void {
    this.isTarget.fill(0);
    this.viaOk.fill(0);
  }
}

/**
 * Write the legal moves from `cell` for `net` into `out` as pairs
 * (destination cell, direction). Returns how many moves were written.
 * A move needs both the destination cell and the edge to it to be passable;
 * a via (layer change at the same spot) needs viaAllowed(), whose answer is
 * cached in the workspace for the rest of this search.
 */
export function moves(g: RoutingGrid, cell: number, net: number, out: Int32Array, ws: Workspace): number {
  const { W, N } = g;
  const layer = cell >= N ? 1 : 0;
  const c = cell - layer * N;
  const i = c % W;
  const j = (c - i) / W;
  let n = 0;
  const ok = (dest: number, edgeArr: Int32Array, edgeIdx: number) =>
    RoutingGrid.passable(g.owner[dest]!, net) && RoutingGrid.passable(edgeArr[edgeIdx]!, net);
  if (i + 1 < g.W && ok(cell + 1, g.edgeE, cell)) {
    out[n++] = cell + 1;
    out[n++] = EAST;
  }
  if (i > 0 && ok(cell - 1, g.edgeE, cell - 1)) {
    out[n++] = cell - 1;
    out[n++] = WEST;
  }
  if (j + 1 < g.H && ok(cell + W, g.edgeS, cell)) {
    out[n++] = cell + W;
    out[n++] = SOUTH;
  }
  if (j > 0 && ok(cell - W, g.edgeS, cell - W)) {
    out[n++] = cell - W;
    out[n++] = NORTH;
  }
  if (ws.viaOk[c] === 0) ws.viaOk[c] = g.viaAllowed(c, net) ? 1 : 2;
  if (ws.viaOk[c] === 1) {
    out[n++] = layer === 0 ? cell + N : cell - N;
    out[n++] = VIA;
  }
  return n / 2;
}
