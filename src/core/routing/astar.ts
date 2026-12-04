/**
 * A* search for one connection on the 2-layer routing grid.
 *
 * State = (cell incl. layer, direction of the last move). The direction has to
 * be part of the state: the bend penalty depends on it, and without it A*
 * could close a cell via a path that later needs an extra bend (wrong answer).
 *
 * Move cost = 1 (one cell or one via)
 *           + bendPenalty   if the direction changes
 *           + viaPenalty    for a via
 *           + wrongDirPenalty for moving against the layer's preferred
 *             direction (top: horizontal, bottom: vertical; a soft rule)
 *
 * Heuristic h = Manhattan distance (in cells) to the target's bounding box.
 * Every move costs at least 1 and penalties are never negative, so h never
 * overestimates: it is ADMISSIBLE, and A* returns a minimum-COST path. (Cost,
 * not length: with penalties on, a slightly longer path with fewer bends or
 * vias can be cheaper. With all penalties 0 it is a shortest path, the same
 * length Lee finds.) h is also consistent, so each state is closed once.
 *
 * Open set: binary heap keyed on f = g + h, ties broken by larger g (deeper
 * first), lazy deletion (stale entries are skipped when popped).
 *
 * Written as a generator: it yields after every expansion so the UI can
 * animate it a few steps per frame. Cost O(E log V), V = 2·W·H·5 states.
 */
import { BinaryHeap } from '../ds/binaryHeap';
import { RoutingGrid } from './grid';
import { DIR_NONE, DIRS, moves, VIA, Workspace, type SearchSink } from './search';

export interface Penalties {
  bend: number;
  via: number;
  wrongDir: number;
}

export const NO_PENALTIES: Penalties = { bend: 0, via: 0, wrongDir: 0 };

/** Result: the cells from a source to a target (layered indices), or null if unreachable. */
export interface SearchResult {
  path: number[] | null;
  expanded: number;
}

/**
 * @param ws   reusable working memory (one per routing run); a fresh one is
 *             made if omitted (tests, one-off searches)
 * @param cost optional move-cost hook (PathFinder's congestion, see
 *             congestion.ts); must return ≥ base so h stays admissible
 */
export function* astar(
  g: RoutingGrid,
  net: number,
  sources: readonly number[],
  targets: readonly number[],
  pen: Penalties,
  sink: SearchSink,
  ws: Workspace = new Workspace(g),
  cost?: (from: number, dest: number, base: number) => number,
): Generator<void, SearchResult> {
  sink.reset();
  ws.reset();
  const { gCost, parent, closed, isTarget } = ws;
  gCost.fill(Infinity);
  parent.fill(-1);
  closed.fill(0);
  // Target bounding box (in cells) for the heuristic.
  let iMin = Infinity, iMax = -Infinity, jMin = Infinity, jMax = -Infinity;
  for (const t of targets) {
    isTarget[t] = 1;
    const c = t % g.N;
    const i = c % g.W, j = (c - i) / g.W;
    iMin = Math.min(iMin, i); iMax = Math.max(iMax, i); jMin = Math.min(jMin, j); jMax = Math.max(jMax, j);
  }
  const h = (cell: number) => {
    const c = cell % g.N;
    const i = c % g.W, j = (c - i) / g.W;
    return Math.max(iMin - i, 0, i - iMax) + Math.max(jMin - j, 0, j - jMax);
  };

  const heap = new BinaryHeap(1024);
  for (const s of sources) {
    const st = s * DIRS + DIR_NONE;
    gCost[st] = 0;
    heap.push(st, h(s), 0);
    sink.frontier(s);
  }

  const buf = new Int32Array(10);
  let expanded = 0;
  while (heap.size > 0) {
    const f = heap.peekKey();
    const st = heap.pop();
    if (closed[st]) continue; // lazy deletion: an older, worse copy of this state
    const cell = (st / DIRS) | 0;
    const dir = st % DIRS;
    if (f > gCost[st]! + h(cell) + 1e-9) continue; // stale key
    closed[st] = 1;
    expanded++;
    sink.expand(cell, gCost[st]!);
    if (isTarget[cell]) return { path: tracePath(parent, st), expanded };

    const layer = cell >= g.N ? 1 : 0;
    const count = moves(g, cell, net, buf, ws);
    for (let m = 0; m < count; m++) {
      const dest = buf[2 * m]!;
      const mdir = buf[2 * m + 1]!;
      let step = 1;
      if (mdir === VIA) step += pen.via;
      else {
        if (dir !== DIR_NONE && mdir !== dir) step += pen.bend;
        const horizontal = mdir <= 1;
        if (horizontal !== (layer === 0)) step += pen.wrongDir;
      }
      if (cost) step = cost(cell, dest, step);
      // A via keeps the incoming direction, so a bend right after it still counts.
      const ndir = mdir === VIA ? dir : mdir;
      const ns = dest * DIRS + ndir;
      const ng = gCost[st]! + step;
      if (ng < gCost[ns]!) {
        gCost[ns] = ng;
        parent[ns] = st;
        heap.push(ns, ng + h(dest), -ng); // tie: prefer larger g
        sink.frontier(dest);
      }
    }
    yield;
  }
  return { path: null, expanded };
}

function tracePath(parent: Int32Array, end: number): number[] {
  const cells: number[] = [];
  for (let s = end; s !== -1; s = parent[s]!) cells.push((s / DIRS) | 0);
  return cells.reverse();
}
