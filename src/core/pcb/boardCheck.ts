/**
 * Placement checks shown in the PCB editor's Board check list. Frozen-part
 * problems are errors: automatic placement (M7) must not start with them,
 * because it may never move a frozen part to fix them.
 */
import { courtyardRect, footprintOf, insideBoard, overlapArea } from './geometry';
import type { Design } from './types';

export interface BoardIssue {
  severity: 'error' | 'warning';
  message: string;
  compIds: string[];
}

export function checkBoard(d: Design): BoardIssue[] {
  const comps = new Map(d.schematic.components.map((c) => [c.id, c]));
  const parts = d.pcb.placements.map((p) => {
    const c = comps.get(p.compId)!;
    return { p, ref: c.ref, rect: courtyardRect(p, footprintOf(c.kind)) };
  });
  const issues: BoardIssue[] = [];

  for (const { p, ref, rect } of parts) {
    if (p.frozen && !insideBoard(rect, d.pcb.board)) {
      issues.push({ severity: 'error', message: `${ref} is frozen outside the board`, compIds: [p.compId] });
    }
  }
  // Pairs of frozen parts: O(n²), fine for tens of parts.
  const frozen = parts.filter((x) => x.p.frozen);
  for (let i = 0; i < frozen.length; i++) {
    for (let j = i + 1; j < frozen.length; j++) {
      const [a, b] = [frozen[i]!, frozen[j]!];
      if (overlapArea(a.rect, b.rect) > 0) {
        issues.push({ severity: 'error', message: `Frozen parts ${a.ref} and ${b.ref} overlap`, compIds: [a.p.compId, b.p.compId] });
      }
    }
  }
  const off = parts.filter((x) => !x.p.frozen && !insideBoard(x.rect, d.pcb.board));
  if (off.length) {
    issues.push({
      severity: 'warning',
      message: `${off.length} part${off.length > 1 ? 's are' : ' is'} not on the board yet (${off.map((x) => x.ref).join(', ')})`,
      compIds: off.map((x) => x.p.compId),
    });
  }
  return issues;
}
