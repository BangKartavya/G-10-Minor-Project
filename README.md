# RouteViz

KiCad-style schematic editor + PCB editor with a from-scratch auto-router
(simulated-annealing placement, A* / Lee maze routing, PathFinder negotiated-congestion
routing). CSE minor project.

**Try it in a minute:** `npm install && npm run dev`, open the app, load
**Samples → Bridge rectifier**, switch to **PCB Editor**, press
**⚡ Auto Route** and watch the parts get placed and the tracks routed.

## Setup

```bash
npm install
npm run dev        # start the app
npm test           # unit tests (Vitest)
npm run typecheck  # strict TS, plus the core purity check
npm run lint
```

## Layout

- `src/core/` — all algorithms and data structures, pure TypeScript. Compiled
  without the DOM library and lint-banned from importing any package, so every
  algorithm is testable and explainable on its own.
- `src/ui/` — React UI (JointJS for the schematic, Konva for the PCB).
- `tests/` — Vitest, mirrors `src/core/`.
- `docs/` — documentation:
  - [ARCHITECTURE.md](docs/ARCHITECTURE.md): how the pieces fit together
  - [ALGORITHMS.md](docs/ALGORITHMS.md): every algorithm, with costs
  - [VIVA_NOTES.md](docs/VIVA_NOTES.md): short answers to likely viva questions
  - [FUTURE_SCOPE.md](docs/FUTURE_SCOPE.md): what could come next
  - [MILESTONES.md](docs/MILESTONES.md): what was built when, review fixes
  - [PRESENTATION_CONTEXT.md](docs/PRESENTATION_CONTEXT.md): material for the slides

## Schematic editor

| Action | How |
|---|---|
| Place a part | Drag it from the Components panel, or click it (or Shift+letter) then click the sheet |
| Move | Drag the part (its wires get corners added to stay horizontal/vertical) |
| Rotate | R (also while placing) |
| Delete | Del. Wires on a deleted part stay, with a dangling end |
| Draw a wire | W, or just click a pin. Click empty space to bend, click a pin or a wire to finish, double-click to leave the end open, Esc to cancel |
| Junction | Finish (or start) a wire on another wire: a dot marks the connection |
| Move a wire segment | Select the wire, drag the handle on a segment |
| Edit reference / value | Properties panel on the right (E jumps to Value) |
| Undo / redo | Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) |
| Pan / zoom / fit | Drag empty space or middle-drag; mouse wheel; F |

Wires only connect where they are explicitly attached (pin, or wire end on
another wire). Wires that merely cross are not connected and are drawn with
a small hop, like a hand-drawn schematic.

Part hotkeys (with Shift): R resistor, C capacitor, L inductor, B battery,
A AC source, D diode, E LED, H switch, G ground, Q NPN BJT.

### Netlist, ERC and samples

- **Nets** tab (right): the live netlist. Click a net to highlight its parts and wires.
- **ERC** tab: electrical rule errors/warnings, updated as you edit. Click an
  issue to highlight and centre the problem. Esc clears the highlight.
- **Samples** tab (left): load a ready-made design (undoable with Ctrl+Z).

Adding a sample is data-only: drop a JSON file (same shape as
`samples/series-led.json`) into `samples/`. It appears in the app and is
checked by the tests (valid JSON, straight wires, clean ERC) automatically.

### Projects and saving

- Your work is **saved automatically** in this browser about a second after
  each change; reopening the page brings back the last project.
- Click the **project name** (top bar) to rename it. **Projects** lists all
  saved projects: open, rename, duplicate, delete, or start a new one.
- **Export** downloads the project as a `.routeviz.json` file; an orange dot
  and "Not exported since last change" show when the file is out of date, and
  the browser warns before closing in that case. **Import** opens such a file
  (or a sample file) as a new project.
- Projects live in this browser only; use Export/Import to move them.

## PCB editor

Switch with the **PCB Editor** tab (top right). Both editors show the same design.

| Action | How |
|---|---|
| Put a part on the board | New parts wait in a row under the board; drag them on (snaps to 1.27 mm) |
| Select several | Shift+click, or Shift+drag a box on empty space |
| Rotate | R (selected parts) |
| Freeze / unfreeze | L, right-click a part, the toolbar button, or the Properties checkbox. Frozen parts show a lock and can't be moved |
| Delete | Del: removes the part from the design (also from the schematic; undoable) |
| Pan / zoom / fit | Drag empty space; mouse wheel; F |
| Board size, design rules | Left panel (the routing grid = trace width + clearance is shown) |
| Layers | Left panel checkboxes |

The thin blue lines (ratsnest) show which pads still need connecting. The
**Board check** list warns about parts not on the board yet, and flags frozen
parts outside the board or overlapping each other (automatic placement will
refuse to start with those).

### Router

The **Router** panel (PCB editor) routes every net:

- **Algorithm**: A* (with bend / via / wrong-direction penalties), Lee (BFS), or
  PathFinder (negotiated congestion, the FPGA routing algorithm: nets may share
  cells at first, shared cells get dearer each iteration until none are left).
- **Net order**: shortest first, longest first, or fewest pins first.
- **Route** starts an animated run: the heatmap shows cells explored, and
  copper appears as each connection is found. Pause, Step, Skip, Cancel, and
  a speed slider. Stats: nets routed, nodes expanded, length, vias, bends.
- One run is one undo step; Cancel leaves the board as it was.
  **Clear tracks** removes all tracks and vias.

If a net is blocked, the router rips up the nets in its way and tries again
(kept only if more nets get routed).

### Manual routing and DRC

| Action | How |
|---|---|
| Route tool | X (or the toolbar). Click a pad, via or track to start |
| Add a corner | Click (tracks are horizontal/vertical, snapped to 0.635 mm) |
| Via + change layer | V while drawing (V alone switches the active layer) |
| Finish | Click copper of the same net, or Enter / double-click |
| Cancel | Esc (Esc again: back to Select) |
| Delete a track or via | Select tool: click it, then Del |

The **DRC** panel lists shorts, clearance and board-edge problems and how
many connections are still unrouted; red ✕ marks show where. While drawing,
the track turns red if it would add a violation.

### Automatic placement

**Auto Route** panel → **Place only**: simulated annealing moves the
unfrozen parts to shorten the wiring without overlaps; frozen parts (L) stay
where they are. Watch the parts move and the cost chart settle; pause, step,
skip or cancel like the router. Same **seed** = same result. Placing removes
existing tracks (one Ctrl+Z restores both).

### One-click Auto Route

**⚡ Auto Route** (top right) places the parts and routes every net in one
go, animated. If some nets are blocked it tries once more with a new seed
and more room between parts, and keeps the better result. One Ctrl+Z undoes
it all. **Route only** (Router panel) keeps your existing tracks and routes
what is missing; **Clear tracks** removes them all.

### Export

Toolbar **SVG**: the board at real size, one group per layer (open it in a
browser or Inkscape). **PNG**: the board as shown, about 20 pixels per mm.

## Status

All milestones (M0–M9) are done: 257 automated tests, strict TypeScript,
lint clean, a code review after every milestone. See
[MILESTONES.md](docs/MILESTONES.md).
