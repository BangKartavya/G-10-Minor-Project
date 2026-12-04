/**
 * Congestion costs for PathFinder (negotiated-congestion routing, McMurchie
 * & Ebeling 1995, the router behind FPGA tools such as VPR).
 *
 * Nets may SHARE grid cells while they negotiate. Every cell has
 *   occ[c]   how many nets use it right now (capacity is 1)
 *   hist[c]  history: grows every iteration the cell is overused
 * and entering a cell costs
 *
 *   (base + hist[c]) · (1 + pres · occ[c])        base = 1 + bend/via/wrong-dir penalties
 *
 * `pres` (present-congestion factor) starts at 0 (everyone takes their best
 * path) and grows each iteration, so sharing gets ever dearer; `hist` makes a
 * cell that keeps being fought over expensive for good, so some net learns to
 * go round. Every cost is ≥ base ≥ 1, so A*'s Manhattan heuristic stays
 * admissible.
 *
 * A via takes more room than one cell: its footprint (cells another net's
 * track may not use) is every cell within via radius + clearance + w/2, and a
 * via is priced by the most congested cell within the distance
 * RoutingGrid.viaAllowed checks.
 */
import { LAYERS, type RoutingGrid } from './grid';

export class Congestion {
  readonly occ: Int32Array;
  readonly hist: Float64Array;
  /** Present-congestion factor; set by the router each iteration. */
  pres = 0;
  private readonly foot: [number, number][];
  private readonly reach: [number, number][];

  constructor(private readonly g: RoutingGrid) {
    this.occ = new Int32Array(LAYERS * g.N);
    this.hist = new Float64Array(LAYERS * g.N);
    const { viaDiameter, clearance, traceWidth } = g.rules;
    const rv = viaDiameter / 2;
    this.foot = offsets(rv + clearance + traceWidth / 2, g.pitch);
    this.reach = offsets(Math.max(rv + clearance + traceWidth / 2 + g.pitch / 2, 2 * rv + clearance), g.pitch);
  }

  /** Cost of the move from → dest (dest on the other layer = a via). Passed to A*. */
  readonly cost = (from: number, dest: number, base: number): number => {
    const { g } = this;
    if ((from >= g.N) === (dest >= g.N)) return (base + this.hist[dest]!) * (1 + this.pres * this.occ[dest]!);
    let o = 0;
    let h = 0;
    this.around(from % g.N, this.reach, (k) => {
      o = Math.max(o, this.occ[k]!);
      h = Math.max(h, this.hist[k]!);
    });
    return (base + h) * (1 + this.pres * o);
  };

  /** All cells a net's paths take up (each once): path cells plus via footprints. */
  footprint(paths: readonly (readonly number[])[]): number[] {
    const { g } = this;
    const cells = new Set<number>();
    for (const path of paths) {
      for (let s = 0; s < path.length; s++) {
        cells.add(path[s]!);
        const b = path[s + 1];
        if (b !== undefined && g.layerOf(b) !== g.layerOf(path[s]!)) this.around(path[s]! % g.N, this.foot, (k) => cells.add(k));
      }
    }
    return [...cells];
  }

  add(cells: readonly number[], delta: 1 | -1): void {
    for (const c of cells) this.occ[c]! += delta;
  }

  /** Cells used by more than one net. */
  overused(): number {
    let n = 0;
    for (const o of this.occ) if (o > 1) n++;
    return n;
  }

  /** End of an iteration: every overused cell remembers it. */
  addHistory(inc: number): void {
    for (let c = 0; c < this.occ.length; c++) if (this.occ[c]! > 1) this.hist[c]! += inc * (this.occ[c]! - 1);
  }

  /** Visit both layers' cells at the given offsets around a layer-0 cell. */
  private around(c: number, offs: readonly [number, number][], visit: (k: number) => void): void {
    const { W, H, N } = this.g;
    const ci = c % W;
    const cj = (c - ci) / W;
    for (const [di, dj] of offs) {
      const i = ci + di;
      const j = cj + dj;
      if (i < 0 || j < 0 || i >= W || j >= H) continue;
      for (let l = 0; l < LAYERS; l++) visit(l * N + j * W + i);
    }
  }
}

/** Grid offsets whose cell centre is closer than r to the centre cell. */
function offsets(r: number, pitch: number): [number, number][] {
  const k = Math.ceil(r / pitch);
  const out: [number, number][] = [];
  for (let dj = -k; dj <= k; dj++) for (let di = -k; di <= k; di++) if (Math.hypot(di, dj) * pitch < r) out.push([di, dj]);
  return out;
}
