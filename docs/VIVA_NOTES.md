# Viva notes

Short answers to the questions examiners are likely to ask, with the file
to open if they want to see the code. Every algorithm named here is in
`src/core/` (pure TypeScript, no libraries) and has tests in `tests/`.

## The project in 30 seconds

RouteViz is a browser app for designing a small circuit board, like a
tiny KiCad: draw the **schematic** (10 parts), check it (**netlist**,
**ERC**), switch to the **PCB** view, and press **⚡ Auto Route**: the
parts are **placed** by simulated annealing and every connection is
**routed** by A* (or Lee) on a 2-layer grid, with rip-up and reroute. Every
step is animated and can be paused, stepped or skipped. A geometric **DRC**
checks the result independently. Tracks can also be drawn by hand.

Only rendering uses libraries (JointJS for the schematic, Konva for the
board, React for the panels). All data structures and algorithms are ours.

## Data structures and algorithms

| What | Where | Used for | Cost |
|---|---|---|---|
| Union-Find (path compression + union by rank) | `core/ds/unionFind.ts` | Netlist from wires; which pads copper already joins | ~O(1) per operation (inverse Ackermann) |
| Binary heap, lazy deletion, tie key | `core/ds/binaryHeap.ts` | A* open set | O(log n) push/pop |
| Prim's MST (array version) | `core/graph/mst.ts` | Ratsnest airwires; order of joining a net's pads | O(V²) per net |
| A* on (cell, direction) states | `core/routing/astar.ts` | Routing one connection | O(E log V) |
| Lee (BFS wavefront) | `core/routing/lee.ts` | Alternative router, for comparison | O(V + E) |
| Rip-up and reroute | `core/routing/router.ts` | Nets the first pass can't route | ≤ 3 passes |
| PathFinder (negotiated congestion) | `core/routing/congestion.ts`, `router.ts` | Router option: nets share cells, then negotiate them apart | ≤ 40 iterations × A* per congested net |
| Simulated annealing | `core/placement/anneal.ts` | Component placement | O(moves × local cost) |
| Geometric DRC | `core/pcb/drc.ts` | Shorts, clearance, board edge | O(n²) pairs (O(k·n) live) |
| mulberry32 PRNG | `core/util/prng.ts` | Reproducible annealing (seed) | O(1) |
| Generators + frame scheduler | `engine/scheduler.ts` | Animating any algorithm within 8 ms per frame | — |

## Likely questions

### Schematic and netlist

**How do you find the nets?** Union-Find. Elements = every pin, every
wire, one node per ground label. Each wire end says what it is attached to
(a pin, another wire, or nothing): union the wire with it. Each root is
one net. Wire bends and positions don't matter, only connections.
(`core/schematic/netlist.ts`)

**Why not detect connections from geometry?** Crossing wires would connect
by accident. A wire end that is *explicitly* on a pin or a junction is the
only connection, like KiCad. Crossings are drawn with a hop.

**What does the ERC check?** Floating pins, nets with one pin, no ground,
a source shorted by a single net, duplicate references, dangling wires.
(`core/schematic/erc.ts`)

### PCB basics (for ECE examiners)

**Why trace width + clearance as the grid pitch?** Track centres sit on
cell centres; two tracks in neighbouring cells are one pitch apart centre
to centre, so the copper gap is pitch − width = clearance exactly. The
grid makes the clearance rule hold by construction. (`core/pcb/rules.ts`)

**How do pads keep their clearance on a grid?** Each pad is stamped as a
disc (a square for pad 1) grown by clearance + half a track: cells AND the
edges between cells that come that close are reserved for the pad's own
net. Without the edges, a track could cut a corner between two cells and
pass too close. (`core/routing/grid.ts`)

**What are the two layers and vias?** F.Cu (top) and B.Cu (bottom).
Through-hole pads exist on both; a via is a plated hole joining the layers.
A* charges a via penalty, so it only changes layers when it saves work.
Top prefers horizontal and bottom vertical runs (a small penalty), the
usual two-layer convention that reduces crossings.

**What is the ratsnest?** The straight "airwires" still to be routed: an
MST over each net's pads (or over groups of pads already joined by copper).

**Why only horizontal and vertical tracks?** It keeps the grid exact and
the DRC simple. 45° routing is in `FUTURE_SCOPE.md`.

### Routing

**Why is A*'s heuristic admissible?** h = Manhattan distance to the
targets' bounding box. Every step costs at least 1, and penalties only add
cost, so h never overestimates: A* returns the cheapest path for the given
penalties. A test checks A* matches Lee's path length when penalties are 0.

**Why a (cell, direction) state?** A bend penalty depends on the direction
we arrived from; with cells alone two arrivals would wrongly share a cost.

**A* vs Lee?** Lee (BFS) explores in all directions, A* heads for the
target. On the bridge rectifier: A* 11,352 expanded cells vs Lee 20,975,
with fewer bends (9 vs 12) at about the same length (130 vs 132 mm). Both find
shortest paths; A* also respects
bend/via preferences.

**What is PathFinder?** The negotiated-congestion router from FPGA tools
(McMurchie & Ebeling 1995, used in VPR). First every net routes as if it
were alone, so nets overlap. Then each iteration reroutes the nets that
share cells with A*, where a cell costs (base + history) × (1 + pres × nets
using it): sharing gets dearer every iteration (pres grows) and cells that
stay contested get a permanent history cost, until no cell is shared. The
result is then committed with the same legality checks as A*. On the
Astable sample (50 × 30, seed 1): 8 iterations, all 11 nets, DRC clean.

**PathFinder vs rip-up?** Rip-up fixes a failure after the fact by removing
neighbours; PathFinder never lets an early net "own" a cell: everyone
competes and the one with the cheapest detour gives way. On our small
boards both complete the same nets (PathFinder costs 2–5× the expansions);
it shines on dense boards with many nets in the same channels.

**Why lazy deletion in the heap?** A* finds better costs for queued states.
Instead of decrease-key (needs a position index), we push again and skip
stale entries when popped. Same O(E log V), less code.

**How are multi-pin nets routed?** Pads are joined in Prim order; each new
connection searches from the WHOLE copper tree so far (multi-source), so
T-junctions appear naturally.

**What is rip-up and reroute?** If a net fails, the nets whose copper runs
through its area are removed, the failed net is routed first, then the
removed ones. The attempt is kept only if more nets end up routed, so the
board never gets worse.

**Which net goes first?** Shortest first by HPWL (half the perimeter of the
box around its pads): short nets have few alternatives and block little.

### Placement

**What does simulated annealing minimise?** Total HPWL (estimated wire
length) + 10 × overlapping courtyard area. Moves: shift, swap, rotate.

**Why accept worse moves?** With probability e^(−Δ/T). At high T the
search wanders out of local minima; as T falls it settles. T0 is set so
~80 % of uphill moves are accepted at first; T ← 0.92·T each step. The best
layout seen is returned.

**How is each move cheap?** Only the nets on the moved parts and their
overlaps are recomputed (incremental cost); a test checks this equals a
full recompute. Totals are re-synced every temperature (no float drift).

**What about frozen parts?** They are fixed obstacles: never moved, and
placement refuses to start if two overlap or one is off the board.

**Is it reproducible?** Yes: seeded PRNG. Same seed → same placement → same
routing (tested).

**Result?** Bridge rectifier HPWL ~121 mm (greedy start) → ~70 mm; routed
with ~60 mm of track instead of 130 mm for our hand placement.

### Auto Route, DRC, manual routing

**What does one-click Auto Route do?** Place, then route. If nets are
blocked by other nets, retry once with another seed and 1 mm more room
around parts, and keep the better attempt. (`core/autoRoute.ts`)

**Why a separate DRC if the grid is already correct?** It checks copper the
grid never saw (hand-drawn tracks, moved parts, imported files) and
double-checks the router. It found a real router bug: square pads had been
stamped as circles, so tracks could pass too close to their corners.

**How does the DRC measure?** Edge-to-edge gap between every pair of copper
items of different nets on a shared layer: segment–segment distance minus
half-widths; box distance for square pads. Negative = short, below the
clearance = violation. (`core/pcb/drc.ts`)

**How does manual routing work?** Click a pad to start, each click adds an
L-shaped piece, V adds a via and switches layer, clicking same-net copper
finishes. While drawing, only the new track is DRC-checked against the
board, so it stays fast.

### Software design

**Why is core code pure?** `tsconfig.core.json` compiles it without the DOM
library and ESLint bans package imports, so every algorithm runs in tests
with no browser and can be explained on its own.

**How does the animation not freeze the page?** Algorithms are generators
that yield after each step. A scheduler pulls steps inside
`requestAnimationFrame` for at most 8 ms per frame. Pause/step/skip/cancel
are just "pull none / one / many / stop".

**How does undo work?** The design is an immutable object; every edit makes
a new one. Undo = go back to the previous object (snapshot history, 100
steps). One Auto Route is one undo step.

**How are projects saved?** Autosave to localStorage (versioned file
format with migrations), export/import JSON, PNG/SVG export of the board.

**How was quality checked?** 257 automated tests (Vitest), strict
TypeScript, lint, and a code review after every milestone (87 issues found
and fixed).

## Numbers to remember

- Bridge rectifier, hand placement: A* 11,352 nodes / 130 mm / 9 bends;
  Lee 20,975 nodes / 132 mm / 12 bends.
- After annealing (seed 1): ~60 mm of track, 0 vias, ~5 bends, everything
  routed on the first attempt.
- ~4,000 lines of pure algorithm code in `src/core`, 257 tests.
