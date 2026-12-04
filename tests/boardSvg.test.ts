import { describe, expect, it } from 'vitest';
import { autoRoute, emptyAutoStats } from '../src/core/autoRoute';
import { boardSvg } from '../src/core/export/boardSvg';
import { footprintOf } from '../src/core/pcb/geometry';
import { syncPlacements } from '../src/core/pcb/sync';
import { DEFAULT_ROUTER, defaultPcb, type Design } from '../src/core/pcb/types';
import { NULL_SINK } from '../src/core/routing/search';
import { buildNetlist } from '../src/core/schematic/netlist';
import { SAMPLES } from '../src/ui/samples';

const routed = (): Design => {
  const d = syncPlacements({ schematic: SAMPLES.find((s) => s.name === 'Series LED')!.schematic, pcb: defaultPcb() });
  const g = autoRoute(d, buildNetlist(d.schematic), DEFAULT_ROUTER, 1, emptyAutoStats(), { sink: NULL_SINK, onParts() {}, onCopper() {} });
  let x = g.next();
  while (!x.done) x = g.next();
  return { ...d, pcb: { ...d.pcb, placements: x.value.placements, traces: x.value.traces, vias: x.value.vias } };
};

describe('board SVG export', () => {
  it('has one group per layer, real-size mm units, every pad and track', () => {
    const d = routed();
    const svg = boardSvg(d, 'LED board');
    for (const id of ['Edge.Cuts', 'B.Cu', 'F.Cu', 'Pads', 'Vias', 'Drills', 'F.Silkscreen']) expect(svg).toContain(`<g id="${id}"`);
    expect(svg).toContain('width="50mm" height="30mm" viewBox="0 0 50 30"');
    const padCount = d.pcb.placements.reduce((s, p) => s + footprintOf(d.schematic.components.find((c) => c.id === p.compId)!.kind).pads.length, 0);
    const padsGroup = svg.slice(svg.indexOf('<g id="Pads"'), svg.indexOf('<g id="Vias"'));
    expect((padsGroup.match(/<(circle|rect) /g) ?? []).length).toBe(padCount);
    expect((svg.match(/<polyline /g) ?? []).length).toBe(d.pcb.traces.length);
  });

  it('escapes text, and leaves out parts still in the staging row', () => {
    const d0 = syncPlacements({ schematic: SAMPLES.find((s) => s.name === 'Series LED')!.schematic, pcb: defaultPcb() }); // all staged
    const d = { ...d0, schematic: { ...d0.schematic, components: d0.schematic.components.map((c) => ({ ...c, ref: c.ref + '<&>' })) } };
    const svg = boardSvg(d, 'a "quoted" & <odd> title');
    expect(svg).toContain('<title>a &quot;quoted&quot; &amp; &lt;odd&gt; title</title>');
    expect(svg).not.toContain('<&>');
    expect(svg.slice(svg.indexOf('<g id="Pads"'), svg.indexOf('<g id="Vias"'))).toBe('<g id="Pads" fill="#c8a64b"></g>\n');
  });
});
