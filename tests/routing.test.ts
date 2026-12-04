import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/util/prng';
import { astar, NO_PENALTIES, type Penalties, type SearchResult } from '../src/core/routing/astar';
import { BLOCKED, RoutingGrid, segDist, segSegDist } from '../src/core/routing/grid';
import { lee } from '../src/core/routing/lee';
import { routeBoard, pathToCopper } from '../src/core/routing/router';
import { NULL_SINK } from '../src/core/routing/search';
import { movePlacements, setFrozen } from '../src/core/pcb/edit';
import { checkDrc } from '../src/core/pcb/drc';
import { netPads, ratsnest } from '../src/core/pcb/ratsnest';
import { syncPlacements } from '../src/core/pcb/sync';
import { DEFAULT_ROUTER, defaultPcb, type Design } from '../src/core/pcb/types';
import { buildNetlist } from '../src/core/schematic/netlist';
import { SAMPLES } from '../src/ui/samples';

/** Run a generator to the end (no animation) and return its result. */
function run<T>(gen: Generator<void, T>): T {
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
  }
}

// 1 mm pitch: trace 0.5 + clearance 0.5. A 20 x 20 mm board = 20 x 20 cells; the outer ring is the edge keepout.
const RULES = { traceWidth: 0.5, clearance: 0.5, viaDiameter: 0.8, viaDrill: 0.4 };
const grid = () => new RoutingGrid(20, 20, RULES);
const at = (g: RoutingGrid, i: number, j: number, layer = 0) => layer * g.N + j * g.W + i;
const moves = (r: SearchResult) => (r.path ? r.path.length - 1 : -1);
const wall = (g: RoutingGrid, i: number, layers: number[], gapRow = -1) => {
  for (let j = 0; j < g.H; j++) if (j !== gapRow) for (const l of layers) g.owner[at(g, i, j, l)] = BLOCKED;
};
const bendsOf = (g: RoutingGrid, path: number[]) => {
  let bends = 0;
  for (let s = 2; s < path.length; s++) {
    const [a, b, c] = [path[s - 2]!, path[s - 1]!, path[s]!];
    if (g.layerOf(a) === g.layerOf(b) && g.layerOf(b) === g.layerOf(c) && b - a !== c - b) bends++;
  }
  return bends;
};

describe('A* on the routing grid', () => {
  it('finds a shortest path on an open grid', () => {
    const g = grid();
    const r = run(astar(g, 0, [at(g, 2, 2)], [at(g, 9, 2)], NO_PENALTIES, NULL_SINK));
    expect(moves(r)).toBe(7);
  });

  it('goes around an obstacle through the gap', () => {
    const g = grid();
    wall(g, 5, [0, 1], 15);
    const r = run(astar(g, 0, [at(g, 2, 2)], [at(g, 9, 2)], NO_PENALTIES, NULL_SINK));
    expect(moves(r)).toBe(7 + 2 * 13); // down to row 15, through, back up
  });

  it('reports no path when walled off on both layers', () => {
    const g = grid();
    wall(g, 5, [0, 1]);
    expect(run(astar(g, 0, [at(g, 2, 2)], [at(g, 9, 2)], NO_PENALTIES, NULL_SINK)).path).toBeNull();
  });

  it('changes layer with a via when only the top layer is walled off', () => {
    const g = grid();
    wall(g, 10, [0]);
    const r = run(astar(g, 0, [at(g, 5, 10)], [at(g, 15, 10)], NO_PENALTIES, NULL_SINK));
    expect(r.path!.some((c) => g.layerOf(c) === 1)).toBe(true);
    expect(moves(r)).toBe(10 + 2); // 10 steps + via down + via up
  });

  it('a bend penalty picks a path with the fewest bends among the shortest', () => {
    const g = grid();
    const pen: Penalties = { bend: 5, via: 100, wrongDir: 0 };
    const r = run(astar(g, 0, [at(g, 3, 3)], [at(g, 12, 12)], pen, NULL_SINK));
    expect(moves(r)).toBe(18); // still shortest
    expect(bendsOf(g, r.path!)).toBe(1); // a single L
  });

  it('is admissible: same length as Lee (BFS) on random obstacle grids when penalties are 0', () => {
    const rng = mulberry32(5);
    for (let trial = 0; trial < 40; trial++) {
      const g = grid();
      for (let k = 0; k < 120; k++) g.owner[at(g, 1 + rng.int(18), 1 + rng.int(18), rng.int(2))] = BLOCKED;
      const src = at(g, 2, 2);
      const dst = at(g, 17, 17);
      g.owner[src] = -1;
      g.owner[dst] = -1;
      const a = run(astar(g, 0, [src], [dst], NO_PENALTIES, NULL_SINK));
      const b = run(lee(g, 0, [src], [dst], NULL_SINK));
      expect(moves(a), `trial ${trial}`).toBe(moves(b));
    }
  });

  it('expands fewer states than Lee on an open grid (the point of the heuristic)', () => {
    const g = grid();
    const a = run(astar(g, 0, [at(g, 2, 9)], [at(g, 17, 9)], NO_PENALTIES, NULL_SINK));
    const b = run(lee(g, 0, [at(g, 2, 9)], [at(g, 17, 9)], NULL_SINK));
    expect(a.expanded).toBeLessThan(b.expanded / 3);
  });
});

describe('Lee', () => {
  it('shortest path on a known grid, and backtrace stays connected', () => {
    const g = grid();
    wall(g, 7, [0, 1], 4);
    const r = run(lee(g, 0, [at(g, 3, 10)], [at(g, 12, 10)], NULL_SINK));
    expect(moves(r)).toBe(9 + 2 * 6);
    for (let s = 1; s < r.path!.length; s++) {
      const [a, b] = [r.path![s - 1]!, r.path![s]!];
      expect([1, g.W, g.N].includes(Math.abs(a - b))).toBe(true); // neighbours or a via
    }
  });
});

describe('grid clearance stamping', () => {
  it('blocks other nets from cells AND edges closer than r + c + w/2 to a pad, frees it for its own net', () => {
    const g = grid();
    const cells = g.stampDisc(3, 10, 10, 0.8, [0, 1]); // pad of net 3 at (10,10), r = 0.8
    expect(cells.length).toBeGreaterThan(0);
    const R = 0.8 + 0.5 + 0.25;
    for (let j = 0; j < g.H; j++) {
      for (let i = 0; i + 1 < g.W; i++) {
        const k = at(g, i, j);
        const a = g.centre(k);
        if (segDist(10, 10, a.x, a.y, a.x + g.pitch, a.y) < R) expect(RoutingGrid.passable(g.edgeE[k]!, 7)).toBe(false);
      }
    }
    expect(RoutingGrid.passable(g.owner[at(g, 10, 10)]!, 3)).toBe(true);
    expect(RoutingGrid.passable(g.owner[at(g, 10, 10)]!, 7)).toBe(false);
  });

  it('turns a path into one track per layer run plus a via', () => {
    const g = grid();
    const path = [at(g, 2, 2), at(g, 3, 2), at(g, 4, 2), at(g, 4, 2, 1), at(g, 4, 3, 1), at(g, 4, 4, 1)];
    const geo = pathToCopper(g, 'N', path);
    expect(geo.traces.map((t) => [t.layer, t.points.length])).toEqual([['top', 2], ['bottom', 2]]);
    expect(geo.vias).toEqual([{ net: 'N', x: 4.5, y: 2.5 }]);
    expect(geo.length).toBeCloseTo(4);
  });
});

// ---------------------------------------------------------------- whole boards

const sample = (name: string) => SAMPLES.find((s) => s.name === name)!.schematic;
/** Hand placements that fit the 50 × 30 mm default board. */
const PLACED: Record<string, Record<string, [number, number, 0 | 1]>> = {
  'Series LED': { BT1: [9, 15, 1], R1: [25, 8, 0], D1: [40, 15, 0] },
  'Bridge rectifier': { V1: [7, 15, 1], D1: [22, 4, 0], D2: [22, 10, 0], D3: [22, 18, 0], D4: [22, 25, 0], R1: [37, 15, 1], C1: [45, 15, 1] },
};
function placed(name: string): Design {
  let d = syncPlacements({ schematic: sample(name), pcb: defaultPcb() });
  const spec = PLACED[name]!;
  d = movePlacements(d, Object.entries(spec).map(([compId, [x, y]]) => ({ compId, x, y })));
  const rot1 = Object.entries(spec).filter(([, s]) => s[2] === 1).map(([id]) => id);
  d = { ...d, pcb: { ...d.pcb, placements: d.pcb.placements.map((p) => (rot1.includes(p.compId) ? { ...p, rot: 1 } : p)) } };
  return d;
}

describe.each(['astar', 'lee'] as const)('routing the samples (%s)', (algorithm) => {
  it.each(['Series LED', 'Bridge rectifier'])('%s: every net routed, clearance kept, ratsnest empty', (name) => {
    const d = placed(name);
    const n = buildNetlist(d.schematic);
    const result = run(routeBoard(d, n, { ...DEFAULT_ROUTER, algorithm }, NULL_SINK));
    expect(result.unrouted).toEqual([]);
    const routed: Design = { ...d, pcb: { ...d.pcb, traces: result.traces, vias: result.vias } };
    expect(ratsnest(routed, n)).toEqual([]);
    expect(checkDrc(routed, n)).toEqual({ violations: [], unrouted: 0 });
    expect(result.stats.netsRouted).toBe(result.stats.netsTotal);
  });
});

describe('router bookkeeping', () => {
  it('reports nets with parts off the board instead of routing them', () => {
    const d = syncPlacements({ schematic: sample('Series LED'), pcb: defaultPcb() }); // all in the staging row
    const r = run(routeBoard(d, buildNetlist(d.schematic), DEFAULT_ROUTER, NULL_SINK));
    expect(r.unrouted.map((u) => u.reason)).toEqual(Array(r.unrouted.length).fill('a part of this net is not on the board'));
    expect(r.traces).toEqual([]);
  });

  it('frozen parts are routed like any other', () => {
    const d = setFrozen(placed('Series LED'), new Set(['R1', 'D1']), true);
    const r = run(routeBoard(d, buildNetlist(d.schematic), DEFAULT_ROUTER, NULL_SINK));
    expect(r.unrouted).toEqual([]);
  });
});

describe('kept tracks on the grid (Route only)', () => {
  it('stampSegment claims exactly the cells within w/2 + c + w/2 of the track for its own net', () => {
    const g = grid(); // 1 mm pitch, w = c = 0.5: limit = 0.25 + 0.5 + 0.25 = 1.0 mm
    g.stampSegment(4, { x: 5.5, y: 10.5 }, { x: 14.5, y: 10.5 }, 0.25, 0);
    const own = (i: number, j: number, l = 0) => g.owner[at(g, i, j, l)];
    expect(own(10, 10)).toBe(4); // on the track
    expect(own(10, 9)).toBe(-1); // exactly 1.0 mm away: allowed for other nets
    expect(own(10, 10, 1)).toBe(-1); // other layer untouched
    expect(own(15, 10)).toBe(-1); // 1.0 mm past the end
    expect(own(3, 10)).toBe(-1);
    // An edge passing within the limit is claimed even when both its cells are not: none here,
    // but the edge from (10,9) to (11,9) runs 1.0 mm away: free.
    expect(g.edgeE[at(g, 10, 9)]).toBe(-1);
    expect(g.edgeE[at(g, 10, 10)]).toBe(4);
  });
});

describe('DRC (geometric, independent of the grid)', () => {
  const routedSample = (name: string) => {
    const d = placed(name);
    const n = buildNetlist(d.schematic);
    const r = run(routeBoard(d, n, DEFAULT_ROUTER, NULL_SINK));
    return { d: { ...d, pcb: { ...d.pcb, traces: r.traces, vias: r.vias } } as Design, n };
  };

  it('segment distance: crossing = 0, parallel = gap, point = point distance', () => {
    expect(segSegDist({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: -1 }, { x: 1, y: 1 })).toBe(0);
    expect(segSegDist({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 3 }, { x: 2, y: 3 })).toBe(3);
    expect(segSegDist({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 4 })).toBe(5);
  });

  it('an unrouted board has no violations, only unrouted connections', () => {
    const d = placed('Bridge rectifier');
    const n = buildNetlist(d.schematic);
    const r = checkDrc(d, n);
    expect(r.violations).toEqual([]);
    expect(r.unrouted).toBe(ratsnest(d, n).length);
  });

  it("a track across another net's pad is a short", () => {
    const { d, n } = routedSample('Series LED');
    const pad = netPads(d, n).find((x) => x.pads.length)!;
    const other = n.nets.find((x) => x.name !== pad.net)!.name;
    const t = { net: other, layer: 'top' as const, points: [{ x: pad.pads[0]!.at.x - 3, y: pad.pads[0]!.at.y }, { x: pad.pads[0]!.at.x + 3, y: pad.pads[0]!.at.y }] };
    const v = checkDrc({ ...d, pcb: { ...d.pcb, traces: [...d.pcb.traces, t] } }, n).violations;
    expect(v.some((x) => x.kind === 'short' && x.nets.includes(pad.net) && x.nets.includes(other))).toBe(true);
  });

  it('a track just inside the clearance is a clearance violation, just outside is fine', () => {
    const { d, n } = routedSample('Series LED');
    const { clearance: c, traceWidth: w } = d.pcb.rules;
    const pad = netPads(d, n).find((x) => x.pads.length)!;
    const p = pad.pads[0]!;
    const other = n.nets.find((x) => x.name !== pad.net)!.name;
    const at = (dy: number) => ({ ...d, pcb: { ...d.pcb, traces: [{ net: other, layer: 'bottom' as const, points: [{ x: p.at.x - 1, y: p.at.y + dy }, { x: p.at.x + 1, y: p.at.y + dy }] }] } });
    const limit = p.r + c + w / 2;
    expect(checkDrc(at(limit - 0.05), n).violations.map((x) => x.kind)).toEqual(['clearance']);
    expect(checkDrc(at(limit + 0.05), n).violations).toEqual([]);
  });

  it('same-net copper may overlap; layers are separate for tracks', () => {
    const { d, n } = routedSample('Series LED');
    const t0 = d.pcb.traces[0]!;
    const twin = { ...t0 };
    const otherNet = n.nets.find((x) => x.name !== t0.net)!.name;
    const below = { ...t0, net: otherNet, layer: t0.layer === 'top' ? ('bottom' as const) : ('top' as const), points: [t0.points[0]!, t0.points[1]!] };
    const v = checkDrc({ ...d, pcb: { ...d.pcb, traces: [...d.pcb.traces, twin, below] } }, n).violations;
    // The twin overlaps its own net: fine. The other-layer track only clashes with the pads at its ends.
    expect(v.every((x) => x.message.includes('pad'))).toBe(true);
  });

  it('square pad 1: a track past its corner is checked against the square, not a circle', () => {
    const { d, n } = routedSample('Series LED');
    const { clearance: c, traceWidth: w } = d.pcb.rules;
    const owner = netPads(d, n).find((x) => x.pads.some((p) => p.square))!;
    const sq = owner.pads.find((p) => p.square)!;
    const other = n.nets.find((x) => x.name !== owner.net)!.name;
    // A vertical track whose nearest point is diagonal from the corner, 0.1 mm closer than allowed.
    const off = sq.r + (c + w / 2 - 0.1) / Math.SQRT2;
    const t = { net: other, layer: 'top' as const, points: [{ x: sq.at.x + off, y: sq.at.y + off }, { x: sq.at.x + off, y: sq.at.y + off + 3 }] };
    const v = checkDrc({ ...d, pcb: { ...d.pcb, traces: [t] } }, n).violations;
    expect(v.filter((x) => x.between.includes('track')).map((x) => x.kind)).toEqual(['clearance']);
  });

  it('incremental mode reports only violations of the added copper', () => {
    const { d, n } = routedSample('Series LED');
    const pad = netPads(d, n).find((x) => x.pads.length)!;
    const other = n.nets.find((x) => x.name !== pad.net)!.name;
    const p = pad.pads[0]!.at;
    const bad = { net: other, layer: 'top' as const, points: [{ x: p.x - 3, y: p.y }, { x: p.x + 3, y: p.y }] };
    const broken = { ...d, pcb: { ...d.pcb, traces: [...d.pcb.traces, bad] } };
    const r = checkDrc(broken, n, { traces: [], vias: [] });
    expect(r).toEqual({ violations: [], unrouted: 0 }); // the board's own short isn't repeated
    expect(checkDrc(d, n, { traces: [bad], vias: [] }).violations.map((x) => x.kind)).toContain('short');
  });

  it('a via near the board edge is reported', () => {
    const { d, n } = routedSample('Series LED');
    const v = checkDrc({ ...d, pcb: { ...d.pcb, vias: [{ net: n.nets[0]!.name, x: 0.3, y: 10 }] } }, n).violations;
    expect(v.map((x) => x.kind)).toContain('edge');
  });
});

describe('rip-up and reroute', () => {
  // Random placements of the bridge rectifier on a cramped board with coarse rules: some nets
  // fail on the first pass. Overlapping parts give pad-to-pad violations (placement's fault);
  // tracks and vias must never violate anything, whatever rip-up did to the grid.
  const RULES_COARSE = { traceWidth: 0.8, clearance: 0.6, viaDiameter: 1.2, viaDrill: 0.6 };
  const trial = (seed: number) => {
    const r = mulberry32(seed);
    let d: Design = syncPlacements({ schematic: sample('Bridge rectifier'), pcb: { ...defaultPcb(), board: { width: 30, height: 20 }, rules: RULES_COARSE } });
    d = { ...d, pcb: { ...d.pcb, placements: d.pcb.placements.map((p) => ({ ...p, x: 4 + r.int(22), y: 4 + r.int(12), rot: r.int(4) as 0 | 1 | 2 | 3 })) } };
    const n = buildNetlist(d.schematic);
    const res = run(routeBoard(d, n, DEFAULT_ROUTER, NULL_SINK));
    const drc = checkDrc({ ...d, pcb: { ...d.pcb, traces: res.traces, vias: res.vias } }, n);
    return { res, copperViolations: drc.violations.filter((v) => !v.between.every((k) => k === 'pad')) };
  };

  it('keeps tracks and vias DRC-clean on 60 random crowded boards', () => {
    for (let seed = 1; seed <= 60; seed++) expect(trial(seed).copperViolations, `seed ${seed}`).toEqual([]);
  });

  it('recovers a net that the first pass could not route (seed 48)', () => {
    const { res } = trial(48);
    expect(res.stats.ripupsKept).toBeGreaterThan(0);
    expect(res.unrouted).toEqual([]);
  });
});
