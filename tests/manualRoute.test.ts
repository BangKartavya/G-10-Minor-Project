import { describe, expect, it } from 'vitest';
import { addCorner, commitDraft, copperAt, deleteCopper, draftCopper, lPath, snapRoute, startDraft, switchLayer } from '../src/core/pcb/manualRoute';
import { checkDrc } from '../src/core/pcb/drc';
import { movePlacements } from '../src/core/pcb/edit';
import { netPads, ratsnest } from '../src/core/pcb/ratsnest';
import { syncPlacements } from '../src/core/pcb/sync';
import { defaultPcb, type Design } from '../src/core/pcb/types';
import { buildNetlist } from '../src/core/schematic/netlist';
import { SAMPLES } from '../src/ui/samples';

const sch = SAMPLES.find((s) => s.name === 'Series LED')!.schematic;
const placedLed = (): Design => {
  const d = syncPlacements({ schematic: sch, pcb: defaultPcb() });
  return movePlacements(d, [
    { compId: 'BT1', x: 8.89, y: 15.24 },
    { compId: 'R1', x: 25.4, y: 7.62 },
    { compId: 'D1', x: 40.64, y: 15.24 },
  ].map((m) => ({ ...m, compId: d.schematic.components.find((c) => c.ref === m.compId)!.id })));
};

describe('manual routing', () => {
  it('L path goes along the longer direction first; straight when aligned', () => {
    expect(lPath({ x: 0, y: 0 }, { x: 5, y: 2 })).toEqual([{ x: 5, y: 0 }, { x: 5, y: 2 }]);
    expect(lPath({ x: 0, y: 0 }, { x: 1, y: 4 })).toEqual([{ x: 0, y: 4 }, { x: 1, y: 4 }]);
    expect(lPath({ x: 0, y: 0 }, { x: 0, y: 4 })).toEqual([{ x: 0, y: 4 }]);
  });

  it('snaps to a 0.635 mm grid without float noise', () => {
    expect(snapRoute({ x: 12.6, y: 0.3 })).toEqual({ x: 12.7, y: 0.0 });
  });

  it('drawing pad to pad by hand connects the net (airwire disappears) and passes DRC', () => {
    const d = placedLed();
    const n = buildNetlist(d.schematic);
    const before = ratsnest(d, n).length;
    // The airwire with the shortest span: connect its two pads with corners.
    const a = ratsnest(d, n).sort((x, y) => Math.hypot(x.to.x - x.from.x, x.to.y - x.from.y) - Math.hypot(y.to.x - y.from.x, y.to.y - y.from.y))[0]!;
    const start = copperAt(d, n, a.from, 'top')!;
    expect(start.kind).toBe('pad');
    let dr = startDraft(start, 'top');
    dr = addCorner(dr, a.to);
    const done = commitDraft(d, dr);
    expect(done.pcb.traces).toHaveLength(1);
    expect(ratsnest(done, n).length).toBe(before - 1);
    expect(checkDrc(done, n).violations.filter((v) => v.message.includes('track'))).toEqual([]);
  });

  it('V adds a via and continues on the other layer', () => {
    const d = placedLed();
    const n = buildNetlist(d.schematic);
    const pad = netPads(d, n).find((x) => x.pads.length)!.pads[0]!;
    let dr = startDraft(copperAt(d, n, pad.at, null)!, 'top');
    dr = switchLayer(dr, { x: pad.at.x, y: pad.at.y + 5 });
    expect(dr.layer).toBe('bottom');
    expect(dr.vias).toEqual([{ net: dr.net, x: pad.at.x, y: pad.at.y + 5 }]);
    dr = addCorner(dr, { x: pad.at.x + 5, y: pad.at.y + 5 });
    const c = draftCopper(dr);
    expect(c.traces.map((t) => t.layer)).toEqual(['top', 'bottom']);
    // Both runs touch the via: one island.
    expect(c.traces[0]!.points.at(-1)).toEqual(c.traces[1]!.points[0]);
  });

  it('a corner continuing straight merges into one segment; the rubber band is not committed', () => {
    const d = placedLed();
    const n = buildNetlist(d.schematic);
    const pad = netPads(d, n).find((x) => x.pads.length)!.pads[0]!;
    let dr = startDraft(copperAt(d, n, pad.at, null)!, 'top');
    dr = addCorner(dr, { x: pad.at.x, y: pad.at.y + 2 });
    dr = addCorner(dr, { x: pad.at.x, y: pad.at.y + 4 });
    expect(dr.points).toHaveLength(2);
    expect(draftCopper(dr, { x: pad.at.x + 3, y: pad.at.y + 4 }).traces[0]!.points).toHaveLength(3);
    expect(commitDraft(d, startDraft(copperAt(d, n, pad.at, null)!, 'top'))).toBe(d); // nothing drawn: no edit
  });

  it('hits tracks only on the asked layer, and deletes them', () => {
    const d0 = placedLed();
    const n = buildNetlist(d0.schematic);
    const t = { net: 'X', layer: 'bottom' as const, points: [{ x: 5, y: 25 }, { x: 15, y: 25 }] };
    const d = { ...d0, pcb: { ...d0.pcb, traces: [t] } };
    expect(copperAt(d, n, { x: 10, y: 25.1 }, 'top')).toBeNull();
    const hit = copperAt(d, n, { x: 10, y: 25.1 }, 'bottom')!;
    expect(hit).toMatchObject({ kind: 'trace', index: 0, at: { x: 10, y: 25 } });
    expect(deleteCopper(d, { kind: 'trace', index: 0 }).pcb.traces).toEqual([]);
  });
});
