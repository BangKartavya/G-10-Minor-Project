# Milestone log

One section per milestone: what was built, key decisions, what the code
review fixed, and how to check it yourself. Updated at the end of every
milestone. Newest status first in the table.

| # | Milestone | Status | Branch | Tests |
|---|---|---|---|---|
| M0 | Scaffold + core data structures | ✅ done | `m0/scaffold-core-ds` | 20 |
| M1 | KiCad-style schematic editor | ✅ done | `m1/schematic-editor` | 59 |
| M2 | Netlist, ERC, sample library | ✅ done | `m2/netlist-erc-samples` | 91 |
| M3 | Save / load / autosave / projects list | ✅ done | `m3/persistence` | 126 |
| M4 | PCB editor: footprints, board, placement by hand, ratsnest | ✅ done (review: 10 fixed) | `m4/pcb-editor` | 168 |
| M5 | Routing grid, A*, Lee, live visualisation | ✅ done (review: 10 fixed) | `m5/router` | 189 |
| M6 | Rip-up & reroute, DRC, manual routing | ✅ done (review: 9 fixed) | `m6/drc-manual-routing` | 205 |
| M7 | Simulated-annealing placement + frozen parts | ✅ done (review: 9 fixed) | `m7/annealing` | 214 |
| M8 | One-click Auto Route with retry, PNG/SVG export | ✅ done (review: 10 fixed) | `m8/auto-route` | 229 |
| M9 | Final docs (viva notes, future scope) | ✅ done | `m9/final-docs` | 229 |
| M10 | PathFinder negotiated-congestion router | ✅ done | `main` | 257 |

Branches are stacked: each milestone branch starts from the previous one.
Nothing has been pushed or merged into `master` yet.

---

## M0 — Scaffold + core data structures

**Commits:** `a6ac46d` (build), `5040fe9` (review fixes)

**Built**
- Vite + React + TypeScript (strict, no `any`), Vitest, ESLint.
- **Purity guard for `src/core/`** (where all algorithms live): it is
  type-checked without browser types, and lint rejects any package import,
  re-export, `import()`, `require()` or JSX there. So every algorithm is
  provably independent of React/the browser and can be tested on its own.
- From-scratch data structures:
  - **Union-Find** (path compression + union by rank) — used for nets.
  - **Binary heap** on flat typed arrays, with **lazy deletion** instead of
    decrease-key, and a **tie key** so A* can prefer deeper states.
  - **Prim's MST**, the O(V²) array version (optimal for complete graphs) —
    for the ratsnest and multi-pin routing order.
  - **Seeded PRNG** (mulberry32) — makes annealing runs reproducible.

**Review (9 findings, all fixed):** the purity guard had bypasses; bad inputs
(NaN, out-of-range) were silently accepted instead of throwing; heap had no
tie-breaking; `.test.tsx` files were ignored; missing `.gitattributes`.

**Check it:** `npm test`, `npm run typecheck`, `npm run lint`.

---

## M1 — KiCad-style schematic editor

**Commits:** `77d85dc` (build), `0b591bb` (review fixes)

**Built**
- Schematic editor on **JointJS** (rendering library). A quick throwaway
  test first confirmed junctions, bends, crossover hops and JSON round trip.
- **The data model is the source of truth**, not the canvas. Every edit is
  a pure function `Schematic → Schematic`; the canvas redraws only what
  changed. Undo/redo = keeping old snapshots.
- **Connections are explicit**: a wire end is on a pin, on another wire
  (junction), or dangling. Wires that only cross are never connected.
- 10 parts, symbols ported from the old `version/v1` branch (battery
  polarity was wrong there and is fixed).
- KiCad-like UX: place (palette, drag-drop, Shift+letter, ghost preview with
  rotation), move, rotate (R), delete, wire tool (W / click a pin; click to
  bend, auto L-corners), junction dots, open-end circles, segment dragging,
  wires re-squared when parts move, grid snap (off/1/2/5/10), pan/zoom/fit,
  inspector for reference/value.
- Two custom JointJS plug-ins: our own **hop connector** (order-independent,
  replaced JointJS's built-in one which broke after undo) and a
  **junction anchor** measured on straight segments so hops never move junctions.

**Review (10 findings, all fixed):** undo during an unfinished wire could
save a wire attached to a deleted part; segment drag moved unrelated bends;
zero-length wires; Firefox zoom; middle-drag also moved parts; junction wires
went diagonal; stuck panning; empty undo steps; missing hops near bends;
invisible placement rotation.

**Check it:** `npm run dev` → draw a circuit; junction on a wire; delete the
parent wire; undo; rotate a part with wires attached.

---

## M2 — Netlist, ERC, sample library

**Commits:** `5d6a92a` (build), `193337d` (review fixes)

**Built**
- **Netlist with Union-Find**: elements are pins, wires (one wire = one
  conductor) and one global node per ground-symbol value. Union wire ↔ what
  its ends touch; ground pins ↔ their global node. Each set with a pin is a
  net. O((P + W)·α).
- Net names: ground symbol value (`GND`), else KiCad-style `Net-(R1-2)`;
  deterministic and always unique.
- **ERC** with 6 rules: floating pin, single-pin net, no ground, source
  short (battery or AC), duplicate reference, dangling wire (warning). One
  report per defect. A broken document shows as an ERC error, never a crash.
- **Validator** for untrusted JSON (samples now, file import in M3).
- **Samples as JSON files** in `samples/`: Series LED and AC Bridge
  rectifier. Adding a sample = dropping in a file; tests check every sample
  automatically (valid, straight wires, clean ERC).
- UI: Nets and ERC tabs (live, click to highlight + centre), Samples tab with
  thumbnails, loading is undoable.

**Review (10 findings, all fixed):** switching samples drew a part with the
wrong symbol (id reuse); vertex arrays shared with JointJS; duplicate net
names; a netlist error could blank the app; one bad sample stopped the app
starting; thumbnails off-centre; double ERC reports; wasted thumbnail work;
ground net ignored its label; dead code.

**Check it:** load each sample → Nets tab; delete a wire or rename R1 to D1
→ ERC tab updates; click an issue.

---

## M3 — Projects, autosave, import/export

**Commits:** `4203a10` (build), review-fix commit on top (see `git log m3/persistence`)

**Built**
- **Project file format** (`core/io/project.ts`): `{format, schemaVersion,
  meta, schematic, settings}`. Every file has a version number; older
  versions are upgraded step by step by a `MIGRATIONS` chain. Version 0 =
  a bare sample or schematic file, so those import too.
- **Autosave** to the browser ~0.8 s after each change, and immediately when
  leaving the page or switching projects. Reopening restores the last project.
- **Projects dialog**: open, rename, duplicate, delete (with confirmation),
  new project, each with a thumbnail. Rename the open project from the top bar.
- **Export / Import** `.routeviz.json` files (older `.pcbstudio.json` and `.routviz.json` exports import too). Import always creates a new
  project and never overwrites; invalid files are rejected with a message
  that says what is wrong.
- **"Not exported" indicator** (orange dot + note) and the browser's
  "Leave site?" warning when there are unexported changes.
- **Robustness**: a damaged saved project is moved to a `corrupt` key (not
  lost) with a notice; full storage gives a clear message; if the browser
  blocks storage, the app still works and says autosave is off.

**Review (10 findings, all fixed):**
- Projects from a newer app version (e.g. after switching git branches on
  the same localhost) were treated as damaged and hidden; now left untouched.
- Two tabs on one project silently overwrote each other; now the other tab's
  version is shown, and unsaved edits here become a "(conflict copy)" project.
- Store updated while the Projects dialog was rendering; hotkeys acted on the
  sheet behind the dialog; grid-snap changes counted as design changes; a
  malformed project file could import as a bare schematic; Export cleared the
  warning even when cancelled (now uses a real save dialog where available);
  storage used pretty JSON and re-read everything for names; session logic
  had no tests (now 12); import read errors / huge files weren't handled.

**Checked in the browser:** autosave + reload, duplicate, new project,
rename, damaged entry set aside with notice, two real tabs (edit in one
shows up in the other). Export (downloads a file) and Import (file picker)
were not clicked in the test browser: try them yourself.

**Check it:** edit → reload the page → still there. Projects → Duplicate,
Rename, Delete. Export, then Import that file → a second copy opens.

---

## M10 — PathFinder negotiated-congestion router

- New router option **PathFinder** (FPGA routing, McMurchie & Ebeling 1995):
  nets route on a pads-only grid and may share cells; each iteration
  reroutes the nets that share cells with A* priced by
  `(base + hist) · (1 + pres · occ)`, `pres` growing ×1.5 per iteration and
  `hist` growing on cells that stay overused, until none are shared (≤ 40
  iterations). Then a strict commit pass on the real grid (same legality as
  A*), normal reroute for any misfit, and rip-up as before.
- `core/routing/congestion.ts` (occupancy, history, via footprints), an
  optional cost hook in `astar.ts`, and `iterations` / `overused` stats shown
  in the Router panel. Works in one-click Auto Route too.
- Tests: `tests/pathfinder.test.ts` (cost formula, via pricing, footprints,
  history; all samples routed DRC-clean; overlaps after iteration 1 resolved;
  deterministic; Auto Route).

---

## M9 — Final documentation

- `docs/VIVA_NOTES.md`: the project in 30 seconds, a table of every data
  structure and algorithm with its file and cost, and short answers to
  likely questions (schematic, PCB basics for ECE examiners, routing,
  placement, DRC, software design), plus the numbers to remember.
- `docs/FUTURE_SCOPE.md`: 45° routing, a Lee/Dijkstra/A* benchmark mode,
  negotiated congestion, SMD, more parts, Gerber export, Web Worker, code
  splitting.
- README: quick start, docs index, final status. Production build checked.

---

## M8 — One-click Auto Route, Route only, export

**Built**
- **⚡ Auto Route** (`core/autoRoute.ts`): simulated-annealing placement,
  then routing (A*/Lee with rip-up), animated end to end (parts move, then
  the heatmap and copper). If nets stay unrouted **because other nets were
  in the way**, one retry with a new seed and 1 mm more room around every
  part; the better attempt is kept (fewer unrouted nets, then shorter
  tracks). Existing tracks are replaced; the whole thing is one undo step.
  Unrouted nets are listed with a reason.
- **Route only**: keeps every existing track and via (hand-drawn or from an
  earlier run) and routes only the missing connections. Kept copper is
  stamped on the grid as an obstacle for other nets; pads it already joins
  count as one island.
- **Place only**: the M7 annealer on its own.
- **Export**: **SVG** built from the design geometry (real size in mm, one
  group per layer: Edge.Cuts, B.Cu, F.Cu, Pads, Vias, Drills, F.Silkscreen)
  and **PNG** of the board as drawn (~20 px/mm, without editor overlays).
- Errors inside a running algorithm now end the run with a message instead
  of leaving the editor locked.

**Measured (bridge rectifier, seed 1, default board and rules):** placed
and fully routed on the first attempt: 61 mm of track, 0 vias, 5 bends,
~2 s animated. Route only after deleting one track: 2 tracks added
(22.7 mm), 2,952 nodes, everything else kept.

**Review fixed (10):** an exception in a run left the editor locked; Route
only didn't treat kept tracks as part of its stale check; the PNG included
selection highlights, DRC markers and airwires; the retry also ran when
the rules (not other nets) were the problem; a kept track over another
net's pad was blamed on the rules; Route-only stats read like board
totals; the SVG dropped parts on the board edge but kept their tracks; a
dead grid array; a direct test for kept-track stamping; M8 docs.

**Check it:** load a sample → PCB Editor → ⚡ Auto Route. Delete a track
(click it, Del) → Route only. Export SVG and open it in a browser.

---

## M7 — Automatic placement (simulated annealing)

**Built**
- **Annealer** (`core/placement/anneal.ts`). Cost = Σ HPWL over nets +
  10 × overlap area of courtyards. Moves: shift a part (range shrinks with
  temperature), swap two parts, rotate one. Frozen parts never move; parts
  always stay on the board.
- **Incremental cost**: a move recomputes only the nets on the moved parts'
  pads and their overlaps; totals are re-synced once per temperature.
- **Schedule**: T0 from sampled moves so ~80 % of uphill moves are accepted;
  T ← 0.92·T every 30 × (movable parts) moves; stops at T0/1000 or when
  frozen (< 5 % accepted) with no improvement for 15 temperatures. Best
  layout kept. **Seeded** (mulberry32): same seed → same placement.
- **Greedy start** around frozen parts (biggest parts first, first free spot).
- **Validation** before starting: frozen-part errors, a part that fits in
  neither orientation, more courtyard area than board, nothing to place.
- **Placement panel**: seed (🎲 for random), Auto place, the parts move live
  on the board, stats (iteration, temperature, cost, HPWL, overlap,
  acceptance) and a cost chart (current vs. best). One undo step; existing
  tracks are removed (they no longer fit); Cancel leaves everything as it was.
- Router and Placement panels share one set of run controls.

**Measured (bridge rectifier, seed 1, default board):** HPWL 120.7 mm
(greedy start) → 73.7 mm, ~17,000 moves, ~2.7 s animated. Routing it
afterwards: 59 mm of track, 4 bends, 6,480 A* expansions (hand placement:
130 mm, 9 bends, 11,352).

**Review fixed (9):** a rotation could push a part off the board; the
too-small check only compared short sides; a discarded result left parts
drawn at the wrong place; labels turned upside down during the animation;
node lookups per frame; the greedy start scanned every grid point; redundant
state callbacks; floating-point drift in the running cost; M7 docs.

**Check it:** load the bridge rectifier, PCB Editor → Auto place. Try a
frozen part (L) in the middle of the board: the others arrange around it.
Then Route.

---

## M6 — DRC, rip-up & reroute, manual routing

**Built**
- **DRC** (`core/pcb/drc.ts`): pure geometry on the copper, independent of
  the routing grid. Every pair of copper items of different nets sharing a
  layer (track segments, vias, pads; square pad 1 checked as a square) must
  be ≥ clearance apart edge to edge: overlap = **short**, smaller gap =
  **clearance** violation; tracks/vias too close to the **board edge**;
  plus a count of connections not routed yet. Runs live; listed in a DRC
  panel and marked with red ✕ on the board.
- **Rip-up and reroute** in the router: when a net fails, the nets whose
  copper runs through its area (box around its pads + 3 mm) are removed,
  the failed net is routed first, then the removed ones. Kept only if more
  nets end up complete, otherwise the board goes back as it was. Up to 3
  passes. The stats show attempts and kept ones.
- **Manual routing** (KiCad-like): **X** = Route tool. Click a pad, via or
  track to start; each click fixes an L-shaped piece (longer direction
  first) on a 0.635 mm grid; **V** drops a via and continues on the other
  layer; clicking copper of the same net finishes (or Enter / double-click);
  Esc cancels. The active layer (F.Cu / B.Cu) is shown in the toolbar.
- **Live DRC while drawing**: the track turns red when it would add a
  violation, with markers where.
- **Select / delete copper**: click a track or via (tracks win over parts
  inside a courtyard), Del deletes it. Each drawn track or deletion is one
  undo step.
- The grid now stamps square pads as squares, so the router keeps the exact
  clearance at pad corners too (found by the new DRC).

**Review fixed (9):** tracks inside courtyards couldn't be selected;
DRC markers drawn during a routing run; geometry recomputed for every path
after each connection (now cached per path); a rejected rip-up rebuilt an
unchanged grid; whole-board DRC on every mouse move (now only the draft is
checked); square pads were checked as circles (DRC, hit test,
connectivity, router grid); edge check keyed off a display string; a test
filtered DRC results by message text; M6 docs.

**Check it:** route the bridge rectifier, then press X and draw a track
across another net's pad: it turns red and the DRC panel lists the short.
Esc, then click a routed track and press Del: its airwire comes back.

---

## M5 — Router: grid, A*, Lee, live visualisation

**Built**
- **Routing grid** (`core/routing/grid.ts`): 2 layers, cell pitch = trace
  width + clearance. Every cell and every edge between neighbouring cells has
  an owner (free, blocked, or a net). Pads and vias are stamped as discs of
  radius *r + clearance + trace/2*, so any track centre outside the disc is
  far enough away: clearance is exact, not approximate.
- **A\*** (`astar.ts`): state = (cell, direction); cost = 1 per step + bend,
  via and wrong-direction penalties (top prefers horizontal, bottom vertical).
  Heuristic = Manhattan distance to the targets' bounding box: admissible, so
  paths are optimal for the chosen penalties. Open set = our binary heap,
  ties broken toward deeper nodes.
- **Lee** (`lee.ts`): BFS wavefront with a ring-buffer queue; backtrace
  prefers going straight. Shortest in steps, ignores penalties.
- **Router** (`router.ts`): nets ordered by HPWL (or longest first / fewest
  pins); each net's pads joined in Prim MST order; every later connection is
  a multi-source search from the whole copper tree so far (T-junctions come
  for free). Paths become tracks (straight runs merged) and vias.
- **Live visualisation**: the router is a generator; `engine/scheduler.ts`
  runs it inside animation frames (at most 8 ms and N steps per frame).
  Play / pause / step / speed / skip / cancel. Heatmap (one pixel per cell)
  shows explored cells; copper appears as each connection is committed.
- **Stats**: nets routed, nodes expanded, track length, vias, bends, time;
  a reason for each unrouted net.
- **Undo**: one route run = one undo step; Cancel leaves the board unchanged.
- **Project file version 3** (adds tracks, vias, router settings).

**Measured (bridge rectifier, default rules, same placement):**

| | A* | Lee |
|---|---|---|
| Nodes expanded | 11,352 | 20,975 |
| Track length | 130 mm | 132 mm |
| Bends | 9 | 12 |
| Vias | 0 | 0 |

A* explores about half the cells Lee does and makes fewer bends, because the
bend penalty is part of its cost.

**Review fixed (10):** result discarded if the design changed during the run
(another tab); editing unlocked if the panel unmounts mid-run; via check
cached per search instead of recomputed per expansion; search arrays reused
across connections; ratsnest hidden while routing; router settings no longer
fill the undo history; StepRunner tests; clearer reason when a pad is boxed
in by a neighbouring pad's clearance; tracks of deleted nets dropped on load;
M5 docs.

**Check it:** load the bridge rectifier, place the parts, then in the PCB
Editor's Router panel press Route. Slow the speed down to watch the A*
frontier; switch to Lee and compare the stats.

---

## M4 — PCB editor

**Commits:** see `git log m4/pcb-editor` (build); review pending

**Built**
- **PCB Editor tab** next to the Schematic Editor; both edit one design
  with **one undo history**. Drawn with **Konva**, in millimetres.
- **Footprint table as data** (`core/model/footprints.ts`): axial R/L/D,
  disc C, 5 mm LED, 2-pin terminal blocks for battery/AC source, 2-pin
  switch, TO-92 (E-B-C). Pad 1 square; diode/LED pad 1 = cathode.
- **Board** 50 × 30 mm by default, editable (10–300 mm).
- **Parts follow the schematic**: new parts wait in a staging row below the
  board; deleting a part removes its footprint (and Delete on the PCB removes
  it from the schematic).
- **Manual placement**: drag (1.27 mm grid), R rotate, Shift-click / box
  select, pan, zoom, fit.
- **Freeze**: L, right-click, toolbar or checkbox; frozen parts show a lock,
  can't be dragged or rotated; saved in the project.
- **Ratsnest** with Prim's MST per net, live while dragging.
- **Board check**: frozen part outside the board / frozen parts overlapping
  (errors), parts not yet on the board (warning).
- **Design rules** panel with the derived routing grid (trace + clearance)
  and validation (including "pads too small for this grid").
- **Layers** panel (outline, pads, silkscreen, courtyards, ratsnest; copper
  layers reserved for M6).
- **Project file version 2** (adds the PCB); M3 projects upgrade on load.

**Checked in the browser:** bridge rectifier → 7 footprints in the staging
row (ground has none), 10 airwires; drag D1 onto the board (snapped to
20.32, 10.16 mm); rotate; freeze V1 outside the board → lock + "V1 is frozen
outside the board" error + can't be dragged; undo; reload keeps placements.

**Check it:** load a sample → PCB Editor → drag parts onto the board, watch
the ratsnest; press L on a part and try to drag it; change the board size.

---

## Decisions log

| Decision | Why | When |
|---|---|---|
| Start fresh on `master`, keep old code on `version/v1` | Old structure didn't fit the plan; symbols reused | M0 |
| Only DSA from scratch; libraries for rendering | Evaluation is on the algorithms | Plan v2 |
| JointJS for the schematic, Konva for the PCB | JointJS has junctions/bends/hops/JSON; PCB needs heatmaps & layers | Plan v2 |
| 10 parts: R, C, L, DC battery, AC source, LED, diode, switch, ground, NPN | AC source needed for the bridge sample (the one optional extra) | Plan v2 |
| No net labels (for now) | KiCad-style wires already make the ERC rules distinct; auto names cover "net names" | M2 |
| Only horizontal/vertical routing; 45° in future scope | Keeps clearance provable on the grid | Plan v2 |
| Auto Route clears traces; "Route only" keeps them | Placement moves parts | Plan v2 |
| Cancel reverts; one Auto Route = one undo step | Default, unanswered question | Plan v2 |
| Walkthrough before each milestone; user approves or changes it | User wants one checkpoint per milestone | M3 |
| Undo history not saved across reloads | Like most editors; keeps files small | M3 |
| Import always creates a new project | Never overwrite work by accident | M3 |
| Projects stored per browser; Export/Import to move them | No backend by design | M3 |
| One design document (schematic + PCB), one undo history | Edits in either editor undo in order | M4 |
| Fixed 1.27 mm placement grid; one footprint per part type | Classic THT grid; no footprint chooser needed | M4 |
| Delete on the PCB deletes from the schematic | It's one design; undoable | M4 |
| New parts wait in a staging row below the board | Like KiCad's unplaced parts; auto placement (M7) moves them | M4 |
| Routing grid pitch = trace width + clearance | Clearance holds by construction between neighbouring tracks | M4 |
| Pads/vias stamped as discs of r + clearance + trace/2 | Exact clearance to round copper on a square grid | M5 |
| Router settings saved with the project but not undoable | Trying penalties shouldn't fill Ctrl+Z | M5 |
| Route result discarded if the design changed mid-run | Tracks must match the placement they were computed for | M5 |
| DRC is geometric, separate from the routing grid | Checks hand-drawn copper and double-checks the router | M6 |
| Rip-up kept only if more nets complete | Never makes the board worse | M6 |
| Auto place removes existing tracks | They don't fit the new positions; one undo brings both back | M7 |
| Route only keeps existing tracks; Auto Route replaces them | Hand-drawn tracks are never lost by routing the rest | M8 |
| Retry only when nets were blocked by other nets | A new placement can't fix rules that are too tight | M8 |
| App renamed PCB Studio → RouteViz (title, header, export name; briefly misspelled RoutViz) | Project branding; file-format id and storage keys keep the old name so saved and exported projects still open | after M9 |
| SVG from geometry, PNG from the canvas | SVG must be exact and layered; PNG is "what you see" | M8 |
| Annealing cost = HPWL + overlap penalty, parts clamped to the board | Simple, explainable, fast incremental updates | M7 |
| Manual tracks: L-shaped pieces on a 0.635 mm grid, violations allowed but shown red | Like KiCad's "highlight collisions" mode; pad centres lie on the grid | M6 |
