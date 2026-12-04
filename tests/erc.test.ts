import { describe, expect, it } from 'vitest';
import { analyse, runErc, type ErcRule } from '../src/core/schematic/erc';
import { buildNetlist } from '../src/core/schematic/netlist';
import { parseSample } from '../src/core/io/sample';
import { addComponent, addWire, updateComponent } from '../src/core/schematic/edit';
import { emptySchematic, type Schematic, type WireEnd } from '../src/core/model/types';
import seriesLed from '../samples/series-led.json';
import bridge from '../samples/bridge-rectifier.json';

const pin = (compId: string, pinId: string): WireEnd => ({ kind: 'pin', compId, pinId });
const rules = (s: Schematic): ErcRule[] => runErc(s, buildNetlist(s)).map((i) => i.rule);

/** Battery + resistor loop with ground: electrically clean. */
function clean(): Schematic {
  let s = addComponent(emptySchematic(), 'bt', 'battery', { x: 0, y: 0 });
  s = addComponent(s, 'r', 'resistor', { x: 100, y: 0 });
  s = addComponent(s, 'g', 'ground', { x: 0, y: 100 });
  s = addWire(s, { id: 'w1', a: pin('bt', '+'), b: pin('r', '1'), vertices: [] });
  s = addWire(s, { id: 'w2', a: pin('r', '2'), b: pin('bt', '-'), vertices: [] });
  s = addWire(s, { id: 'w3', a: pin('g', 'GND'), b: pin('bt', '-'), vertices: [] });
  return s;
}

describe('ERC', () => {
  it('passes the clean circuit and both samples', () => {
    expect(rules(clean())).toEqual([]);
    for (const [json, name] of [[seriesLed, 'led'], [bridge, 'bridge']] as const) {
      expect(rules(parseSample(json, name).schematic), name).toEqual([]);
    }
  });

  it('floating-pin: a pin with no wire', () => {
    const s = addComponent(clean(), 'c', 'capacitor', { x: 300, y: 0 });
    const issues = runErc(s, buildNetlist(s));
    expect(issues.map((i) => i.rule)).toEqual(['floating-pin', 'floating-pin']);
    expect(issues[0]!.message).toBe('Pin C1.1 is not connected');
    expect(issues[0]!.targets).toEqual([{ type: 'component', id: 'c' }]);
  });

  it('single-pin-net: a pin whose wire leads nowhere (distinct from floating)', () => {
    let s = addComponent(clean(), 'c', 'capacitor', { x: 300, y: 0 });
    s = addWire(s, { id: 'stub', a: pin('c', '1'), b: { kind: 'point', x: 400, y: 0 }, vertices: [] });
    s = addWire(s, { id: 'w4', a: pin('c', '2'), b: pin('r', '2'), vertices: [] });
    expect(rules(s)).toEqual(['single-pin-net']); // the stub is not reported a second time as dangling
  });

  it('dangling-wire: an open end on a wire that does join two pins', () => {
    const s = addWire(clean(), { id: 'stub', a: { kind: 'point', x: 0, y: 0 }, b: pin('r', '1'), vertices: [] });
    expect(rules(s)).toEqual(['dangling-wire']);
  });

  it('analyse turns an inconsistent document into one ERC error instead of throwing', () => {
    const broken: Schematic = { components: [], wires: [{ id: 'w', a: pin('ghost', '1'), b: { kind: 'point', x: 0, y: 0 }, vertices: [] }] };
    const { netlist, issues } = analyse(broken);
    expect(netlist.nets).toEqual([]);
    expect(issues.map((i) => i.rule)).toEqual(['invalid-document']);
  });

  it('no-ground: components but no ground symbol', () => {
    const s = { ...clean(), components: clean().components.filter((c) => c.kind !== 'ground'), wires: clean().wires.filter((w) => w.id !== 'w3') };
    expect(rules(s)).toEqual(['no-ground']);
    expect(rules(emptySchematic())).toEqual([]); // an empty sheet is not an error
  });

  it('source-short: both battery terminals on one net', () => {
    const s = addWire(clean(), { id: 'short', a: pin('bt', '+'), b: pin('bt', '-'), vertices: [] });
    const issues = runErc(s, buildNetlist(s));
    expect(issues.map((i) => i.rule)).toEqual(['source-short']);
    expect(issues[0]!.message).toBe('BT1 is shorted: both terminals are on GND');
  });

  it('source-short also applies to the AC source', () => {
    let s = addComponent(emptySchematic(), 'v', 'ac-source', { x: 0, y: 0 });
    s = addComponent(s, 'g', 'ground', { x: 0, y: 0 });
    s = addWire(s, { id: 'a', a: pin('v', '1'), b: pin('g', 'GND'), vertices: [] });
    s = addWire(s, { id: 'b', a: pin('v', '2'), b: pin('g', 'GND'), vertices: [] });
    expect(rules(s)).toEqual(['source-short']);
  });

  it('duplicate-ref: two parts with the same designator', () => {
    let s = addComponent(clean(), 'r2', 'resistor', { x: 200, y: 0 });
    s = updateComponent(s, 'r2', { ref: 'R1' });
    s = addWire(s, { id: 'w4', a: pin('r2', '1'), b: pin('r', '1'), vertices: [] });
    s = addWire(s, { id: 'w5', a: pin('r2', '2'), b: pin('r', '2'), vertices: [] });
    const dup = runErc(s, buildNetlist(s)).find((i) => i.rule === 'duplicate-ref')!;
    expect(dup.message).toBe('Reference R1 is used 2 times');
    expect(dup.targets.map((t) => t.id)).toEqual(['r', 'r2']);
  });

  it('lists errors before warnings', () => {
    let s = addComponent(clean(), 'c', 'capacitor', { x: 300, y: 0 });
    s = addWire(s, { id: 'stub', a: { kind: 'point', x: 0, y: 0 }, b: pin('r', '1'), vertices: [] });
    const sev = runErc(s, buildNetlist(s)).map((i) => i.severity);
    expect(sev).toEqual([...sev].sort((a, b) => (a === b ? 0 : a === 'error' ? -1 : 1)));
  });
});
