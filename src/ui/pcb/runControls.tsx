/**
 * Shared by the Placement and Router panels: one animated algorithm run at a
 * time, driven by a StepRunner. Locks editing (editor.busy) while it runs,
 * offers pause / step / skip / cancel and a speed slider, polls the live
 * stats ~10× a second, and refuses to apply a result if the design changed
 * underneath the run (e.g. another browser tab saved the project).
 */
import { useEffect, useRef, useState } from 'react';
import type { Design } from '../../core/pcb/types';
import type { StepRunner } from '../../engine/scheduler';
import { editor } from '../../state/editor';

/** A run's algorithm threw: tell the user (the run then ends like a cancel). */
export function reportRunError(e: unknown): void {
  console.error(e);
  editor.set({ notice: `The run stopped with an error: ${e instanceof Error ? e.message : String(e)}` });
}

/** Speed slider position (0..100) -> steps per frame, logarithmic: 1 ... 5000. */
export const stepsFor = (pos: number) => Math.max(1, Math.round(Math.pow(5000, pos / 100)));

/** Something animating: its runner, and how to stop it and clean up its drawing. */
export interface ActiveRun {
  runner: StepRunner<unknown>;
  cancel(): void;
}

export function useRunControls(initialSpeed: number) {
  const run = useRef<ActiveRun | null>(null);
  const startedFrom = useRef<Design | null>(null);
  const t0 = useRef(0);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeedPos] = useState(initialSpeed);
  const [elapsed, setElapsed] = useState(0);
  const [, setTick] = useState(0); // re-render to show polled stats

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      setTick((t) => t + 1);
      setElapsed(performance.now() - t0.current);
    }, 100);
    return () => clearInterval(id);
  }, [running]);

  // Unmounted mid-run (tab switch, hot reload): stop the run AND unlock editing.
  useEffect(
    () => () => {
      if (!run.current) return;
      run.current.cancel();
      run.current = null;
      editor.set({ busy: false });
    },
    [],
  );

  return {
    running,
    paused,
    speed,
    elapsed,
    setSpeed(pos: number) {
      setSpeedPos(pos);
      if (run.current) run.current.runner.stepsPerFrame = stepsFor(pos);
    },
    /** Start `r` for `design` (call r.start() is done here). */
    begin(r: ActiveRun, design: Design) {
      startedFrom.current = design;
      editor.set({ busy: true, pcbSelection: [] });
      t0.current = performance.now();
      r.runner.stepsPerFrame = stepsFor(speed);
      run.current = r;
      setRunning(true);
      setPaused(false);
      r.runner.start();
    },
    /**
     * The run ended (finished or cancelled). Returns the design it started from if the result can
     * still be applied, or null if the design changed meanwhile (a notice is shown).
     */
    end(finished: boolean, same: (from: Design, now: Design) => boolean): Design | null {
      run.current = null;
      setRunning(false);
      setPaused(false);
      editor.set({ busy: false });
      setElapsed(performance.now() - t0.current);
      const from = startedFrom.current;
      if (!finished || !from) return null;
      if (!same(from, editor.get().doc.present)) {
        editor.set({ notice: 'The design changed during the run (another tab?), so the result was discarded. Run it again.' });
        return null;
      }
      return from;
    },
    pause() {
      run.current?.runner.pause();
      setPaused(true);
    },
    resume() {
      run.current?.runner.resume();
      setPaused(false);
    },
    step() {
      run.current?.runner.step();
    },
    skip() {
      run.current?.runner.skipToEnd();
      setPaused(false);
    },
    cancel() {
      run.current?.cancel();
    },
  };
}

export type RunControls = ReturnType<typeof useRunControls>;

/** Pause / Resume / Step / Skip / Cancel and the speed slider. `idle` is shown when nothing runs. */
export function RunButtons({ ctl, idle, onCancel }: { ctl: RunControls; idle: React.ReactNode; onCancel(): void }) {
  return (
    <>
      {!ctl.running ? (
        <div className="run-buttons">{idle}</div>
      ) : (
        <div className="run-buttons">
          {ctl.paused ? <button onClick={ctl.resume}>▶ Resume</button> : <button onClick={ctl.pause}>⏸ Pause</button>}
          <button onClick={ctl.step} disabled={!ctl.paused} title="One step">Step</button>
          <button onClick={ctl.skip}>⏭ Skip</button>
          <button className="danger" onClick={onCancel}>✕ Cancel</button>
        </div>
      )}
      <label className="speed">
        Speed: {stepsFor(ctl.speed)} steps/frame
        <input type="range" min={0} max={100} value={ctl.speed} onChange={(e) => ctl.setSpeed(Number(e.target.value))} />
      </label>
    </>
  );
}
