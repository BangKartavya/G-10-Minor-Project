/**
 * Automatic placement by simulated annealing.
 *
 * State: the position and rotation of every MOVABLE part (frozen parts are
 * fixed obstacles). Cost:
 *
 *   cost = Σ HPWL(net)  +  λ · Σ overlap area of courtyards (all pairs)
 *
 * HPWL (half-perimeter of the box around a net's pads) is the standard
 * quick estimate of wire length. Parts always stay inside the board (moves
 * are clamped), so "outside the board" never needs a cost term.
 *
 * Moves: shift one part (range shrinks as it cools), swap two parts, rotate
 * one part 90°. A move that lowers the cost is always taken; one that raises
 * it by Δ is taken with probability e^(−Δ/T), so early on (T high) the search
 * can climb out of local minima, and later it settles.
 *
 * Incremental cost: a move changes one or two parts, so only the nets on
 * their pads and their overlaps with others are recomputed:
 * O(pins of those nets + parts) per move instead of O(everything).
 *
 * Schedule: T0 is set so ~80 % of uphill moves are accepted at the start
 * (from sampled moves); T ← α·T after `movesPerTemp` moves; stop when T falls
 * below T0/1000, or the search is frozen (under 5 % of moves accepted) and the
 * best cost hasn't improved for STALL temperatures. The
 * best state ever seen is returned. Seeded (mulberry32): same seed → same result.
 */
import type { FootprintDef } from '../model/footprints';
import { rotatePoint } from '../model/symbols';
import type { Rotation } from '../model/types';
import type { Netlist } from '../schematic/netlist';
import { mulberry32 } from '../util/prng';
import { checkBoard } from '../pcb/boardCheck';
import { footprintOf, snapMm } from '../pcb/geometry';
import type { Design, Placement } from '../pcb/types';
import { PLACEMENT_GRID } from '../pcb/types';

export interface AnnealOptions {
  seed: number;
  /** Extra mm added around every courtyard (a retry can ask for more room between parts). */
  inflate?: number;
  /** Overlap penalty per mm² (in mm of wire). */
  overlapWeight?: number;
  /** Cooling factor per temperature step. */
  alpha?: number;
  /** Moves per temperature, per movable part. */
  movesPerPart?: number;
}

export interface AnnealStats {
  iteration: number;
  temperature: number;
  cost: number;
  bestCost: number;
  hpwl: number;
  overlap: number;
  /** Share of moves accepted at the current temperature. */
  acceptRate: number;
  /** One point per temperature step, for the cost chart. */
  history: { iteration: number; cost: number; best: number; temperature: number }[];
}

export interface AnnealResult {
  placements: Placement[];
  stats: AnnealStats;
  /** Set when the best layout still has overlapping parts (board too small or too crowded). */
  warning: string | null;
}

const STALL = 15;
const FROZEN_RATE = 0.05;
const T_END_RATIO = 1e-3;
/** Legalization: overlap weight (mm of wire per mm²) and move budget per movable part. */
const LEGALIZE_WEIGHT = 1e6;
const LEGALIZE_MOVES_PER_PART = 400;
const DEFAULTS ={ inflate: 0, overlapWeight: 10, alpha: 0.92, movesPerPart: 30 };

export const emptyAnnealStats = (): AnnealStats => ({ iteration: 0, temperature: 0, cost: 0, bestCost: 0, hpwl: 0, overlap: 0, acceptRate: 0, history: [] });

/** Why automatic placement can't start (empty = it can). */
export function placementProblems(d: Design, inflate = 0): string[] {
  const problems = checkBoard(d).filter((i) => i.severity === 'error').map((i) => i.message);
  const kinds = new Map(d.schematic.components.map((c) => [c.id, c.kind]));
  const { width, height } = d.pcb.board;
  if (d.pcb.placements.length === 0) return ['There are no parts to place.'];
  if (d.pcb.placements.every((p) => p.frozen)) problems.push('All parts are frozen: nothing to place.');
  let area = 0;
  for (const p of d.pcb.placements) {
    const { w, h } = footprintOf(kinds.get(p.compId)!).courtyard;
    area += (w + 2 * inflate) * (h + 2 * inflate);
    const fits = (w <= width && h <= height) || (h <= width && w <= height); // either orientation
    if (!p.frozen && !fits) {
      problems.push(`The board (${width} × ${height} mm) is too small for one of the parts.`);
      break;
    }
  }
  if (area > width * height) problems.push(`The parts need ${area.toFixed(0)} mm² but the board has only ${(width * height).toFixed(0)} mm². Make the board bigger.`);
  return problems;
}

interface Part {
  compId: string;
  frozen: boolean;
  fp: FootprintDef;
  x: number;
  y: number;
  rot: Rotation;
  nets: number[]; // nets with ≥ 2 pads that this part has a pad on
}

export class Annealer {
  readonly parts: Part[];
  private readonly netPins: { part: number; dx: number; dy: number }[][];
  private readonly netCost: Float64Array;
  private readonly movable: number[];
  private readonly W: number;
  private readonly H: number;
  private readonly inflate: number;
  /** Overlap weight; legalization raises it so that any overlap outweighs any wire length. */
  lambda: number;
  hpwl = 0;
  overlap = 0;

  constructor(d: Design, netlist: Netlist, opts: { inflate: number; overlapWeight: number }) {
    this.W = d.pcb.board.width;
    this.H = d.pcb.board.height;
    this.inflate = opts.inflate;
    this.lambda = opts.overlapWeight;
    const comps = new Map(d.schematic.components.map((c) => [c.id, c]));
    const index = new Map<string, number>();
    this.parts = d.pcb.placements.map((p, i) => {
      index.set(p.compId, i);
      return { compId: p.compId, frozen: p.frozen, fp: footprintOf(comps.get(p.compId)!.kind), x: p.x, y: p.y, rot: p.rot, nets: [] };
    });
    this.netPins = [];
    for (const net of netlist.nets) {
      const pins = net.pins.flatMap((pin) => {
        const i = index.get(pin.compId);
        if (i === undefined) return []; // ground symbols: no footprint
        const fp = this.parts[i]!.fp;
        const pad = fp.pads.find((x) => x.num === fp.pinToPad[pin.pinId])!;
        return [{ part: i, dx: pad.x, dy: pad.y }];
      });
      if (pins.length < 2) continue;
      const n = this.netPins.length;
      this.netPins.push(pins);
      for (const p of new Set(pins.map((q) => q.part))) this.parts[p]!.nets.push(n);
    }
    this.netCost = new Float64Array(this.netPins.length);
    this.movable = this.parts.flatMap((p, i) => (p.frozen ? [] : [i]));
  }

  get cost(): number {
    return this.hpwl + this.lambda * this.overlap;
  }
  get movableCount(): number {
    return this.movable.length;
  }

  // ------------------------------------------------------------ geometry

  /** Courtyard half-sizes of part i in its current rotation, inflated. */
  private half(i: number): [number, number] {
    const p = this.parts[i]!;
    const { w, h } = p.fp.courtyard;
    const [a, b] = p.rot % 2 === 0 ? [w, h] : [h, w];
    return [a / 2 + this.inflate, b / 2 + this.inflate];
  }

  private overlapOf(i: number, j: number): number {
    const a = this.parts[i]!;
    const b = this.parts[j]!;
    const [ax, ay] = this.half(i);
    const [bx, by] = this.half(j);
    const dx = Math.min(a.x + ax, b.x + bx) - Math.max(a.x - ax, b.x - bx);
    const dy = Math.min(a.y + ay, b.y + by) - Math.max(a.y - ay, b.y - by);
    return dx > 0 && dy > 0 ? dx * dy : 0;
  }

  private netHpwl(n: number): number {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const pin of this.netPins[n]!) {
      const p = this.parts[pin.part]!;
      const o = rotatePoint({ x: pin.dx, y: pin.dy }, p.rot); // same rotation as padWorld
      const x = p.x + o.x;
      const y = p.y + o.y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return x1 - x0 + (y1 - y0);
  }

  /** Overlap of the parts in `set` with everything (pairs inside the set counted once). */
  private overlapTouching(set: readonly number[]): number {
    let s = 0;
    for (let k = 0; k < set.length; k++) {
      const i = set[k]!;
      for (let j = 0; j < this.parts.length; j++) {
        if (j === i) continue;
        const inSet = set.indexOf(j);
        if (inSet >= 0 && inSet < k) continue; // already counted from the other side
        s += this.overlapOf(i, j);
      }
    }
    return s;
  }

  /** Recompute everything from scratch (start, and in tests to check the incremental sums). */
  fullCost(): { hpwl: number; overlap: number } {
    let hpwl = 0;
    for (let n = 0; n < this.netPins.length; n++) hpwl += this.netCost[n] = this.netHpwl(n);
    let overlap = 0;
    for (let i = 0; i < this.parts.length; i++) for (let j = i + 1; j < this.parts.length; j++) overlap += this.overlapOf(i, j);
    this.hpwl = hpwl;
    this.overlap = overlap;
    return { hpwl, overlap };
  }

  /** Does part i's (real) courtyard fit on the board in its current rotation? */
  fits(i: number): boolean {
    const [hx, hy] = this.half(i);
    return 2 * (hx - this.inflate) <= this.W + 1e-9 && 2 * (hy - this.inflate) <= this.H + 1e-9;
  }

  /** Keep part i's (inflated) courtyard on the board, on the placement grid. */
  private clamp(i: number): void {
    const p = this.parts[i]!;
    const [hx, hy] = this.half(i);
    const g = PLACEMENT_GRID;
    const lo = (h: number) => Math.ceil((h - this.inflate) / g - 1e-9) * g;
    const hi = (size: number, h: number) => Math.floor((size - h + this.inflate) / g + 1e-9) * g;
    p.x = snapMm(Math.min(Math.max(p.x, lo(hx)), Math.max(lo(hx), hi(this.W, hx))));
    p.y = snapMm(Math.min(Math.max(p.y, lo(hy)), Math.max(lo(hy), hi(this.H, hy))));
  }

  // ------------------------------------------------------------ initial placement

  /**
   * Greedy start: biggest parts first, each at the first spot (row by row)
   * where it overlaps nothing placed so far (frozen parts included); if
   * there is none, the board centre (annealing sorts it out). Spots are
   * scanned in steps of about half the part's short side, not every grid
   * point: O(board / part size) spots per part.
   */
  initialPlacement(): void {
    const placed = this.parts.flatMap((p, j) => (p.frozen ? [j] : []));
    const order = [...this.movable].sort((a, b) => {
      const [ah, aw] = [this.parts[a]!.fp.courtyard.h, this.parts[a]!.fp.courtyard.w];
      const [bh, bw] = [this.parts[b]!.fp.courtyard.h, this.parts[b]!.fp.courtyard.w];
      return bw * bh - aw * ah || a - b;
    });
    const g = PLACEMENT_GRID;
    for (const i of order) {
      const p = this.parts[i]!;
      p.rot = 0;
      if (!this.fits(i)) p.rot = 1;
      const [hx, hy] = this.half(i);
      const step = g * Math.max(1, Math.floor(Math.min(hx, hy) / g));
      let found = false;
      for (let y = 0; y <= this.H && !found; y += step) {
        for (let x = 0; x <= this.W && !found; x += step) {
          p.x = x;
          p.y = y;
          this.clamp(i);
          if (p.x !== snapMm(x) || p.y !== snapMm(y)) continue; // clamped: this spot doesn't fit
          found = placed.every((j) => this.overlapOf(i, j) === 0);
        }
      }
      if (!found) {
        p.x = this.W / 2;
        p.y = this.H / 2;
        this.clamp(i);
      }
      placed.push(i);
    }
    this.fullCost();
  }

  // ------------------------------------------------------------ moves

  /**
   * Make a random move and return its cost change plus an undo function.
   * `range` = how far (mm) a shift may go.
   */
  move(rng: ReturnType<typeof mulberry32>, range: number): { delta: number; undo: () => void } {
    const m = this.movable;
    const r = rng.next();
    let touched: number[];
    const a = m[rng.int(m.length)]!;
    if (r < 0.25 && m.length >= 2) {
      let b = m[rng.int(m.length - 1)]!;
      if (b === a) b = m[m.length - 1]!; // pick another part, uniformly
      touched = [a, b];
    } else touched = [a];

    const saved = touched.map((i) => ({ i, x: this.parts[i]!.x, y: this.parts[i]!.y, rot: this.parts[i]!.rot }));
    const nets = [...new Set(touched.flatMap((i) => this.parts[i]!.nets))];
    const oldNet = nets.map((n) => this.netCost[n]!);
    const oldOverlap = this.overlapTouching(touched);
    const [oldHpwl, oldTotalOverlap] = [this.hpwl, this.overlap];

    if (touched.length === 2) {
      const [p, q] = [this.parts[touched[0]!]!, this.parts[touched[1]!]!];
      [p.x, q.x] = [q.x, p.x];
      [p.y, q.y] = [q.y, p.y];
    } else if (r < 0.4) {
      const p = this.parts[a]!;
      p.rot = ((p.rot + 1) % 4) as Rotation;
      if (!this.fits(a)) p.rot = saved[0]!.rot; // that way round it doesn't fit on the board: no move
    } else {
      const p = this.parts[a]!;
      p.x += (rng.next() * 2 - 1) * range;
      p.y += (rng.next() * 2 - 1) * range;
    }
    for (const i of touched) this.clamp(i);

    let dH = 0;
    nets.forEach((n, k) => {
      const v = this.netHpwl(n);
      dH += v - oldNet[k]!;
      this.netCost[n] = v;
    });
    const dO = this.overlapTouching(touched) - oldOverlap;
    this.hpwl += dH;
    this.overlap += dO;
    return {
      delta: dH + this.lambda * dO,
      undo: () => {
        for (const s of saved) Object.assign(this.parts[s.i]!, { x: s.x, y: s.y, rot: s.rot });
        nets.forEach((n, k) => (this.netCost[n] = oldNet[k]!));
        this.hpwl = oldHpwl;
        this.overlap = oldTotalOverlap;
      },
    };
  }

  snapshot(): { x: number; y: number; rot: Rotation }[] {
    return this.parts.map((p) => ({ x: p.x, y: p.y, rot: p.rot }));
  }
}

/**
 * Anneal the design's placement. A generator that yields after every move
 * (the UI runs it a few hundred moves per frame). `onState` is called ONCE
 * with the annealer's live parts array: it is consistent whenever the
 * generator has yielded, so a viewer can read it every frame without copies.
 */
export function* anneal(
  d: Design,
  netlist: Netlist,
  options: AnnealOptions,
  stats: AnnealStats = emptyAnnealStats(),
  onState: (parts: readonly { compId: string; x: number; y: number; rot: Rotation }[]) => void = () => {},
): Generator<void, AnnealResult> {
  const o = { ...DEFAULTS, ...options };
  const rng = mulberry32(o.seed);
  const s = new Annealer(d, netlist, { inflate: o.inflate, overlapWeight: o.overlapWeight });
  s.initialPlacement();
  onState(s.parts);

  const span = Math.max(d.pcb.board.width, d.pcb.board.height);
  // T0: average uphill Δ of sampled moves, so that e^(−avg/T0) = 0.8.
  let up = 0;
  let ups = 0;
  for (let k = 0; k < 20 * Math.max(1, s.movableCount); k++) {
    const mv = s.move(rng, span / 2);
    if (mv.delta > 0) {
      up += mv.delta;
      ups++;
    }
    mv.undo();
  }
  const T0 = ups ? -(up / ups) / Math.log(0.8) : 1;
  const movesPerTemp = Math.max(100, o.movesPerPart * s.movableCount);

  let T = T0;
  let best = s.snapshot();
  let bestCost = s.cost;
  let stall = 0;
  Object.assign(stats, { temperature: T, cost: s.cost, bestCost, hpwl: s.hpwl, overlap: s.overlap, history: [{ iteration: 0, cost: s.cost, best: bestCost, temperature: T }] });

  // Stalling only ends the run once it has cooled (few moves accepted): early on the best
  // layout often stays the start while the search wanders, which is the point of high T.
  while (T > T0 * T_END_RATIO && !(stall >= STALL && stats.acceptRate < FROZEN_RATE) && s.movableCount > 0) {
    let accepted = 0;
    const before = bestCost;
    // The shift range shrinks with the temperature: big jumps early, fine tuning late.
    const range = Math.max(PLACEMENT_GRID, (span / 2) * Math.sqrt(T / T0));
    for (let k = 0; k < movesPerTemp; k++) {
      const mv = s.move(rng, range);
      if (mv.delta <= 0 || rng.next() < Math.exp(-mv.delta / T)) {
        accepted++;
        if (s.cost < bestCost - 1e-9) {
          bestCost = s.cost;
          best = s.snapshot();
        }
      } else mv.undo();
      stats.iteration++;
      stats.cost = s.cost;
      stats.hpwl = s.hpwl;
      stats.overlap = s.overlap;
      stats.bestCost = bestCost;
      yield;
    }
    s.fullCost(); // re-sync the running totals: no floating-point drift over many moves
    stats.acceptRate = accepted / movesPerTemp;
    stats.history.push({ iteration: stats.iteration, cost: s.cost, best: bestCost, temperature: T });
    stall = bestCost < before - 1e-9 ? 0 : stall + 1;
    T *= o.alpha;
    stats.temperature = T;
  }

  // Back to the best layout seen.
  best.forEach((b, i) => Object.assign(s.parts[i]!, b));
  s.fullCost();

  // Legalize. Overlap is only a soft penalty above (λ mm of wire per mm²), so the best layout
  // can keep a sliver of overlap whenever that saves more wire. Finish with greedy small moves
  // where overlap outweighs any wire length: each kept move removes overlap (or, at equal
  // overlap, shortens the wire), until none is left or the budget runs out (board really full).
  if (s.overlap > 1e-6) {
    s.lambda = LEGALIZE_WEIGHT;
    for (let k = 0; k < LEGALIZE_MOVES_PER_PART * s.movableCount && s.overlap > 1e-6; k++) {
      const mv = s.move(rng, PLACEMENT_GRID * 2 ** (k % 5)); // mostly nudges, some longer hops out of a wedge
      if (mv.delta > 0) mv.undo();
      stats.iteration++;
      stats.overlap = s.overlap;
      yield;
    }
    s.lambda = o.overlapWeight;
  }
  const final = s.fullCost();
  Object.assign(stats, { cost: s.cost, hpwl: final.hpwl, overlap: final.overlap, bestCost: s.cost });
  const offBoard = s.parts.filter((_, i) => !s.fits(i)).length;
  const placements = d.pcb.placements.map((p, i) => (p.frozen ? p : { ...p, x: s.parts[i]!.x, y: s.parts[i]!.y, rot: s.parts[i]!.rot }));
  return {
    placements,
    stats,
    warning: offBoard
      ? `${offBoard} part${offBoard > 1 ? 's do' : ' does'} not fit on the board. Make it bigger.`
      : final.overlap > 1e-6
        ? `Some parts still overlap (${final.overlap.toFixed(1)} mm²): the board is too crowded. Make it bigger or unfreeze parts.`
        : null,
  };
}
