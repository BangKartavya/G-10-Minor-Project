import { describe, expect, it } from 'vitest';
import { BinaryHeap } from '../src/core/ds/binaryHeap';
import { mulberry32 } from '../src/core/util/prng';

describe('BinaryHeap', () => {
  it('pops in ascending key order and keeps the heap property after every op', () => {
    const rng = mulberry32(9);
    const heap = new BinaryHeap(2); // tiny capacity forces several grow() calls
    const keys: number[] = [];
    for (let i = 0; i < 500; i++) {
      const k = Math.floor(rng.next() * 100); // many duplicate keys on purpose
      heap.push(i, k);
      keys.push(k);
      expect(heap.isValid()).toBe(true);
    }
    keys.sort((a, b) => a - b);
    const popped: number[] = [];
    while (heap.size > 0) {
      popped.push(heap.peekKey());
      heap.pop();
      expect(heap.isValid()).toBe(true);
    }
    expect(popped).toEqual(keys);
  });

  it('returns the value stored with each key', () => {
    const heap = new BinaryHeap();
    heap.push(10, 3.5);
    heap.push(20, 1.25);
    heap.push(30, 2);
    expect(heap.pop()).toBe(20);
    expect(heap.pop()).toBe(30);
    expect(heap.pop()).toBe(10);
  });

  it('handles interleaved push/pop', () => {
    const rng = mulberry32(5);
    const heap = new BinaryHeap();
    const reference: number[] = [];
    for (let i = 0; i < 2000; i++) {
      if (reference.length > 0 && rng.next() < 0.4) {
        reference.sort((a, b) => a - b);
        expect(heap.peekKey()).toBe(reference.shift());
        heap.pop();
      } else {
        const k = rng.next();
        heap.push(i, k);
        reference.push(k);
      }
      expect(heap.size).toBe(reference.length);
    }
  });

  it('breaks equal keys by the tie value (A* passes tie = -g to prefer larger g)', () => {
    const heap = new BinaryHeap();
    heap.push(1, 5, -2); // f=5, g=2
    heap.push(2, 5, -7); // f=5, g=7  -> should come out first
    heap.push(3, 4, 0); //  smaller f beats any tie
    heap.push(4, 5, -4);
    expect([heap.pop(), heap.pop(), heap.pop(), heap.pop()]).toEqual([3, 2, 4, 1]);
  });

  it('keeps (key, tie) order on random input', () => {
    const rng = mulberry32(77);
    const heap = new BinaryHeap();
    const ref: [number, number][] = [];
    for (let i = 0; i < 400; i++) {
      const k = rng.int(5);
      const t = rng.int(5);
      heap.push(i, k, t);
      ref.push([k, t]);
    }
    ref.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [k] of ref) {
      expect(heap.peekKey()).toBe(k);
      heap.pop();
      expect(heap.isValid()).toBe(true);
    }
  });

  it('rejects NaN keys and ties', () => {
    const heap = new BinaryHeap();
    expect(() => heap.push(1, NaN)).toThrow(RangeError);
    expect(() => heap.push(1, 0, NaN)).toThrow(RangeError);
    expect(heap.size).toBe(0);
  });

  it('normalises odd capacity hints instead of crashing or losing entries', () => {
    for (const cap of [1.5, NaN, 0, -3]) {
      const heap = new BinaryHeap(cap);
      for (let i = 10; i > 0; i--) heap.push(i, i);
      expect(heap.size).toBe(10);
      expect(heap.pop()).toBe(1);
    }
  });

  it('throws on empty pop and resets with clear()', () => {
    const heap = new BinaryHeap();
    expect(() => heap.pop()).toThrow();
    heap.push(1, 1);
    heap.clear();
    expect(heap.size).toBe(0);
  });
});
