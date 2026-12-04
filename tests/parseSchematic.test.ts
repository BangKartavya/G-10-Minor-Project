import { describe, expect, it } from 'vitest';
import { parseSchematic } from '../src/core/io/parseSchematic';
import { parseSample } from '../src/core/io/sample';
import seriesLed from '../samples/series-led.json';
import bridge from '../samples/bridge-rectifier.json';

const good = () => JSON.parse(JSON.stringify(seriesLed.schematic)) as Record<string, unknown[]> & { wires: Record<string, unknown>[] };

describe('parseSchematic', () => {
  it('accepts both samples and round-trips them unchanged', () => {
    for (const json of [seriesLed, bridge]) {
      const sample = parseSample(json, 'x');
      expect(JSON.parse(JSON.stringify(sample.schematic))).toEqual(json.schematic);
    }
  });

  it.each([
    ['not an object', 42, /must be an object/],
    ['missing arrays', {}, /"components" and "wires"/],
    ['unknown kind', { components: [{ id: 'a', kind: 'transformer', ref: 'T1', value: '', x: 0, y: 0, rot: 0 }], wires: [] }, /unknown component kind/],
    ['bad rotation', { components: [{ id: 'a', kind: 'resistor', ref: 'R1', value: '', x: 0, y: 0, rot: 5 }], wires: [] }, /"rot"/],
    ['NaN coordinate', { components: [{ id: 'a', kind: 'resistor', ref: 'R1', value: '', x: null, y: 0, rot: 0 }], wires: [] }, /"x"/],
  ])('rejects %s', (_name, input, error) => {
    expect(() => parseSchematic(input)).toThrow(error);
  });

  it('rejects dangling references, bad pins, self-attachment and duplicate ids', () => {
    const missing = good();
    missing.wires[0]!.a = { kind: 'pin', compId: 'nope', pinId: '1' };
    expect(() => parseSchematic(missing)).toThrow(/missing component/);

    const badPin = good();
    badPin.wires[0]!.a = { kind: 'pin', compId: 'R1', pinId: '9' };
    expect(() => parseSchematic(badPin)).toThrow(/no pin "9"/);

    const self = good();
    self.wires[0]!.b = { kind: 'wire', wireId: 'w1', ratio: 0.5 };
    expect(() => parseSchematic(self)).toThrow(/attached to itself/);

    const dup = good();
    dup.wires[0]!.id = 'R1';
    expect(() => parseSchematic(dup)).toThrow(/duplicate id/);
  });

  it('rejects junction cycles and out-of-range ratios', () => {
    const cyc = good();
    cyc.wires[0]!.b = { kind: 'wire', wireId: 'w2', ratio: 0.5 };
    cyc.wires[1]!.b = { kind: 'wire', wireId: 'w1', ratio: 0.5 };
    expect(() => parseSchematic(cyc)).toThrow(/cycle/);

    const ratio = good();
    ratio.wires[3]!.b = { kind: 'wire', wireId: 'w3', ratio: 1.5 };
    expect(() => parseSchematic(ratio)).toThrow(/ratio/);
  });
});
