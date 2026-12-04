# Presentation context

Raw material for the final project presentation (aim: ~10–12 slides, ~10 min).
Complete as of M9; update the numbers if the code changes.
Each section ≈ one slide; bullets are talking points, not slide text.

---

## 1. Title

- **RouteViz** — a KiCad-style schematic editor and PCB editor with an
  auto-router built on classic data structures and algorithms.
- CSE minor project, 4-member team. Runs entirely in the browser.

## 2. Problem & motivation

- Turning a circuit diagram into a printed circuit board means: deciding
  where each part goes (**placement**) and drawing copper paths that connect
  the right pins without touching anything else (**routing**).
- Done by hand it is slow; professional tools automate it with graph search
  and optimisation — exactly the DSA topics of the course.
- Goal: build the whole pipeline ourselves and *show* the algorithms working
  live, step by step.

## 3. What the user can do (feature tour)

- Draw a schematic like in KiCad: 10 parts, wires with bends, junctions,
  crossovers, undo/redo. ✅
- See the netlist and electrical rule errors live. ✅
- Load sample circuits (series LED, bridge rectifier). ✅
- Projects: autosave, projects list, export/import files, warning before
  losing unexported work. ✅
- PCB editor: through-hole footprints, board size, drag/rotate parts,
  freeze parts, live ratsnest, design rules, layers. ✅
- Router: A* or Lee, animated (heatmap of explored cells, live copper),
  play/pause/step/speed/skip/cancel, live stats. ✅
- Manual routing like KiCad (X, click corners, V for a via), live DRC with
  red preview and markers; select/delete tracks. ✅
- Rip-up and reroute when a net is blocked. ✅
- Auto place by simulated annealing, animated, with a cost chart; frozen
  parts stay put; seeded, so a run can be repeated exactly. ✅
- One click: ⚡ Auto Route = place + route, with one automatic retry. ✅
- Route only (keeps hand-drawn tracks), Clear tracks. ✅
- Export the board as SVG (layers as groups, real size) or PNG. ✅

## 4. Architecture

```
 Schematic editor ──► Netlist (Union-Find) ──► ERC
        │                    │
        ▼                    ▼
   (M4) Board + footprints ─► Ratsnest (Prim MST)
        │
        ▼
   (M7) Placement: simulated annealing
        │
        ▼
   (M5–6) Routing: A* / Lee / PathFinder on a 2-layer grid, rip-up & reroute ─► DRC
```

- `src/core/` = all algorithms, pure TypeScript, **zero libraries, no
  browser code** (enforced automatically by the type checker and linter).
- `src/ui/` = React + JointJS (schematic) + Konva (PCB): drawing only.
- Data flows one way: user action → pure function → new document → redraw.

## 5. Built from scratch vs. libraries

| From scratch (evaluated) | Library (not evaluated) |
|---|---|
| Union-Find, binary heap, Prim MST, PRNG | React (UI panels) |
| Netlist, ERC, schematic validator | JointJS (schematic drawing) |
| Ratsnest, pad/courtyard geometry, board checks | Konva (PCB drawing) |
| A*, Lee, rip-up & reroute | |
| Simulated annealing | Vite, Vitest, ESLint (tooling) |
| DRC geometry | |

## 6. DSA showcase (one slide each or a combined table)

| Structure / algorithm | Where it's used | Why this one | Cost |
|---|---|---|---|
| **Union-Find** (path compression + union by rank) | Building nets from wires and pins | Merging "connected" groups is exactly what it does | ~O(1) per op (α(n)) → netlist in linear time |
| **Prim's MST**, array version | Ratsnest airwires (live while dragging), order of connecting a net's pins | Pads form a complete graph; O(V²) beats heap/Kruskal there | O(V²) per net |
| **Binary heap** with lazy deletion + tie key | A* open set | No position index needed; same O(E log V) bound | O(log n) push/pop |
| **Seeded PRNG** (mulberry32) | Simulated annealing moves | Same seed → same placement → reproducible demo | O(1) |
| **A\*** over (cell, direction) states | Routing one connection | Manhattan-to-box heuristic is admissible → optimal for the penalties; about half Lee's expansions on the bridge sample | O(E log V) |
| **Lee (BFS wavefront)**, ring-buffer queue | Alternative router | Classic maze router, guaranteed shortest in steps | O(V + E) |
| **PathFinder** (negotiated congestion, FPGA routing) | Router option | Nets share cells at first; shared cells cost (base + history)·(1 + pres·occ), rising each iteration until none are shared | ≤ 40 iterations × A* per congested net |
| **Rip-up and reroute** | Nets the first pass can't route | Removes the nets in the failed net's area, routes it first, keeps the result only if more nets complete | ≤ 3 passes × reroutes |
| **Geometric DRC** (segment distances) | Shorts / clearance / board edge | Exact for H/V tracks, round and square pads; independent check of the router | O(n²) pairs |
| **Simulated annealing** | Component placement | Accepts some worse moves (e^(−Δ/T)) to escape local minima; incremental HPWL keeps each move cheap | O(moves × pins of moved parts' nets + parts) |

## 7. Interesting design decisions (good "why" slides)

- **The document is the truth, the canvas is a drawing.** Every edit is a
  pure function, so undo/redo is just "go back to the previous object".
- **Connections are explicit, never guessed from geometry.** A wire end says
  what it is attached to. So crossing wires can't accidentally connect, and
  the netlist is one Union-Find pass.
- **A whole wire is one node** in the Union-Find, so bends and junction
  positions don't affect the netlist at all.
- **Ground symbols behave like KiCad power symbols**: same label = same
  net anywhere on the sheet.
- **Lazy deletion instead of decrease-key** in the heap: less code, same
  complexity.
- **Samples are data**: adding one is dropping a JSON file in a folder.
- **Versioned file format with a migration chain**: every saved file says
  which version it is; old files are upgraded one step at a time, so work
  saved today still opens after later milestones add the board and routing.
- **Fail safe, never lose data**: a damaged saved project is set aside (kept)
  with a message instead of crashing; import never overwrites.
- **Routing grid = trace width + clearance** (good ECE slide): tracks on
  neighbouring cells are exactly one clearance apart, so the clearance rule
  is guaranteed by the grid itself. Pads need radius ≥ pitch/√2 to always
  contain a grid point; the rules panel checks this.
- **Footprints are data, from real KiCad libraries** (DIN0207, DO-41, TO-92,
  5 mm LED...), pad 1 square, KiCad pin numbering (diode pad 1 = cathode).
- **Clearance is exact on a grid**: pads/vias are stamped as discs of
  radius r + clearance + trace/2, and edges between cells have owners too,
  so a track can't slip diagonally between two other nets' corners.
- **Algorithms as generators**: the router yields after each expansion; a
  tiny scheduler runs it within an 8 ms budget per frame, so the UI never
  freezes and pause/step come for free.
- **Two independent checks**: the router guarantees clearance on its grid;
  the DRC re-measures the real geometry. Writing the DRC immediately found
  that square pads were stamped as circles (track corners could get too
  close): fixed in the grid.
- **Live DRC that stays fast**: while drawing, only the new track is
  checked against the board, not every pair again.
- **Annealing explained in one picture**: the cost chart — the grey current
  cost jumps around while hot, the blue best cost steps down, then both
  settle as it cools.
- **Incremental cost**: a move changes one or two parts, so only their nets
  and overlaps are recomputed (a test checks it always equals a full
  recompute).
- **Retry only when it can help**: unrouted nets carry a flag "blocked by
  other nets"; if the rules themselves are the problem, a new placement
  wouldn't help, so no retry.
- **One design, two views**: the schematic and the board are one document;
  a part added in the schematic appears beside the board, undo works across both.

## 8. Quality & testing

- Automated tests: **257** so far (update each milestone). Highlights:
  - MST checked against brute force (all spanning trees, n ≤ 6).
  - Heap order checked after every push/pop against a sorted list.
  - Both samples: exact expected nets; every ERC rule triggered on purpose.
  - Every sample file auto-checked (valid, straight wires, clean ERC).
  - Routed samples pass the geometric DRC (0 violations); 60 random crowded
    boards: no track/via violation even after rip-ups.
  - Export → import gives back exactly the same project; storage layer
    tested against an in-memory fake (including damaged data, full storage).
- Code review after every milestone: **87 issues found and fixed** so far
  (M0: 9, M1: 10, M2: 10, M3: 10, M4: 10, M5: 10, M6: 9, M7: 9, M8: 10). Good examples for a slide:
  - Switching git branches could make projects "disappear" (newer file
    format treated as damaged) → newer files are now left untouched.
  - Two browser tabs on one project overwrote each other → conflict copy.
  - Undo while drawing a wire could create a wire to a deleted part.
  - Switching samples drew a part with the wrong symbol (id reuse).
  - JointJS's crossover hops depended on drawing order → wrote our own.

## 9. Demo script (live)

1. Load **Bridge rectifier** → point out the hop where the AC wires cross.
2. Nets tab → click a net → its parts light up. "This is Union-Find."
3. Delete a wire → ERC shows the floating pin → click it → it's highlighted.
4. Undo. Draw a new wire with a bend and a junction.
5. Reload the page → the work is still there (autosave). Export → Import.
6. PCB Editor → drag parts onto the board → the ratsnest (MST) re-forms live.
   Freeze one part (lock) and show it can't move.
7. Router panel → Route with A* at low speed → the heatmap frontier heads
   for the target. Then Lee → a round wavefront, about twice the cells.
8. Press X, draw a track across another net's pad → it turns red, the DRC
   panel lists the short. Esc. Click a routed track, Del → its airwire returns.
9. Freeze one part, Auto place (seed 1) → parts slide into place around it,
   the cost chart settles. Route → far shorter tracks than by hand.
10. Fresh sample → ⚡ Auto Route: parts slide into place, then the routing
    heatmap and copper; summary says "Placed and fully routed".
11. Delete one track → Route only: only that connection is redone.
12. Export SVG, open it: layers are separate groups.

## 10. Challenges & lessons

- Library behaviour can leak into correctness: JointJS's hop drawing and
  junction anchors depended on drawing order and path length → replaced
  with small functions of our own that only use the model's geometry.
- Immutable data made undo trivial but needed care: never hand our arrays
  to a library that might change them.
- Writing a test for each rule up front caught sample-data mistakes early.
- A grid router gets clearance wrong at corners unless the edges between
  cells are tracked too, not only the cells.
- Annealing needs a sensible stop rule: stopping on "no new best" alone
  ended runs while still hot; it must also be cold (few moves accepted).
- An independent checker pays off: the DRC caught square-pad corners that
  the router's grid had treated as round.

## 11. Results

- Bridge rectifier (M5, hand placement): A* 11,352 nodes / 130 mm / 9 bends;
  Lee 20,975 nodes / 132 mm / 12 bends; both fully routed, 0 vias.
- After annealing (seed 1): HPWL 120.7 → 73.7 mm; routed 59 mm, 4 bends,
  6,480 A* nodes — less than half the hand placement's track length.
- One-click Auto Route (bridge rectifier, seed 1): fully routed on the first
  attempt, 61 mm, 0 vias, 5 bends, ~2 s animated. Both samples route fully
  and pass DRC in the automated tests; on cramped boards the retry rescues
  some cases (tested).

## 12. Future scope

See `docs/FUTURE_SCOPE.md`. For one slide: 45° routing; benchmark mode
(Lee vs Dijkstra vs A*); PathFinder tuning and congestion heatmap; SMD footprints and
more parts; Gerber/drill export for manufacturing; routing in a Web Worker.

## 13. Viva preparation

`docs/VIVA_NOTES.md` has short answers to the likely questions and the
numbers to remember; each team member should know one section well
(schematic + netlist, PCB + DRC, routing, placement).

---

## Screenshots to capture (keep in `docs/img/` when taken)

- [ ] Bridge rectifier schematic with the crossover hop (M2)
- [ ] Nets tab with a net highlighted (M2)
- [ ] ERC tab with an issue highlighted (M2)
- [ ] Board with ratsnest and a frozen part (M4)
- [ ] A* heatmap mid-route (M5)
- [ ] Annealing cost chart (M7)
- [ ] Fully routed board (M8)
