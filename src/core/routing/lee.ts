/**
 * Lee's maze router (1961): breadth-first "wavefront" expansion from the
 * source, then a backtrace from the first target reached.
 *
 * Every move (one cell, or one via) costs 1, so BFS reaches each cell in the
 * fewest moves: the path is a SHORTEST path in moves. It ignores bend/via
 * penalties by design (that is what A* adds). Same grid and same moves as
 * A*, so with A*'s penalties set to 0 both find paths of equal length.
 *
 * Backtrace: from the target, step to any neighbour whose wave number is one
 * less, preferring to keep the previous direction (fewer bends, the classic
 * Lee refinement).
 *
 * Queue: a flat Int32Array used as a ring (no allocation per step).
 * Cost O(V + E), V = 2·W·H cells. A generator, like A*, for animation.
 */
import type { SearchResult } from './astar';
import { RoutingGrid } from './grid';
import { moves, Workspace, type SearchSink } from './search';

export function* lee(
  g: RoutingGrid,
  net: number,
  sources: readonly number[],
  targets: readonly number[],
  sink: SearchSink,
  ws: Workspace = new Workspace(g),
): Generator<void, SearchResult> {
  sink.reset();
  ws.reset();
  const { wave, isTarget, queue } = ws;
  wave.fill(-1);
  for (const t of targets) isTarget[t] = 1;
  let head = 0;
  let tail = 0;
  for (const s of sources) {
    if (wave[s] !== -1) continue;
    wave[s] = 0;
    queue[tail++] = s;
    sink.frontier(s);
  }

  const buf = new Int32Array(10);
  let expanded = 0;
  while (head < tail) {
    const cell = queue[head++]!;
    expanded++;
    sink.expand(cell, wave[cell]!);
    if (isTarget[cell]) return { path: backtrace(g, net, wave, cell, ws), expanded };
    const count = moves(g, cell, net, buf, ws);
    for (let m = 0; m < count; m++) {
      const dest = buf[2 * m]!;
      if (wave[dest] !== -1) continue;
      wave[dest] = wave[cell]! + 1;
      queue[tail++] = dest; // each cell enters once, so V slots suffice
      sink.frontier(dest);
    }
    yield;
  }
  return { path: null, expanded };
}

/** Walk back from the target along decreasing wave numbers, keeping straight when possible. */
function backtrace(g: RoutingGrid, net: number, wave: Int32Array, end: number, ws: Workspace): number[] {
  const path = [end];
  const buf = new Int32Array(10);
  let cell = end;
  let lastDir = -1;
  while (wave[cell]! > 0) {
    // Moves are symmetric (same passability both ways), so the moves FROM `cell`
    // are exactly the cells it could have been reached from.
    const count = moves(g, cell, net, buf, ws);
    let next = -1;
    let nextDir = -1;
    for (let m = 0; m < count; m++) {
      const d = buf[2 * m]!;
      if (wave[d] !== wave[cell]! - 1) continue;
      if (next === -1 || buf[2 * m + 1] === lastDir) {
        next = d;
        nextDir = buf[2 * m + 1]!;
      }
    }
    if (next === -1) throw new Error('Lee backtrace lost the wavefront'); // cannot happen if moves are symmetric
    path.push(next);
    cell = next;
    lastDir = nextDir;
  }
  return path.reverse();
}
