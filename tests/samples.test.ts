import { describe, expect, it } from 'vitest';
import { SAMPLES, SAMPLE_ERRORS } from '../src/ui/samples';
import { wirePoints } from '../src/core/schematic/geometry';
import { buildNetlist } from '../src/core/schematic/netlist';
import { runErc } from '../src/core/schematic/erc';

// Same list the app uses, so a newly added sample file is checked automatically.
describe.each(SAMPLES)('sample $file', (sample) => {
  it('is drawn with horizontal/vertical wires only', () => {
    for (const w of sample.schematic.wires) {
      const pts = wirePoints(sample.schematic, w.id);
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1]!, pts[i]!];
        expect(a.x === b.x || a.y === b.y, `${sample.file} wire ${w.id} segment ${i}`).toBe(true);
      }
    }
  });

  it('passes ERC with no errors or warnings', () => {
    expect(runErc(sample.schematic, buildNetlist(sample.schematic))).toEqual([]);
  });
});

it('every sample file is valid (the app skips bad ones, the tests must not)', () => {
  expect(SAMPLE_ERRORS).toEqual([]);
});

it('finds at least the two required samples', () => {
  expect(SAMPLES.map((s) => s.file)).toEqual(expect.arrayContaining(['series-led.json', 'bridge-rectifier.json']));
});
