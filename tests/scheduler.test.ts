import { describe, expect, it } from 'vitest';
import { FRAME_BUDGET_MS, StepRunner } from '../src/engine/scheduler';

/** A generator of `n` steps that returns 'done', counting how many steps ran. */
function counter(n: number, onStep: () => void = () => {}) {
  const seen = { steps: 0, closed: false };
  function* gen(): Generator<void, string> {
    try {
      for (let i = 0; i < n; i++) {
        seen.steps++;
        onStep();
        yield;
      }
      return 'done';
    } finally {
      seen.closed = true;
    }
  }
  return { gen: gen(), seen };
}

/** Fake clock + frame queue: frames run only when the test calls tick(). */
function harness<T>(gen: Generator<void, T>) {
  let clock = 0;
  let queued: (() => void) | null = null;
  let frames = 0;
  const done: T[] = [];
  const runner = new StepRunner(gen, {
    onFrame: () => frames++,
    onDone: (r) => done.push(r),
    now: () => clock,
    nextFrame: (cb) => {
      queued = cb;
      return 1;
    },
    cancelFrame: () => {
      queued = null;
    },
  });
  const tick = () => {
    const cb = queued;
    queued = null;
    cb?.();
  };
  return { runner, tick, done, frames: () => frames, pending: () => queued !== null, advanceClock: (ms: number) => (clock += ms) };
}

describe('StepRunner', () => {
  it('runs at most stepsPerFrame steps per frame and reports the result once', () => {
    const { gen, seen } = counter(10);
    const h = harness(gen);
    h.runner.stepsPerFrame = 4;
    h.runner.start();
    h.tick();
    expect(seen.steps).toBe(4);
    h.tick();
    expect(seen.steps).toBe(8);
    h.tick(); // 2 steps left, then the generator returns
    h.tick();
    expect(h.done).toEqual(['done']);
    expect(h.runner.isFinished).toBe(true);
    expect(h.pending()).toBe(false);
  });

  it('stops a frame when the time budget is used up', () => {
    const ref: { h?: ReturnType<typeof harness<string>> } = {};
    const { gen, seen } = counter(100, () => ref.h!.advanceClock(FRAME_BUDGET_MS / 2));
    const h = (ref.h = harness(gen));
    h.runner.stepsPerFrame = 1000;
    h.runner.start();
    h.tick();
    expect(seen.steps).toBe(2); // two half-budget steps fill the frame
  });

  it('pause stops frames; step runs exactly one; resume continues', () => {
    const { gen, seen } = counter(10);
    const h = harness(gen);
    h.runner.stepsPerFrame = 3;
    h.runner.start();
    h.runner.pause();
    expect(h.pending()).toBe(false);
    h.runner.step();
    expect(seen.steps).toBe(1);
    expect(h.frames()).toBe(1); // step repaints
    h.runner.resume();
    h.tick();
    expect(seen.steps).toBe(4);
  });

  it('skipToEnd ignores the step limit (only the time budget applies)', () => {
    const { gen, seen } = counter(500);
    const h = harness(gen);
    h.runner.stepsPerFrame = 1;
    h.runner.start();
    h.runner.skipToEnd();
    h.tick();
    expect(seen.steps).toBe(500);
    expect(h.done).toEqual(['done']);
  });

  it('cancel closes the generator and never calls onDone', () => {
    const { gen, seen } = counter(10);
    const h = harness(gen);
    h.runner.stepsPerFrame = 3;
    h.runner.start();
    h.tick();
    h.runner.cancel();
    expect(seen.closed).toBe(true);
    expect(h.pending()).toBe(false);
    h.runner.resume();
    h.runner.step();
    expect(h.done).toEqual([]);
  });

  it('an error in the algorithm ends the run through onError (never leaves it running)', () => {
    function* boom(): Generator<void, string> {
      yield;
      throw new Error('kaput');
    }
    const errors: unknown[] = [];
    let queued: (() => void) | null = null;
    const done: string[] = [];
    const r = new StepRunner(boom(), {
      onFrame() {},
      onDone: (x) => done.push(x),
      onError: (e) => errors.push(e),
      now: () => 0,
      nextFrame: (cb) => ((queued = cb), 1),
      cancelFrame: () => (queued = null),
    });
    r.start();
    const cb = queued as (() => void) | null;
    queued = null;
    cb?.();
    expect(errors.map((e) => (e as Error).message)).toEqual(['kaput']);
    expect(done).toEqual([]);
    expect(r.isFinished).toBe(true);
    expect(queued).toBeNull();
  });
});
