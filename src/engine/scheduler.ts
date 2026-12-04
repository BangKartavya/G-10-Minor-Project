/**
 * Runs a step-by-step algorithm (a generator that yields after each small
 * step) inside the browser's animation frames, so the page never freezes:
 * each frame runs at most `stepsPerFrame` steps AND stops after ~8 ms,
 * whichever comes first. The rest of the 16 ms frame is left for drawing.
 *
 *   play / pause      start or stop pulling steps
 *   step()            exactly one step (while paused)
 *   skipToEnd()       as many steps as fit in each frame, no step limit
 *   cancel()          stop and throw the generator away
 */
export const FRAME_BUDGET_MS = 8;

export class StepRunner<T> {
  stepsPerFrame = 20;
  private paused = false;
  private skipping = false;
  private finished = false;
  private raf = 0;

  constructor(
    private readonly gen: Generator<void, T>,
    private readonly hooks: {
      /** After each frame's batch (repaint the heatmap here). */
      onFrame(): void;
      onDone(result: T): void;
      /** The algorithm threw: the run is over (onDone is not called). Without this hook the error is rethrown. */
      onError?(error: unknown): void;
      /** Clock and frame scheduler, swappable for tests. */
      now?: () => number;
      nextFrame?: (cb: () => void) => number;
      cancelFrame?: (id: number) => void;
    },
  ) {}

  get isPaused(): boolean {
    return this.paused;
  }
  get isSkipping(): boolean {
    return this.skipping;
  }
  get isFinished(): boolean {
    return this.finished;
  }

  start(): void {
    this.schedule();
  }

  pause(): void {
    this.paused = true;
    this.unschedule();
  }

  resume(): void {
    if (this.finished) return;
    this.paused = false;
    this.schedule();
  }

  /** One step while paused (for following the search cell by cell). */
  step(): void {
    if (this.finished) return;
    this.advance(1);
    this.hooks.onFrame();
  }

  skipToEnd(): void {
    this.skipping = true;
    this.resume();
  }

  cancel(): void {
    this.finished = true;
    this.unschedule();
    this.gen.return(undefined as never);
  }

  private schedule(): void {
    if (this.raf || this.finished) return;
    this.raf = (this.hooks.nextFrame ?? requestAnimationFrame)(this.frame);
  }

  private unschedule(): void {
    if (this.raf) (this.hooks.cancelFrame ?? cancelAnimationFrame)(this.raf);
    this.raf = 0;
  }

  private frame = (): void => {
    this.raf = 0;
    if (this.paused || this.finished) return;
    this.advance(this.skipping ? Infinity : this.stepsPerFrame);
    this.hooks.onFrame();
    this.schedule();
  };

  /** Run up to `limit` steps, but never past the frame's time budget. */
  private advance(limit: number): void {
    const now = this.hooks.now ?? (() => performance.now());
    const t0 = now();
    for (let n = 0; n < limit; n++) {
      let r: IteratorResult<void, T>;
      try {
        r = this.gen.next();
      } catch (e) {
        // A throw inside the algorithm must still end the run, or the UI stays locked "running".
        this.finished = true;
        this.unschedule();
        if (!this.hooks.onError) throw e;
        this.hooks.onError(e);
        return;
      }
      if (r.done) {
        this.finished = true;
        this.unschedule();
        this.hooks.onDone(r.value);
        return;
      }
      if (now() - t0 >= FRAME_BUDGET_MS) return;
    }
  }
}
