/**
 * One-click Auto Route: place the parts (simulated annealing), then route
 * every net (A* / Lee with rip-up). If some nets stay unrouted because other
 * nets were in the way (not because of the rules), try once
 * more with a different seed and 1 mm of extra room around every part
 * (channels for tracks), and keep the better of the two attempts: fewer
 * unrouted nets, then shorter tracks.
 *
 * Existing tracks are cleared (the parts move, so they wouldn't fit).
 * A generator like its parts, so the UI can animate the whole pipeline.
 */
import { anneal, emptyAnnealStats, placementProblems, type AnnealStats } from './placement/anneal';
import type { Design, Placement, RouterSettings, Trace, Via } from './pcb/types';
import { emptyStats, routeBoard, type RouteResult, type RouteStats } from './routing/router';
import type { SearchSink } from './routing/search';
import type { Rotation } from './model/types';
import type { Netlist } from './schematic/netlist';

export const RETRY_INFLATE = 1; // mm added around each courtyard on the retry
export const RETRY_SEED_STEP = 7919; // a prime: the retry's sequence is unrelated to the first

export interface AutoStats {
  phase: 'placing' | 'routing' | 'done';
  attempt: number;
  place: AnnealStats;
  route: RouteStats;
}

export interface AutoResult {
  placements: Placement[];
  traces: Trace[];
  vias: Via[];
  unrouted: RouteResult['unrouted'];
  /** Which attempt was kept (1 or 2), and how many were made. */
  kept: number;
  attempts: number;
  /** Placement and routing figures of the kept attempt. */
  place: AnnealStats;
  route: RouteStats;
  warning: string | null;
}

export const emptyAutoStats = (): AutoStats => ({ phase: 'placing', attempt: 1, place: emptyAnnealStats(), route: emptyStats() });

export interface AutoHooks {
  sink: SearchSink;
  /** Called once per attempt with the annealer's live parts array (see anneal()). */
  onParts(parts: readonly { compId: string; x: number; y: number; rot: Rotation }[]): void;
  onCopper(traces: Trace[], vias: Via[]): void;
}

export function* autoRoute(d: Design, netlist: Netlist, settings: RouterSettings, seed: number, stats: AutoStats, hooks: AutoHooks): Generator<void, AutoResult> {
  const problems = placementProblems(d);
  if (problems.length) throw new Error(problems.join(' '));

  let best: AutoResult | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    stats.attempt = attempt;
    stats.phase = 'placing';
    stats.place = emptyAnnealStats();
    stats.route = emptyStats();
    hooks.onCopper([], []);
    const placed = yield* anneal(d, netlist, { seed: attempt === 1 ? seed : seed + RETRY_SEED_STEP, inflate: attempt === 1 ? 0 : RETRY_INFLATE }, stats.place, hooks.onParts);

    stats.phase = 'routing';
    const board: Design = { ...d, pcb: { ...d.pcb, placements: placed.placements, traces: [], vias: [] } };
    const routed = yield* routeBoard(board, netlist, settings, hooks.sink, stats.route, hooks.onCopper);
    const result: AutoResult = {
      placements: placed.placements,
      traces: routed.traces,
      vias: routed.vias,
      unrouted: routed.unrouted,
      kept: attempt,
      attempts: attempt,
      place: placed.stats,
      route: { ...routed.stats },
      warning: placed.warning,
    };
    if (!best || better(result, best)) best = result;
    best.attempts = attempt;
    // Retry only if a new placement could help: some net was blocked by other nets' copper.
    if (!best.unrouted.some((u) => u.blocked)) break;
  }
  stats.phase = 'done';
  return best!;
}

/** Fewer unrouted nets wins; then shorter total track. */
function better(a: AutoResult, b: AutoResult): boolean {
  if (a.unrouted.length !== b.unrouted.length) return a.unrouted.length < b.unrouted.length;
  return a.route.lengthMm < b.route.lengthMm;
}
