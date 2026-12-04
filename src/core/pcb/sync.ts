/**
 * Keep the board in step with the schematic: every part with a footprint has
 * exactly one placement. New parts appear in a "staging" row under the board
 * (like KiCad's unplaced parts); placements of deleted parts are dropped.
 */
import { hasFootprint } from '../model/footprints';
import { buildNetlist } from '../schematic/netlist';
import { courtyardRect, footprintOf, snapMm } from './geometry';
import type { Design, Placement } from './types';

const STAGING_GAP = 6; // mm between the board edge and the staging row
const SPACING = 2; // mm between staged parts

/**
 * After a schematic edit, drop tracks and vias of nets that no longer exist
 * (renamed or deleted). Tracks of surviving nets stay, like in KiCad.
 */
export function pruneRouting(d: Design): Design {
  if (d.pcb.traces.length === 0 && d.pcb.vias.length === 0) return d;
  let names: Set<string>;
  try {
    names = new Set(buildNetlist(d.schematic).nets.map((n) => n.name));
  } catch {
    return d; // inconsistent schematic: ERC reports it; don't touch the board
  }
  const traces = d.pcb.traces.filter((t) => names.has(t.net));
  const vias = d.pcb.vias.filter((v) => names.has(v.net));
  if (traces.length === d.pcb.traces.length && vias.length === d.pcb.vias.length) return d;
  return { ...d, pcb: { ...d.pcb, traces, vias } };
}

export function syncPlacements(d: Design): Design {
  const comps = d.schematic.components.filter((c) => hasFootprint(c.kind));
  const byId = new Map(d.pcb.placements.map((p) => [p.compId, p]));
  const wanted = new Set(comps.map((c) => c.id));
  const missing = comps.filter((c) => !byId.has(c.id));
  const stale = d.pcb.placements.some((p) => !wanted.has(p.compId));
  if (missing.length === 0 && !stale) return d; // nothing to do: same object, no undo step

  const kept = d.pcb.placements.filter((p) => wanted.has(p.compId));
  // Continue the staging row to the right of anything already parked below the board.
  const rowTop = d.pcb.board.height + STAGING_GAP;
  let cursor = 0;
  for (const p of kept) {
    const kind = d.schematic.components.find((c) => c.id === p.compId)!.kind;
    const r = courtyardRect(p, footprintOf(kind));
    if (r.y >= rowTop - 1e-9) cursor = Math.max(cursor, r.x + r.w + SPACING);
  }
  const added: Placement[] = missing.map((c) => {
    const { w, h } = footprintOf(c.kind).courtyard;
    const p: Placement = { compId: c.id, x: snapMm(cursor + w / 2), y: snapMm(rowTop + h / 2), rot: 0, frozen: false };
    cursor += w + SPACING;
    return p;
  });
  return { ...d, pcb: { ...d.pcb, placements: [...kept, ...added] } };
}
