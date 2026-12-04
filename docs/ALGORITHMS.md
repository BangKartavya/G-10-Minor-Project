# Algorithms

All implemented from scratch in `src/core/`. Sections are added per milestone.

## Union-Find (disjoint set) — `core/ds/unionFind.ts`

Purpose: build nets. Each pin / wire point is an element; each electrical
connection is a `union`. Elements sharing a root form one net.

```
find(x):  walk parent pointers to the root r; then re-point every node on the path to r
union(a,b): ra=find(a), rb=find(b); if equal return false
            attach the lower-rank root under the higher-rank root; bump rank on tie
```

- Path compression flattens trees on every `find`; union by rank keeps them
  shallow. Together: O(α(n)) amortised per operation (α ≤ 4 in practice).
- Storage: `Int32Array parent`, `Uint8Array rank` (rank ≤ log₂ n < 32).

### Netlist generation — `core/schematic/netlist.ts`

```
elements: every pin, every wire (one conductor = one node),
          one global node per distinct ground-symbol value ("GND", "AGND", ...)
for each wire w:      union(w, thing at end a), union(w, thing at end b)
                      (pin or another wire for a junction; a dangling end joins nothing)
for each ground symbol g: union(g's pin, global node of g.value)   # same value = same net
nets = sets that contain at least one pin
```

- A whole wire is one node, so bends and junction positions never matter:
  only *what is attached to what*. Crossing wires are never unioned.
- Net names are deterministic: the ground symbol's value (like KiCad power
  symbols), else `Net-(<first pin>)` with refs in natural order (R2 before
  R10). Drawing order does not change them. If duplicate references make two
  nets want one name, the later gets `#2`, so names are always unique ids.
- Cost: O((P + W)·α) for P pins and W wires.

### ERC — `core/schematic/erc.ts`

Each rule is a pure function `(schematic, netlist) → issues`:

| Rule | Condition | Why it matters |
|---|---|---|
| floating-pin | pin has no wire at all | part not in the circuit |
| single-pin-net | pin has wires, but they reach no other pin | open circuit |
| no-ground | no Ground symbol | no 0 V reference |
| source-short | both terminals of a battery / AC source on one net | dead short |
| duplicate-ref | two parts share a reference | ambiguous BOM / PCB |
| dangling-wire (warning) | a wire end attached to nothing | usually a leftover stub |

## Binary heap (priority queue) — `core/ds/binaryHeap.ts`

Purpose: the A* open set. Min-heap of `(key, tie, value)` in flat typed
arrays; node `i` has children `2i+1`, `2i+2`. Entries compare by `key`, then
by `tie` when keys are equal. A* uses `key = f` and `tie = −g`, so among
equal-f states the one deeper along its path (closer to the goal) is expanded
first — a straight search front instead of a wide diamond.

| Operation | Cost |
|---|---|
| push (sift up) | O(log n) |
| pop (sift down) | O(log n) |
| peek | O(1) |

**Lazy deletion instead of decrease-key.** When A* finds a cheaper cost for a
state already in the heap, it pushes the state again; when a popped entry is
already closed (or its key is stale) it is skipped. Decrease-key would need an
extra array mapping each state to its heap position, updated on every swap.
Lazy deletion adds at most one entry per relaxed edge, so the heap holds
O(E) entries and A* remains O(E log V) — same bound, less code.

## Minimum spanning tree (Prim) — `core/graph/mst.ts`

Purpose: ratsnest airwires and the connection order for multi-pin nets.

```
best[0]=0, best[others]=∞
repeat n times:
  u = vertex not in tree with smallest best[u]
  add u (and edge via[u]→u) to the tree
  for every v not in tree: if dist(u,v) < best[v]: best[v]=dist(u,v), via[v]=u
```

Pads of a net can all be connected to each other, so the graph is complete
(E = V(V−1)/2). Array-based Prim is O(V²), which is optimal for dense graphs;
Kruskal (O(E log E)) or heap-Prim (O(E log V)) would both be O(V² log V) here.

Tested against a brute force that tries every (n−1)-edge subset for n ≤ 6.

**Ratsnest (M4).** For each net, the vertices are its pads (position =
placement + pad offset rotated in 90° steps) and the weight is straight-line
distance. The MST edges are the airwires: the shortest set of connections
that still joins every pad of the net, which is the standard way PCB tools
show "still to be routed". Ground symbols have no pads and are skipped.
Bridge rectifier: nets of 3, 3, 4, 4 pads → 2 + 2 + 3 + 3 = 10 airwires.

## Routing grid — `core/routing/grid.ts`

The router searches a grid, not continuous space. Cell pitch:

```
pitch = trace width + clearance          (defaults: 0.4 + 0.25 = 0.65 mm)
```

Tracks run through cell centres, horizontally or vertically. Two tracks of
different nets in neighbouring cells are `pitch` apart centre to centre, so
the copper gap is `pitch − trace width = clearance`: the clearance rule holds
by construction. A pad must contain at least one cell centre to be
reachable; any circle of radius ≥ pitch/√2 does, wherever it sits, which is
why the rules panel warns when pads are smaller than that.

Cells are indexed `layer·W·H + j·W + i`. Each cell has an owner: FREE (−1),
BLOCKED (−2) or a net id. Pads and vias are round, so they are stamped as
discs: a cell is taken if its centre is within *r + clearance + trace/2* of
the pad centre, exactly the distance at which a track's edge would touch the
clearance zone. Square pads (pad 1) use the distance to the square instead. Each edge between neighbouring cells has an owner too, so a
track can't squeeze diagonally between two other nets' corners.

## A* — `core/routing/astar.ts`

State = (cell, direction of arrival), so a turn can be charged:

```
g(step) = 1 + bend·[direction changed] + via·[layer changed] + wrongDir·[against layer preference]
h(cell) = Manhattan distance to the targets' bounding box (0 inside)
```

h never overestimates (every step costs at least 1 and the box contains
every target), so A* returns an optimal path for those costs. Open set: our
binary heap keyed (f, −g): equal f prefers the deeper node, which keeps the
frontier small on open boards. Stale duplicates are skipped when popped
(lazy deletion). Multi-source: every cell of the net's existing copper
starts at g = 0, so later connections can branch from anywhere on the tree.

## Lee — `core/routing/lee.ts`

BFS from all sources at once; the queue is a ring buffer over a typed array.
The first target reached has the fewest steps. The backtrace prefers to
continue straight, which removes most of the bends BFS would otherwise
leave. No penalties, so it shows what the penalties in A* buy.

## Net order and connection order — `core/routing/router.ts`

Nets are routed shortest first by HPWL (half-perimeter of the pads' box):
short nets have little choice of path and block little. A net's pads are
joined in Prim MST order. A* vs Lee on the bridge rectifier: 11,352 vs
20,975 expansions, 9 vs 12 bends.

## Rip-up and reroute — `core/routing/router.ts`

After the first pass, for each failed net F:

1. victims = routed nets with copper inside F's pads' box + 3 mm;
2. build a fresh grid without F and the victims (pad stamps + every other
   net's paths; claims are order-independent, so rebuilding gives the same
   grid as building incrementally);
3. route F first, then the victims;
4. keep the trial only if the number of complete nets went up.

At most 3 passes, stopping early when a pass improves nothing. The board
can never get worse, and the run always ends. Each committed path's
geometry is cached, so redrawing all copper after a commit is cheap.

## PathFinder: negotiated congestion — `core/routing/congestion.ts`, `router.ts`

The FPGA routing algorithm (McMurchie & Ebeling, 1995; used by VPR). Rip-up
and reroute fixes conflicts after the fact, one net at a time; PathFinder lets
the nets **negotiate** who gets a contested cell.

```
grid = pads only (pads are hard obstacles; other nets' tracks are NOT)
occ[c] = nets using cell c,  hist[c] = 0,  pres = 0
repeat (at most 40 iterations):
    for each net (HPWL order):
        if it shares no cell with another net (and was routed before): keep it
        remove its cells from occ; route it with A* where entering c costs
            (base + hist[c]) · (1 + pres · occ[c])          base = 1 + penalties
        add its cells (path + via footprints) to occ
    if no cell has occ > 1: stop
    hist[c] += occ[c] − 1 for every overused cell;  pres = 0.5 · 1.5^(iteration−1)
commit each net's paths to the real grid, checking every cell, edge and via;
a net that doesn't fit is routed again normally; rip-up and reroute still follow
```

- **Iteration 1** (pres = 0): every net takes its best path as if alone, so
  nets overlap: this shows where the board is crowded.
- **Present cost** (pres · occ) rises each iteration: sharing gets dearer, and
  the net with the cheapest detour moves away first.
- **History cost** (hist) remembers cells that stay contested, so two nets
  can't keep swapping the same cell back and forth.
- Every cost is ≥ base ≥ 1, so the Manhattan heuristic stays admissible.
- A via takes more room than a cell: its footprint (cells within via radius
  + clearance + w/2, both layers) counts as used, and it is priced by the
  most congested cell within the distance the via rule checks.
- **The final commit** uses the same grid and checks as the other routers, so
  the copper is exactly as legal as A*'s (DRC clean on all samples).
- Cost: each iteration reroutes only the nets still sharing cells; on the
  samples 1–11 iterations, about 2–5× A*'s expansions. On these hand-sized
  boards it completes the same nets as A* + rip-up (128 tight-rule board/seed/order
  cases: 408 vs 411 unrouted nets in total, same wire length within 1 %);
  its strength is dense boards with many nets fighting for the same channels.

## DRC — `core/pcb/drc.ts`

Copper items: track segments (half-width w/2), vias and round pads (radius),
square pad 1 (half-side). For every pair of different nets sharing a layer:

```
round–round   gap = segment distance − hw₁ − hw₂
square–other  gap = box–segment distance − hw          (exact: both axis-aligned)
square–square gap = box–box distance                   (Minkowski sum of squares)
gap < 0 → short        0 ≤ gap < clearance → clearance violation
```

Segment distance = 0 if the segments cross, else the smallest of the four
endpoint-to-segment distances. Tracks/vias also need clearance + hw from the
board edge. All pairs: O(n²), fine for hand-sized boards. While drawing,
only the new track's items are paired with the board (O(k·n)).

## Manual routing — `core/pcb/manualRoute.ts`

A draft = net, layer, finished runs, vias, current points. A click adds an
L (longer axis first) from the last point to the snapped cursor (0.635 mm,
half the placement grid: every pad centre is on it); V finishes the current
run, adds a via, flips the layer. Ending on same-net copper commits the
draft as one edit. Connectivity (Union-Find in `connectivity.ts`) then
removes the airwire. Copper counts as joined wherever it touches: a track
through a pad, two same-layer tracks that touch or cross, a via on a track or
in a pad. (Only track *ends* used to count, so a router branch off the middle
of a track was reported as an unrouted connection.)

## One-click Auto Route — `core/autoRoute.ts`

```
attempt 1: anneal(seed)            → route
if some net is unrouted because other nets were in the way:
attempt 2: anneal(seed + 7919, courtyards + 1 mm) → route
keep the attempt with fewer unrouted nets, then shorter tracks
```

The extra millimetre around each part leaves channels for tracks between
parts. 7919 is a prime offset so the second random sequence has nothing in
common with the first.

## Route only (kept copper) — `core/routing/router.ts`

Existing tracks are stamped like pads (`stampSegment`: every cell or edge
whose centreline comes within w/2 + c + w/2 of the track is claimed by its
net), existing vias like pads. Union-Find (`padIslands`) groups the pads
that the kept copper already joins; each island acts as one pad in the MST
order, so only missing connections are routed.

## Step scheduler — `engine/scheduler.ts`

The router is a generator that yields after each expansion. `StepRunner`
pulls steps inside `requestAnimationFrame`: at most `stepsPerFrame` steps and
at most 8 ms per frame, leaving time to draw. Pause stops scheduling; Step
pulls one; Skip removes the step limit; Cancel calls `gen.return()`.

## Simulated annealing placement — `core/placement/anneal.ts`

```
cost = Σ_nets HPWL(net) + λ · Σ_pairs overlap(courtyard_i, courtyard_j)      (λ = 10 per mm²)

repeat until cold:
    for movesPerTemp moves:
        move = shift (60 %) | swap (25 %) | rotate (15 %)     — movable parts only
        Δ = cost change (incremental)
        accept if Δ ≤ 0 or rand < e^(−Δ/T), else undo
        remember the best layout seen
    T ← 0.92 · T
back to the best layout; if it still overlaps: legalize
```

- **Legalization**: λ makes overlap only a *soft* penalty, so the best
  layout may keep a sliver of overlap whenever that saves more than λ mm of
  wire per mm² (it did for ~1 seed in 3, on any board size). A final greedy
  pass with λ = 10⁶ (overlap outweighs any wire length) keeps only moves
  with Δ ≤ 0, shift range cycling 1.27 → 20 mm to escape wedged parts, until
  no overlap is left or 400 moves per part are spent (then the board is
  really too full and the warning stays).

- **Incremental Δ**: only the nets with a pad on the moved part(s) and the
  overlaps of those parts are recomputed: O(pins of those nets + parts).
  Totals are recomputed from scratch once per temperature (no float drift).
- **T0** = −avg(uphill Δ) / ln 0.8 from sampled moves: ~80 % of uphill
  moves accepted at the start.
- **Shift range** = half the board × √(T/T0), at least one grid step: big
  jumps early, fine-tuning late.
- **Stop**: T < T0/1000, or frozen (< 5 % accepted) with no new best for 15
  temperatures.
- **Constraints**: parts are clamped onto the board on the 1.27 mm grid; a
  rotation that wouldn't fit is not made; frozen parts are fixed obstacles.
- **Greedy start**: biggest first, first non-overlapping spot scanning in
  steps of about half the part's short side.

## Seeded PRNG (mulberry32) — `core/util/prng.ts`

`Math.random()` cannot be seeded, so annealing runs could not be reproduced.
mulberry32: 32-bit state, period 2³², a few integer ops per number.
