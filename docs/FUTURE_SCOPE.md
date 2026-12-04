# Future scope

What could come next, roughly in order of value, with the reason it was
left out and where it would plug in.

## Routing

- **45° routing.** Add diagonal moves to the grid search (8 neighbours) and
  a diagonal-aware clearance stamp. Left out to keep the clearance proof on
  a square grid simple. Plugs into `core/routing/search.ts` (moves) and
  `grid.ts` (edges for diagonals).
- **Benchmark mode: Lee vs Dijkstra vs A*.** Same nets, same grid, a table
  of expanded nodes / time / length. The sink interface already counts
  expansions; Dijkstra is A* with h = 0.
- **Negotiated congestion (PathFinder).** Let nets share cells at first,
  then raise the cost of crowded cells until they separate. Usually beats
  rip-up and reroute on dense boards.
- **Per-net widths and clearances** (power nets wider). The grid pitch is
  per board today; it would become per net class.
- **Copper pour / ground plane** on one layer, with thermal reliefs.
- **Shorter tracks after routing**: a clean-up pass that removes detours
  and merges bends.

## Placement

- **Better cost**: add a congestion estimate (how many nets cross each
  region) so annealing leaves room where many tracks must pass.
- **Orientation-aware rules**: keep polarised parts (diodes, LEDs,
  electrolytic capacitors) in the same direction, keep connectors at the
  board edge.
- **Faster annealing on big boards**: a uniform grid of buckets for the
  overlap check instead of all pairs.

## Parts and electrical

- **More parts and ICs** (op-amps, 555, regulators, connectors), with a
  footprint chooser per part.
- **SMD footprints** (pads on one layer only) — the grid already supports
  per-layer stamping.
- **Net labels and power symbols** in the schematic (beyond ground).
- **Simulation**: DC operating point / transient for the sample circuits.

## Output and tools

- **Gerber and drill files** for real manufacturing (the SVG export already
  has the layers separated).
- **Schematic export** to PNG/SVG/PDF.
- **Bill of materials** (BOM) export.
- **Collaboration**: projects stored on a server instead of only in the
  browser.

## Engineering

- **Web Worker** for routing large boards, so even skip-to-end never blocks
  the page.
- **Code splitting**: the JointJS and Konva bundles are loaded together
  today (~1.1 MB); load each editor on demand.
