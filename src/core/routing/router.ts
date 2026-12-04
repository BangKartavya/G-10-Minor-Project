/**
 * Route every net of the board, one connection at a time.
 *
 *  1. Build the grid (rules.ts pitch) and stamp EVERY pad of every part, so
 *     each pad is an obstacle to all other nets from the start.
 *  2. Order the nets (default: shortest first by HPWL, i.e. the half
 *     perimeter of the box around its pads: short nets have few detours and
 *     block little, so routing them first leaves room for the long ones).
 *  3. For each net, connect its pads in the order Prim's MST adds them.
 *     The first connection starts at the first pad; each later connection
 *     may start from ANY cell already belonging to the net's copper tree
 *     (multi-source search), so T-junctions happen naturally.
 *  4. Each found path is committed: it becomes copper (an obstacle for the
 *     other nets) and is converted to tracks and vias in millimetres.
 *     Existing tracks and vias (Route only) are kept: they are stamped as
 *     obstacles for other nets, and pads they already join count as one
 *     "island", so only the missing connections are routed.
 *  PathFinder (algorithm 'pathfinder') replaces steps 3-4 with negotiation:
 *     every net is routed with A* on a grid holding only the pads, and nets
 *     may SHARE cells; shared cells get dearer every iteration (congestion.ts)
 *     until no cell is used twice. Then each net's paths are committed to
 *     the real grid as in step 4, checked cell by cell; a net that doesn't
 *     fit there is routed again normally, and step 5 still follows.
 *  5. Rip-up and reroute: for a net that failed, the nets whose copper runs
 *     through its area (box around its pads + a margin) are removed, the
 *     failed net is routed FIRST, then the removed ones again. The attempt
 *     is kept only if more nets end up complete; otherwise the board goes
 *     back to how it was. Up to RIPUP_PASSES passes over the failed nets.
 *
 * A generator: the UI runs it a few steps per frame.
 */
import { primMST } from '../graph/mst';
import type { Point } from '../model/types';
import { padIslands } from '../pcb/connectivity';
import type { NetPad } from '../pcb/ratsnest';
import { netPads } from '../pcb/ratsnest';
import type { Design, RouterSettings, Trace, Via } from '../pcb/types';
import type { Netlist } from '../schematic/netlist';
import { astar, type Penalties } from './astar';
import { Congestion } from './congestion';
import { RoutingGrid } from './grid';
import { lee } from './lee';
import { Workspace, type SearchSink } from './search';

export const RIPUP_PASSES = 3;
/** mm around a failed net's pads in which other nets' copper is ripped up. */
export const RIPUP_MARGIN = 3;
/** PathFinder: at most this many negotiation iterations. */
export const PF_MAX_ITERS = 40;
/** PathFinder: present-congestion factor of iteration 2, ×PF_PRES_GROWTH after each (iteration 1: 0). */
export const PF_PRES_START = 0.5;
export const PF_PRES_GROWTH = 1.5;
/** PathFinder: history cost added to a cell per extra net, each iteration it is overused. */
export const PF_HIST_INC = 1;

export interface RouteStats {
  netsTotal: number;
  netsRouted: number;
  currentNet: string;
  expanded: number;
  lengthMm: number;
  vias: number;
  bends: number;
  /** Rip-up attempts, and how many of them were kept. */
  ripups: number;
  ripupsKept: number;
  /** PathFinder: negotiation iterations so far, and cells still used by more than one net. */
  iterations: number;
  overused: number;
}

export interface RouteResult {
  /** NEW copper only; existing copper passed in `keep` is not repeated. */
  traces: Trace[];
  vias: Via[];
  /** `blocked`: other nets' copper was in the way (a new placement may help), not the rules or the parts. */
  unrouted: { net: string; reason: string; blocked: boolean }[];
  stats: RouteStats;
}

export const emptyStats = (): RouteStats => ({ netsTotal: 0, netsRouted: 0, currentNet: '', expanded: 0, lengthMm: 0, vias: 0, bends: 0, ripups: 0, ripupsKept: 0, iterations: 0, overused: 0 });

/** Half-perimeter wire length of a net's pads: the classic quick estimate of its length. */
export function hpwl(pads: readonly NetPad[]): number {
  const xs = pads.map((p) => p.at.x);
  const ys = pads.map((p) => p.at.y);
  return Math.max(...xs) - Math.min(...xs) + (Math.max(...ys) - Math.min(...ys));
}

interface Job {
  id: number;
  net: string;
  pads: NetPad[];
}
/** A net's committed grid paths, and whether they join all its pads. */
interface NetRoute {
  paths: number[][];
  complete: boolean;
}
type Routes = Map<number, NetRoute>;

const completeCount = (r: Routes) => [...r.values()].filter((x) => x.complete).length;

/**
 * @param stats     mutable: updated live so the UI can show progress mid-run
 * @param onCopper  called with ALL new copper so far whenever it changes (replace what was drawn:
 *                  a rejected rip-up attempt takes copper away again)
 * @param keep      existing tracks and vias to keep (Route only); empty = route from scratch
 */
export function* routeBoard(
  d: Design,
  netlist: Netlist,
  settings: RouterSettings,
  sink: SearchSink,
  stats: RouteStats = emptyStats(),
  onCopper: (traces: Trace[], vias: Via[]) => void = () => {},
  keep: { traces: readonly Trace[]; vias: readonly Via[] } = { traces: [], vias: [] },
): Generator<void, RouteResult> {
  const { board, rules } = d.pcb;
  const nets = netPads(d, netlist);
  const pen: Penalties = { bend: settings.bendPenalty, via: settings.viaPenalty, wrongDir: settings.wrongDirPenalty };

  // 1. A grid with every pad stamped (both layers: through-hole), plus the copper of `keep`.
  //    Claims are order-independent, so a rebuilt grid equals the incrementally built one.
  // Existing copper of a net that isn't in the netlist still blocks: it gets an id of its own.
  const idOf = new Map(nets.map((n, i) => [n.net, i]));
  const netId = (name: string) => idOf.get(name) ?? (idOf.set(name, idOf.size), idOf.size - 1);
  const stampPads = (g: RoutingGrid, withKept = true) => {
    const cells = nets.map((n, id) => n.pads.map((p) => g.stampDisc(id, p.at.x, p.at.y, p.r, [0, 1], p.square)));
    if (!withKept) return cells;
    for (const t of keep.traces) {
      for (let i = 1; i < t.points.length; i++) g.stampSegment(netId(t.net), t.points[i - 1]!, t.points[i]!, rules.traceWidth / 2, t.layer === 'top' ? 0 : 1);
    }
    for (const v of keep.vias) g.stampDisc(netId(v.net), v.x, v.y, rules.viaDiameter / 2, [0, 1]);
    return cells;
  };
  const buildGrid = (routes: Routes): RoutingGrid => {
    const g = new RoutingGrid(board.width, board.height, rules);
    stampPads(g);
    for (const [id, r] of routes) for (const path of r.paths) g.commitPath(id, path);
    return g;
  };
  let grid = new RoutingGrid(board.width, board.height, rules);
  const padCells = stampPads(grid); // the same cells on every grid of this board
  const ws = new Workspace(grid); // search memory, reused by every search of this run (same grid size)
  const cellsOf = (id: number, k: number) => padCells[id]![k]!.flatMap((c) => [c, c + grid.N]); // both layers

  // 2. Order nets; set aside the ones no search can fix.
  const inside = (p: NetPad) => p.at.x - p.r >= 0 && p.at.y - p.r >= 0 && p.at.x + p.r <= board.width && p.at.y + p.r <= board.height;
  const todo: Job[] = nets.map((n, id) => ({ ...n, id })).filter((n) => n.pads.length >= 2);
  const key = (n: Job) => (settings.order === 'pins-asc' ? n.pads.length * 1e6 + hpwl(n.pads) : settings.order === 'hpwl-desc' ? -hpwl(n.pads) : hpwl(n.pads));
  todo.sort((a, b) => key(a) - key(b));
  stats.netsTotal = todo.length;

  const unrouted: RouteResult['unrouted'] = [];
  const routable: Job[] = [];
  // Pads only, no kept copper: tells "boxed in by a neighbouring pad" from "covered by a kept track".
  let padsOnly: RoutingGrid | null = null;
  const blockedByPads = (c: number, id: number) => {
    padsOnly ??= keep.traces.length || keep.vias.length ? (() => { const g = new RoutingGrid(board.width, board.height, rules); stampPads(g, false); return g; })() : grid;
    return !RoutingGrid.passable(padsOnly.owner[c]!, id);
  };
  for (const job of todo) {
    const cells = job.pads.map((_, k) => cellsOf(job.id, k));
    let reason: string | null = null;
    if (!job.pads.every(inside)) reason = 'a part of this net is not on the board';
    else if (cells.some((c) => c.length === 0)) reason = 'a pad is smaller than the routing grid can reach';
    // A pad whose own cells are all claimed by a NEIGHBOURING pad's clearance zone can't be
    // reached at all: that's the rules vs. the footprint, not other tracks.
    else if (cells.some((cs) => cs.every((c) => !RoutingGrid.passable(grid.owner[c]!, job.id)))) {
      reason = cells.some((cs) => cs.every((c) => blockedByPads(c, job.id)))
        ? 'a pad is too close to a pad of another net for these rules (reduce clearance or trace width)'
        : 'a kept track or via of another net covers a pad of this net (a short: see DRC)';
    }
    if (reason) unrouted.push({ net: job.net, reason, blocked: false });
    else routable.push(job);
  }

  // Geometry per committed path, computed once (a path's copper never changes; only the set of paths does).
  const geoCache = new WeakMap<number[], ReturnType<typeof pathToCopper>>();
  /** Copper (mm) of a set of routes, in net order; also refreshes the live stats. */
  const copperOf = (routes: Routes) => {
    const traces: Trace[] = [];
    const vias: Via[] = [];
    let length = 0;
    let bends = 0;
    for (const job of todo) {
      for (const path of routes.get(job.id)?.paths ?? []) {
        let geo = geoCache.get(path);
        if (!geo) geoCache.set(path, (geo = pathToCopper(grid, job.net, path)));
        traces.push(...geo.traces);
        vias.push(...geo.vias);
        length += geo.length;
        bends += geo.bends;
      }
    }
    Object.assign(stats, { lengthMm: length, vias: vias.length, bends, netsRouted: completeCount(routes) });
    return { traces, vias };
  };
  const show = (routes: Routes) => {
    const c = copperOf(routes);
    onCopper(c.traces, c.vias);
  };

  // Pads already joined by kept copper form one island (each pad alone when nothing is kept).
  const islandsOf = (job: Job): number[][] => {
    const root = padIslands(job.pads, keep.traces.filter((t) => t.net === job.net), keep.vias.filter((v) => v.net === job.net));
    const groups = new Map<number, number[]>();
    root.forEach((r, k) => groups.set(r, [...(groups.get(r) ?? []), k]));
    return [...groups.values()];
  };
  const islandCells = (job: Job, island: number[]) => island.flatMap((k) => cellsOf(job.id, k));

  // 3-4. One net: its islands in MST order, each connection a multi-source search from the tree so far.
  // With `cg` (PathFinder negotiation): A* priced by congestion, nothing committed to `g`.
  function* routeNet(g: RoutingGrid, job: Job, routes: Routes, cg?: Congestion): Generator<void, void> {
    stats.currentNet = job.net;
    const r: NetRoute = { paths: [], complete: false };
    routes.set(job.id, r);
    const islands = islandsOf(job);
    const gap = (a: number[], b: number[]) => Math.min(...a.flatMap((i) => b.map((j) => manhattan(job.pads[i]!.at, job.pads[j]!.at))));
    const order = primMST(islands.length, (i, j) => gap(islands[i]!, islands[j]!)).order;
    const tree = new Set(islandCells(job, islands[order[0]!]!));
    for (const k of order.slice(1)) {
      const targets = islandCells(job, islands[k]!);
      if (targets.some((c) => tree.has(c))) continue; // already touching the tree
      const search = cg
        ? astar(g, job.id, [...tree], targets, pen, sink, ws, cg.cost)
        : settings.algorithm === 'lee'
          ? lee(g, job.id, [...tree], targets, sink, ws)
          : astar(g, job.id, [...tree], targets, pen, sink, ws);
      const found = yield* search;
      stats.expanded += found.expanded;
      if (!found.path) return;
      if (!cg) g.commitPath(job.id, found.path);
      r.paths.push(found.path);
      for (const c of found.path) tree.add(c);
      for (const c of targets) tree.add(c);
      show(routes);
    }
    r.complete = true;
    stats.netsRouted = completeCount(routes);
  }

  // PathFinder: negotiate on the pads-only grid, then commit what fits.
  function* negotiate(routes: Routes): Generator<void, void> {
    const cg = new Congestion(grid);
    const used = new Map<number, number[]>();
    for (let it = 1; it <= PF_MAX_ITERS; it++) {
      stats.iterations = it;
      cg.pres = it === 1 ? 0 : PF_PRES_START * PF_PRES_GROWTH ** (it - 2);
      for (const job of routable) {
        const mine = used.get(job.id);
        if (mine && !mine.some((c) => cg.occ[c]! > 1)) continue; // shares nothing: keep its route
        if (mine) cg.add(mine, -1);
        yield* routeNet(grid, job, routes, cg);
        const cells = cg.footprint(routes.get(job.id)!.paths);
        used.set(job.id, cells);
        cg.add(cells, 1);
        stats.overused = cg.overused();
      }
      stats.overused = cg.overused();
      if (stats.overused === 0) break;
      cg.addHistory(PF_HIST_INC);
    }
    // Commit to the real grid: what fits as negotiated, then the rest routed normally.
    const misfits: Job[] = [];
    for (const job of routable) {
      const r = routes.get(job.id)!;
      if (r.complete && r.paths.every((p) => fits(grid, job.id, p))) for (const p of r.paths) grid.commitPath(job.id, p);
      else misfits.push(job);
    }
    for (const job of misfits) yield* routeNet(grid, job, routes);
    show(routes);
  }

  let routes: Routes = new Map();
  if (settings.algorithm === 'pathfinder') yield* negotiate(routes);
  else for (const job of routable) yield* routeNet(grid, job, routes);

  // 5. Rip-up and reroute.
  for (let pass = 0; pass < RIPUP_PASSES; pass++) {
    let improved = false;
    for (const f of routable) {
      if (routes.get(f.id)!.complete) continue;
      const box = bbox(f.pads, RIPUP_MARGIN);
      const victims = routable.filter((j) => j.id !== f.id && routes.get(j.id)!.paths.some((path) => path.some((cell) => within(grid.centre(cell), box))));
      if (victims.length === 0) continue;
      stats.ripups++;
      const trial: Routes = new Map(routes);
      for (const j of [f, ...victims]) trial.delete(j.id);
      const g = buildGrid(trial);
      for (const j of [f, ...victims]) yield* routeNet(g, j, trial);
      if (completeCount(trial) > completeCount(routes)) {
        routes = trial;
        grid = g;
        stats.ripupsKept++;
        improved = true;
      } else {
        show(routes); // `grid` was never touched: the trial ran on its own grid
      }
    }
    if (!improved) break;
  }

  for (const job of routable) {
    if (!routes.get(job.id)!.complete) unrouted.push({ net: job.net, reason: 'no free path (blocked by other nets, even after rip-up)', blocked: true });
  }
  const { traces, vias } = copperOf(routes);
  stats.currentNet = '';
  return { traces, vias, unrouted, stats };
}

const bbox = (pads: readonly NetPad[], m: number) => ({
  x0: Math.min(...pads.map((p) => p.at.x)) - m,
  y0: Math.min(...pads.map((p) => p.at.y)) - m,
  x1: Math.max(...pads.map((p) => p.at.x)) + m,
  y1: Math.max(...pads.map((p) => p.at.y)) + m,
});
const within = (p: Point, b: ReturnType<typeof bbox>) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;

/** Can `net` take this path on grid `g` as it is now (every cell, edge and via legal)? */
function fits(g: RoutingGrid, net: number, path: readonly number[]): boolean {
  if (!RoutingGrid.passable(g.owner[path[0]!]!, net)) return false;
  for (let s = 1; s < path.length; s++) {
    const a = path[s - 1]!;
    const b = path[s]!;
    if (g.layerOf(a) !== g.layerOf(b)) {
      if (!g.viaAllowed(a % g.N, net)) return false;
      continue;
    }
    const edge = g.edgeBetween(a, b);
    if (!RoutingGrid.passable(g.owner[b]!, net) || (edge && !RoutingGrid.passable(edge.arr[edge.idx]!, net))) return false;
  }
  return true;
}

const manhattan = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/**
 * Turn a grid path into tracks and vias: one polyline per run on the same
 * layer (straight stretches merged into one segment), a via where the layer
 * changes.
 */
export function pathToCopper(g: RoutingGrid, net: string, path: readonly number[]): { traces: Trace[]; vias: Via[]; length: number; bends: number } {
  const traces: Trace[] = [];
  const vias: Via[] = [];
  let length = 0;
  let bends = 0;
  let run: Point[] = [];
  let runLayer = g.layerOf(path[0]!);
  const flush = () => {
    if (run.length >= 2) {
      const pts = straighten(run);
      bends += pts.length - 2;
      for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
      traces.push({ net, layer: runLayer === 0 ? 'top' : 'bottom', points: pts });
    }
  };
  for (let s = 0; s < path.length; s++) {
    const cell = path[s]!;
    const layer = g.layerOf(cell);
    const at = round(g.centre(cell));
    if (layer !== runLayer) {
      flush();
      vias.push({ net, x: at.x, y: at.y });
      run = [];
      runLayer = layer;
    }
    run.push(at);
  }
  flush();
  return { traces, vias, length, bends };
}

/** Drop points in the middle of straight runs. */
function straighten(pts: Point[]): Point[] {
  const out: Point[] = [pts[0]!];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1]!;
    const b = pts[i]!;
    const c = pts[i + 1]!;
    const collinear = (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
    if (!collinear) out.push(b);
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

const round = (p: Point): Point => ({ x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 });
