/**
 * Pure edits on the PCB side of the design. Like the schematic edits, each
 * returns a new Design, or the SAME object when nothing changes (so no-op
 * actions don't create undo steps). Frozen parts are never moved or rotated.
 */
import type { Rotation } from '../model/types';
import { courtyardRect, footprintOf, snapMm } from './geometry';
import type { Board, Design, DesignRules, Placement } from './types';

function updatePlacements(d: Design, ids: ReadonlySet<string>, fn: (p: Placement) => Placement): Design {
  let changed = false;
  const placements = d.pcb.placements.map((p) => {
    if (!ids.has(p.compId)) return p;
    const q = fn(p);
    if (q.x !== p.x || q.y !== p.y || q.rot !== p.rot || q.frozen !== p.frozen) changed = true;
    return q;
  });
  return changed ? { ...d, pcb: { ...d.pcb, placements } } : d;
}

/** Move one part (snapped to the placement grid). */
export function movePlacement(d: Design, compId: string, x: number, y: number): Design {
  return movePlacements(d, [{ compId, x, y }]);
}

/** Move several parts at once (one undo step), e.g. dragging a multi-selection. */
export function movePlacements(d: Design, moves: readonly { compId: string; x: number; y: number }[]): Design {
  const to = new Map(moves.map((m) => [m.compId, m]));
  return updatePlacements(d, new Set(to.keys()), (p) => {
    const m = to.get(p.compId)!;
    return p.frozen ? p : { ...p, x: snapMm(m.x), y: snapMm(m.y) };
  });
}

/** Rotate parts 90° clockwise about their own origin. */
export function rotatePlacements(d: Design, ids: ReadonlySet<string>): Design {
  return updatePlacements(d, ids, (p) => (p.frozen ? p : { ...p, rot: ((p.rot + 1) % 4) as Rotation }));
}

export function setFrozen(d: Design, ids: ReadonlySet<string>, frozen: boolean): Design {
  return updatePlacements(d, ids, (p) => ({ ...p, frozen }));
}

/**
 * Resize the board. Parts waiting in the staging row (entirely below the old
 * board edge, not frozen) move with the edge, so growing the board never
 * silently "places" them inside it.
 */
export function setBoard(d: Design, board: Board): Design {
  const b = d.pcb.board;
  if (board.width === b.width && board.height === b.height) return d;
  const dy = board.height - b.height;
  const kinds = new Map(d.schematic.components.map((c) => [c.id, c.kind]));
  const placements = d.pcb.placements.map((p) => {
    if (p.frozen || dy === 0) return p;
    const top = courtyardRect(p, footprintOf(kinds.get(p.compId)!)).y;
    return top >= b.height - 1e-9 ? { ...p, y: snapMm(p.y + dy) } : p;
  });
  return { ...d, pcb: { ...d.pcb, board: { ...board }, placements } };
}

export function setRules(d: Design, rules: DesignRules): Design {
  const r = d.pcb.rules;
  const same = (Object.keys(r) as (keyof DesignRules)[]).every((k) => r[k] === rules[k]);
  return same ? d : { ...d, pcb: { ...d.pcb, rules: { ...rules } } };
}
