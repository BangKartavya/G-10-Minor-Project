import { describe, expect, it } from 'vitest';
import { padIslands } from '../src/core/pcb/connectivity';
import type { NetPad } from '../src/core/pcb/ratsnest';
import type { Trace } from '../src/core/pcb/types';

const pad = (x: number, y: number, square = false): NetPad => ({ compId: `P${x}`, pad: '1', at: { x, y }, r: 0.8, square });
const track = (layer: 'top' | 'bottom', ...pts: [number, number][]): Trace => ({ net: 'N', layer, points: pts.map(([x, y]) => ({ x, y })) });
const joined = (ids: number[]) => new Set(ids).size === 1;

// Regression: only track ENDS used to count, so router copper that touched mid-track was
// reported as an unrouted connection (Astable LED flasher, 50 × 40 board, seed 1).
describe('padIslands: copper touching anywhere connects', () => {
  it('a track running straight through a pad (round and square)', () => {
    expect(joined(padIslands([pad(0, 0), pad(5, 0), pad(10, 0)], [track('top', [0, 0], [10, 0])], []))).toBe(true);
    expect(joined(padIslands([pad(0, 0), pad(5, 0, true), pad(10, 0)], [track('top', [0, 0], [10, 0])], []))).toBe(true);
  });

  it('a via on the middle of a track, then a track on the other layer', () => {
    const ids = padIslands([pad(0, 0), pad(10, 0), pad(5, 8)], [track('top', [0, 0], [10, 0]), track('bottom', [5, 0], [5, 8])], [{ net: 'N', x: 5, y: 0 }]);
    expect(joined(ids)).toBe(true);
  });

  it('two tracks crossing mid-segment on the same layer', () => {
    expect(joined(padIslands([pad(0, 0), pad(0, 10)], [track('top', [0, 0], [10, 0]), track('top', [5, -5], [5, 5]), track('top', [5, 5], [5, 10], [0, 10])], []))).toBe(true);
  });

  it('still keeps apart what does not touch: other layer without a via, a near miss', () => {
    expect(joined(padIslands([pad(0, 0), pad(5, 8)], [track('top', [0, 0], [10, 0]), track('bottom', [5, 0], [5, 8])], []))).toBe(false);
    expect(joined(padIslands([pad(0, 0), pad(10, 0)], [track('top', [0, 0], [4, 0]), track('top', [4.01, 0], [10, 0])], []))).toBe(false);
  });
});
