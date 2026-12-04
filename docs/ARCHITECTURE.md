# Architecture

## Layers

| Folder | What | Depends on |
|---|---|---|
| `src/core/` | Data model and every algorithm. Pure TypeScript. | nothing (enforced: no DOM lib, no package imports) |
| `src/state/` | Editor store and undo/redo history | core, React (hook only) |
| `src/ui/` | React panels + JointJS canvas | everything |

## Schematic editor data flow

```
 user gesture ──► editor.edit(fn) ──► new Schematic snapshot ──► history (undo stack)
                        ▲                                              │
                        │ pure functions from core/schematic/edit.ts   ▼
                        └───────────────────────────────── SchematicView.sync()
                                                             (JointJS graph = a drawing)
```

- **The `Schematic` object is the source of truth**, not the JointJS graph.
  Every change is a pure function `Schematic -> Schematic`; the canvas then
  redraws only the items whose JSON changed.
- **Undo/redo** keeps old snapshots (`state/history.ts`). Because edits never
  mutate, restoring a snapshot is enough; the canvas resyncs to it.
- **Connectivity is explicit.** A wire end is attached to a pin, to another
  wire (a junction, stored as a fraction of that wire's length), or is a
  dangling point. The netlist (M2) will read these attachments directly with
  Union-Find; it never guesses connections from geometry.

## Schematic → netlist → ERC

```
Schematic ──buildNetlist (Union-Find)──► Netlist { nets[], netOfPin } ──runErc──► ErcIssue[]
                                              │
                                              └──► (M4) PCB: pads grouped by net
```

Both are recomputed in the editor with `useMemo` whenever the schematic
object changes (cheap: linear time). Samples and, later, imported projects
pass through `core/io/parseSchematic.ts`, which rejects anything malformed
(unknown kinds, dangling references, junction cycles) before it reaches the
editor.

## Projects and persistence

```
editor store ──(change)──► session: bump "modified", save after 0.8 s idle ──► localStorage
                                       ▲                                        pcbstudio:project:<id>
 Export ◄── serializeProject ──────────┤                                        pcbstudio:last
 Import ──► parseProject (check + upgrade old versions) ──► new project ──────► (saved, opened)
```

| File | Role |
|---|---|
| `core/io/project.ts` | File format `{format, schemaVersion, meta, schematic, settings}`, `parseProject` (validates, upgrades via a `MIGRATIONS` chain), `hasUnexportedChanges` |
| `state/persistence.ts` | localStorage access: save/load/list/delete; damaged entries moved to a `corrupt` key, never lost; full storage reported |
| `state/session.ts` | Which project is open, autosave, export/import, project list actions |

- Storage is passed in as a parameter, so tests run against an in-memory fake.
- Undo history is not saved; reopening starts a fresh history.
- Future milestones add board, rules and routing by bumping `SCHEMA_VERSION`
  and adding one migration step; version 0 (bare sample/schematic files) is
  already handled that way.

## PCB (M4)

```
Design = { schematic, pcb: { board, rules, placements[] } }     ← one document, one undo history
        │
editor.edit(schematic change) ──► syncPlacements: new parts → staging row, deleted parts → dropped
        │
        ├─► netPads(design, netlist): pads per net (footprint data + placement + rotation)
        │        └─► ratsnest: Prim MST per net → airwires
        ├─► checkBoard: frozen outside board / frozen overlaps / unplaced parts
        └─► rules: routing grid pitch = trace width + clearance
```

| File | Role |
|---|---|
| `core/model/footprints.ts` | Footprint table (pads, drills, courtyard, body, pin → pad map) as data |
| `core/pcb/types.ts` | Board, DesignRules, Placement, Design; defaults |
| `core/pcb/geometry.ts` | Pad positions after rotation, courtyards, overlap, grid snapping |
| `core/pcb/sync.ts` | Keeps placements in step with the schematic |
| `core/pcb/ratsnest.ts` | Pads per net + MST airwires |
| `core/pcb/boardCheck.ts`, `rules.ts` | Placement checks; rule validation and grid pitch |
| `core/pcb/edit.ts` | Pure PCB edits (move, rotate, freeze, board, rules); frozen parts never move |
| `ui/pcb/PcbCanvas.tsx` | Konva drawing in millimetres; stage transform = pan/zoom |

The project file is now version 2 (adds `pcb`); version-1 files are upgraded
on load and their parts start in the staging row.

## Router (M5)

```
RoutePanel ─► RouteRun ─► StepRunner (rAF, 8 ms budget) ─► routeBoard() generator
                 │                                            ├─ RoutingGrid (owners per cell & edge)
                 │                                            └─ astar() / lee()  (yield per expansion)
                 ├─ heatmap: Konva Image, 1 px per cell, fed by the SearchSink callbacks
                 └─ on finish: one editDesign() → tracks + vias (one undo step)
```

While a run is active `editor.busy` is set: the canvas stops listening, and
the other tab and project actions are disabled. The run remembers the design
it started from; if the schematic, placements, board or rules changed by the
time it ends (e.g. another browser tab), the result is discarded. Router
settings live in `editor.router`, outside the undo history, and are saved as
`pcb.router`. Project file version 3 adds `pcb.traces`, `pcb.vias`,
`pcb.router`.

## DRC and manual routing (M6)

```
PcbEditor ─ useManualRoute (tool, layer, draft, cursor, selected copper)
              ├─ core/pcb/manualRoute: copperAt, addCorner, switchLayer, commitDraft, deleteCopper
              ├─ core/pcb/drc: checkDrc(design)            → DRC panel + markers
              │                checkDrc(design, draftCopper) → red preview (only the draft is checked)
              └─ PcbCanvas: Route tool = parts stop listening; clicks → onBoardClick (mm)
```

Each drawn track and each deletion is one `editDesign` (one undo step).
A design change (commit, undo, another tab) drops the draft. Keys for the
copper tools are a capture-phase listener so they win over the part hotkeys
(Esc, Del).

## Placement (M7)

```
PlacePanel ─ useRunControls (shared with RoutePanel: busy lock, pause/step/skip/cancel, stale check)
   └─ PlaceRun ─► StepRunner ─► anneal() generator ─► Annealer (live parts array)
        └─ each frame: move the Konva part groups to the live positions (labels kept upright)
   on finish: one editDesign (placements, tracks cleared); then re-pose groups from the design
```

## Auto Route and export (M8)

```
PlacePanel ("Auto Route")
   ├─ ⚡ Auto Route → AutoRun ─► StepRunner ─► autoRoute() ─► anneal() then routeBoard()
   │                   ├─ PartPoser  (moves Konva part groups to the annealer's live positions)
   │                   └─ RouteView  (heatmap + copper layer, also used by RouteRun)
   └─ Place only    → PlaceRun (PartPoser)
RoutePanel: Route only → RouteRun (RouteView, kept copper passed to routeBoard)
Toolbar: SVG → core/export/boardSvg (string) ; PNG → PcbCanvas.boardPng (Konva, overlays hidden)
         both saved with state/download.ts (shared with project export)
```

StepRunner reports exceptions through `onError`, so a failing algorithm
ends the run (and unlocks the editor) instead of hanging.

## Data model (`core/model/types.ts`)

| Type | Fields | Why |
|---|---|---|
| `SchComponent` | id, kind, ref, value, x, y, rot (0..3) | Rotation as a 90° step count keeps it exact |
| `Wire` | id, a, b (`WireEnd`), vertices | Bends are explicit points; the canvas draws straight segments |
| `WireEnd` | pin / wire+ratio / point | Makes junctions and crossings unambiguous |
| `SymbolDef` | pins, primitives, bbox, ref prefix, default value | Symbols are data; drawing code has no symbol geometry |

## JointJS usage (rendering only)

- One element type per component kind, generated from `SymbolDef` data.
- Wires use the `normal` router (straight lines through the user's bends) —
  no library path-finding anywhere.
- Two small custom plug-ins in `ui/schematic/hops.ts`: a connector that
  draws hops where wires cross (horizontal over vertical, order-independent)
  and a link anchor that places junctions by straight-segment length.
