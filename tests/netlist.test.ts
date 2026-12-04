import { describe, expect, it } from 'vitest';
import { buildNetlist, type Netlist } from '../src/core/schematic/netlist';
import { parseSample } from '../src/core/io/sample';
import { addComponent, addWire, updateComponent } from '../src/core/schematic/edit';
import { emptySchematic, type Schematic, type WireEnd } from '../src/core/model/types';
import seriesLed from '../samples/series-led.json';
import bridge from '../samples/bridge-rectifier.json';

/** Nets as sorted "REF.pin" lists keyed by net name: easy to compare by eye. */
function view(s: Schematic, n: Netlist): Record<string, string[]> {
  const ref = new Map(s.components.map((c) => [c.id, c.ref]));
  return Object.fromEntries(n.nets.map((net) => [net.name, net.pins.map((p) => `${ref.get(p.compId)}.${p.pinId}`).sort()]));
}
const pin = (compId: string, pinId: string): WireEnd => ({ kind: 'pin', compId, pinId });

describe('netlist (Union-Find)', () => {
  it('series LED sample: 3 nets, ground merged through a junction', () => {
    const s = parseSample(seriesLed, 'series-led').schematic;
    expect(view(s, buildNetlist(s))).toEqual({
      GND: ['#GND1.GND', 'BT1.-', 'D1.K'],
      'Net-(BT1-+)': ['BT1.+', 'R1.1'],
      'Net-(D1-A)': ['D1.A', 'R1.2'],
    });
  });

  it('bridge rectifier sample: AC1, AC2, DC+ and DC-/GND', () => {
    const s = parseSample(bridge, 'bridge').schematic;
    expect(view(s, buildNetlist(s))).toEqual({
      GND: ['#GND1.GND', 'C1.2', 'D3.A', 'D4.A', 'R1.2'], // DC- rail
      'Net-(C1-1)': ['C1.1', 'D1.K', 'D2.K', 'R1.1'], // DC+ rail
      'Net-(D1-A)': ['D1.A', 'D3.K', 'V1.1'], // AC input 1
      'Net-(D2-A)': ['D2.A', 'D4.K', 'V1.2'], // AC input 2 (its wire crosses AC1 without joining it)
    });
  });

  it('wires that only cross are not connected; a junction is', () => {
    let s = addComponent(emptySchematic(), 'a', 'resistor', { x: 0, y: 0 });
    s = addComponent(s, 'b', 'resistor', { x: 0, y: 100 });
    s = addWire(s, { id: 'h', a: pin('a', '2'), b: { kind: 'point', x: 200, y: 0 }, vertices: [] });
    s = addWire(s, { id: 'v', a: pin('b', '2'), b: { kind: 'point', x: 100, y: -50 }, vertices: [{ x: 100, y: 100 }] }); // crosses h
    expect(buildNetlist(s).nets.filter((n) => n.pins.length > 1)).toHaveLength(0);
    s = addWire(s, { id: 'j', a: pin('b', '1'), b: { kind: 'wire', wireId: 'h', ratio: 0.5 }, vertices: [] });
    const joined = buildNetlist(s).nets.find((n) => n.pins.length === 2)!;
    expect(joined.pins).toEqual([{ compId: 'a', pinId: '2' }, { compId: 'b', pinId: '1' }]);
  });

  it('joins separate ground symbols into one GND net', () => {
    let s = addComponent(emptySchematic(), 'g1', 'ground', { x: 0, y: 0 });
    s = addComponent(s, 'g2', 'ground', { x: 100, y: 0 });
    s = addComponent(s, 'r', 'resistor', { x: 0, y: 0 });
    s = addWire(s, { id: 'w1', a: pin('r', '1'), b: pin('g1', 'GND'), vertices: [] });
    s = addWire(s, { id: 'w2', a: pin('r', '2'), b: pin('g2', 'GND'), vertices: [] });
    const n = buildNetlist(s);
    expect(n.nets.filter((x) => x.isGround)).toHaveLength(1);
    expect(n.netOfPin.get('r:1')).toBe(n.netOfPin.get('r:2')); // both ends of R on GND
  });

  it('ground symbols with different values are different nets, named by the value (KiCad power symbols)', () => {
    let s = addComponent(emptySchematic(), 'g1', 'ground', { x: 0, y: 0 });
    s = addComponent(s, 'g2', 'ground', { x: 0, y: 0 });
    s = updateComponent(s, 'g2', { value: 'AGND' });
    s = addComponent(s, 'r', 'resistor', { x: 0, y: 0 });
    s = addWire(s, { id: 'w1', a: pin('r', '1'), b: pin('g1', 'GND'), vertices: [] });
    s = addWire(s, { id: 'w2', a: pin('r', '2'), b: pin('g2', 'GND'), vertices: [] });
    const n = buildNetlist(s);
    expect(n.nets.map((x) => [x.name, x.isGround])).toEqual([['AGND', true], ['GND', true]]);
  });

  it('keeps net names unique even with duplicate references', () => {
    let s = addComponent(emptySchematic(), 'a', 'resistor', { x: 0, y: 0 });
    s = addComponent(s, 'b', 'resistor', { x: 0, y: 0 });
    s = updateComponent(s, 'b', { ref: 'R1' }); // both are "R1" now (ERC flags it)
    s = addWire(s, { id: 'w1', a: pin('a', '1'), b: pin('a', '2'), vertices: [] });
    s = addWire(s, { id: 'w2', a: pin('b', '1'), b: pin('b', '2'), vertices: [] });
    const names = buildNetlist(s).nets.map((n) => n.name);
    expect(names).toEqual(['Net-(R1-1)', 'Net-(R1-1)#2']);
  });

  it('names nets independently of drawing order, with natural ref order', () => {
    let s = addComponent(emptySchematic(), 'x', 'resistor', { x: 0, y: 0 });
    s = updateComponent(s, 'x', { ref: 'R10' });
    s = addComponent(s, 'y', 'resistor', { x: 0, y: 0 });
    s = updateComponent(s, 'y', { ref: 'R2' });
    s = addWire(s, { id: 'w', a: pin('x', '1'), b: pin('y', '1'), vertices: [] });
    expect(buildNetlist(s).nets.map((n) => n.name)).toContain('Net-(R2-1)'); // R2 < R10
  });

  it('rejects wires attached to missing items', () => {
    const s: Schematic = { components: [], wires: [{ id: 'w', a: pin('ghost', '1'), b: { kind: 'point', x: 0, y: 0 }, vertices: [] }] };
    expect(() => buildNetlist(s)).toThrow(/missing/);
  });
});
