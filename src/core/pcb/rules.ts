/**
 * Design rules and the routing-grid abstraction.
 *
 * The router (M5) works on a grid whose cell pitch is
 *     pitch = traceWidth + clearance
 * Tracks run through cell centres, horizontally/vertically. Two tracks of
 * different nets in neighbouring cells are `pitch` apart centre-to-centre, so
 * the copper gap between them is pitch − traceWidth = clearance: the
 * clearance rule holds by construction, without checking it per step.
 */
import { FOOTPRINTS } from '../model/footprints';
import type { ComponentKind } from '../model/types';
import type { Board, DesignRules } from './types';
import { BOARD_LIMITS } from './types';

export const gridPitch = (r: DesignRules): number => r.traceWidth + r.clearance;

export interface RuleIssue {
  severity: 'error' | 'warning';
  message: string;
}

/**
 * @param usedKinds the part kinds on the board; the pad-size warning only
 *                  considers these (default: the whole footprint library).
 */
export function checkRules(r: DesignRules, usedKinds?: readonly ComponentKind[]): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const err = (message: string) => issues.push({ severity: 'error', message });
  if (!(r.traceWidth >= 0.1)) err('Trace width must be at least 0.1 mm.');
  if (!(r.clearance >= 0.1)) err('Clearance must be at least 0.1 mm.');
  if (!(r.viaDrill >= 0.2)) err('Via drill must be at least 0.2 mm.');
  if (!(r.viaDiameter > r.viaDrill + 0.1)) err('Via diameter must exceed the drill by more than 0.1 mm (copper ring).');
  if (!(r.viaDiameter >= r.traceWidth)) err('Via diameter must be at least the trace width.');
  if (issues.length) return issues;

  // Every pad must contain at least one grid-cell centre, or the router could
  // never reach it. Any circle of radius ≥ pitch/√2 contains one, wherever it sits.
  const need = gridPitch(r) / Math.SQRT2;
  const small = Object.entries(FOOTPRINTS).filter(
    ([kind, fp]) => (!usedKinds || usedKinds.includes(kind as ComponentKind)) && fp!.pads.some((p) => p.dia / 2 < need),
  );
  if (small.length) {
    issues.push({
      severity: 'warning',
      message: `Grid pitch ${gridPitch(r).toFixed(2)} mm is coarse for the smallest pads (${small.map(([k]) => k).join(', ')}); reduce trace width or clearance so the router can reach them.`,
    });
  }
  return issues;
}

export function checkBoardSize(b: Board): string | null {
  const ok = (v: number) => Number.isFinite(v) && v >= BOARD_LIMITS.min && v <= BOARD_LIMITS.max;
  return ok(b.width) && ok(b.height) ? null : `Board width and height must be between ${BOARD_LIMITS.min} and ${BOARD_LIMITS.max} mm.`;
}
