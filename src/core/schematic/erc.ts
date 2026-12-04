/**
 * Electrical Rules Check. Each rule is a small pure function over the
 * schematic and its netlist, returning issues the UI lists and highlights.
 */
import { SYMBOLS } from '../model/symbols';
import type { Schematic } from '../model/types';
import { buildNetlist, pinKey, type Netlist } from './netlist';

export type ErcRule =
  | 'floating-pin'
  | 'single-pin-net'
  | 'no-ground'
  | 'source-short'
  | 'duplicate-ref'
  | 'dangling-wire'
  | 'invalid-document';

export interface ErcIssue {
  rule: ErcRule;
  severity: 'error' | 'warning';
  message: string;
  /** Items to highlight when the issue is clicked. */
  targets: { type: 'component' | 'wire'; id: string }[];
}

type Rule = (s: Schematic, n: Netlist) => ErcIssue[];
const refOf = (s: Schematic, id: string) => s.components.find((c) => c.id === id)?.ref ?? '?';

/** Nets that are just one pin plus wires leading nowhere (reported by singlePinNets). */
const isSinglePin = (net: Netlist['nets'][number]) => net.pins.length === 1 && net.wireIds.length > 0;

/** A pin with nothing attached at all. */
const floatingPins: Rule = (s) => {
  const used = new Set<string>();
  for (const w of s.wires) for (const e of [w.a, w.b]) if (e.kind === 'pin') used.add(pinKey(e));
  return s.components.flatMap((c) =>
    SYMBOLS[c.kind].pins
      .filter((p) => !used.has(pinKey({ compId: c.id, pinId: p.id })))
      .map<ErcIssue>((p) => ({
        rule: 'floating-pin',
        severity: 'error',
        message: c.kind === 'ground' ? `${c.value} symbol is not connected` : `Pin ${c.ref}.${p.id} is not connected`,
        targets: [{ type: 'component', id: c.id }],
      })),
  );
};

/** A pin that has wires, but they lead to no other pin (the net has one pin). */
const singlePinNets: Rule = (_s, n) =>
  n.nets
    .filter(isSinglePin)
    .map((net) => ({
      rule: 'single-pin-net',
      severity: 'error',
      message: `${net.name} connects to only one pin`,
      targets: [{ type: 'component', id: net.pins[0]!.compId }, ...net.wireIds.map((id) => ({ type: 'wire' as const, id }))],
    }));

const noGround: Rule = (s) =>
  s.components.length > 0 && !s.components.some((c) => c.kind === 'ground')
    ? [{ rule: 'no-ground', severity: 'error', message: 'No ground symbol: the circuit has no 0 V reference', targets: [] }]
    : [];

/** Both terminals of a battery (or AC source) on the same net = short circuit. */
const sourceShorts: Rule = (s, n) =>
  s.components
    .filter((c) => c.kind === 'battery' || c.kind === 'ac-source')
    .filter((c) => {
      const [a, b] = SYMBOLS[c.kind].pins.map((p) => n.netOfPin.get(pinKey({ compId: c.id, pinId: p.id })));
      return a !== undefined && a === b;
    })
    .map((c) => ({
      rule: 'source-short',
      severity: 'error',
      message: `${c.ref} is shorted: both terminals are on ${n.nets[n.netOfPin.get(pinKey({ compId: c.id, pinId: SYMBOLS[c.kind].pins[0]!.id }))!]!.name}`,
      targets: [{ type: 'component', id: c.id }],
    }));

const duplicateRefs: Rule = (s) => {
  const byRef = new Map<string, string[]>();
  for (const c of s.components) byRef.set(c.ref, [...(byRef.get(c.ref) ?? []), c.id]);
  return [...byRef]
    .filter(([, ids]) => ids.length > 1)
    .map(([ref, ids]) => ({
      rule: 'duplicate-ref',
      severity: 'error',
      message: `Reference ${ref} is used ${ids.length} times`,
      targets: ids.map((id) => ({ type: 'component' as const, id })),
    }));
};

/**
 * A wire end left open: usually a stub left after editing. Wires in a
 * single-pin net are skipped: that error already covers them (one report per defect).
 */
const danglingWires: Rule = (s, n) => {
  const reported = new Set(n.nets.filter(isSinglePin).flatMap((net) => net.wireIds));
  return s.wires
    .filter((w) => (w.a.kind === 'point' || w.b.kind === 'point') && !reported.has(w.id))
    .map((w) => ({
      rule: 'dangling-wire',
      severity: 'warning',
      message: `A wire end is not connected to anything${w.a.kind === 'pin' ? ` (wire from ${refOf(s, w.a.compId)}.${w.a.pinId})` : ''}`,
      targets: [{ type: 'wire' as const, id: w.id }],
    }));
};

const RULES: Rule[] = [noGround, floatingPins, singlePinNets, sourceShorts, duplicateRefs, danglingWires];

/** Errors first, then warnings; within a rule, in schematic order. */
export function runErc(s: Schematic, n: Netlist): ErcIssue[] {
  const issues = RULES.flatMap((rule) => rule(s, n));
  return [...issues.filter((i) => i.severity === 'error'), ...issues.filter((i) => i.severity === 'warning')];
}

/**
 * Netlist + ERC for the UI, never throwing: an inconsistent document (which
 * validation and pure edits should prevent) becomes one ERC error instead of
 * taking the whole editor down mid-render.
 */
export function analyse(s: Schematic): { netlist: Netlist; issues: ErcIssue[] } {
  try {
    const netlist = buildNetlist(s);
    return { netlist, issues: runErc(s, netlist) };
  } catch (e) {
    const message = `Internal error, the design is inconsistent: ${e instanceof Error ? e.message : String(e)}. Undo the last change.`;
    return { netlist: { nets: [], netOfPin: new Map() }, issues: [{ rule: 'invalid-document', severity: 'error', message, targets: [] }] };
  }
}
