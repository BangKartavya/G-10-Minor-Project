import { useRef, useState } from 'react';
import type { RouteResult, RouteStats } from '../../core/routing/router';
import type { Design, NetOrder, RouteAlgorithm, RouterSettings } from '../../core/pcb/types';
import type { Netlist } from '../../core/schematic/netlist';
import { editor, useEditor } from '../../state/editor';
import type { PcbCanvasHandle } from './PcbCanvas';
import { RouteRun } from './routeRun';
import { RunButtons, useRunControls } from './runControls';

/** The parts of a design a routing result depends on (if any changed, the result no longer fits). */
const routingInputs = (d: Design) => [d.schematic, d.pcb.placements, d.pcb.board, d.pcb.rules, d.pcb.traces, d.pcb.vias]; // kept copper too (Route only)
const sameInputs = (a: Design, b: Design) => routingInputs(a).every((x, i) => x === routingInputs(b)[i]);

/** Router settings, run controls and live statistics. */
export function RoutePanel({ design, netlist, canvas }: { design: Design; netlist: Netlist; canvas: React.RefObject<PcbCanvasHandle | null> }) {
  const settings = useEditor((s) => s.router);
  const busy = useEditor((s) => s.busy);
  const ctl = useRunControls(45);
  const run = useRef<RouteRun | null>(null);
  const [last, setLast] = useState<RouteResult | null>(null);
  const [final, setFinal] = useState<RouteStats | null>(null);
  const running = ctl.running;

  // Router choices aren't undoable edits (see EditorState.router); they're saved with the project.
  const set = (patch: Partial<RouterSettings>) => editor.set({ router: { ...editor.get().router, ...patch } });

  const finish = (result: RouteResult | null) => {
    run.current = null;
    if (result) setFinal({ ...result.stats });
    const from = ctl.end(!!result, sameInputs);
    if (!from || !result) return; // cancelled, or the design changed meanwhile
    setLast(result);
        // Route only: the tracks the run started with stay, the new ones are added.
    editor.editDesign((d) => ({ ...d, pcb: { ...d.pcb, traces: [...from.pcb.traces, ...result.traces], vias: [...from.pcb.vias, ...result.vias] } }));
  };

  const start = () => {
    const stage = canvas.current?.stage();
    if (!stage) return;
    setLast(null);
    setFinal(null);
    const r = new RouteRun(stage, design, netlist, settings, finish);
    run.current = r;
    ctl.begin(r, design);
  };

  const s = running ? run.current?.stats : final;
  return (
    <section>
      <h3 className="spaced">Router</h3>
      <div className="form compact">
        <label>
          Algorithm
          <select value={settings.algorithm} disabled={running} onChange={(e) => set({ algorithm: e.target.value as RouteAlgorithm })}>
            <option value="astar">A* (penalties)</option>
            <option value="lee">Lee (BFS wavefront)</option>
            <option value="pathfinder">PathFinder (negotiated congestion)</option>
          </select>
        </label>
        <label>
          Net order
          <select value={settings.order} disabled={running} onChange={(e) => set({ order: e.target.value as NetOrder })}>
            <option value="hpwl-asc">Shortest first (HPWL)</option>
            <option value="hpwl-desc">Longest first (HPWL)</option>
            <option value="pins-asc">Fewest pins first</option>
          </select>
        </label>
        {settings.algorithm !== 'lee' && (
          <div className="penalties" title="Extra cost in grid steps. Admissible for any value ≥ 0.">
            <Penalty label="Bend" value={settings.bendPenalty} disabled={running} onChange={(v) => set({ bendPenalty: v })} />
            <Penalty label="Via" value={settings.viaPenalty} disabled={running} onChange={(v) => set({ viaPenalty: v })} />
            <Penalty label="Wrong dir." value={settings.wrongDirPenalty} disabled={running} onChange={(v) => set({ wrongDirPenalty: v })} />
          </div>
        )}
      </div>

      <RunButtons
        ctl={ctl}
        onCancel={() => {
          ctl.cancel();
          finish(null);
        }}
        idle={
          <>
            <button className="primary" onClick={start} disabled={busy} title="Route the connections still missing; existing tracks (yours or earlier runs) stay. Clear tracks first to route everything again.">▶ Route only</button>
            <button onClick={() => editor.editDesign((d) => ({ ...d, pcb: { ...d.pcb, traces: [], vias: [] } }))} disabled={busy || (!design.pcb.traces.length && !design.pcb.vias.length)}>
              Clear tracks
            </button>
          </>
        }
      />
      {s && (
        <table className="stats">
          <tbody>
            <tr><td>Nets routed</td><td>{s.netsRouted} / {s.netsTotal}</td></tr>
            <tr><td>Current net</td><td>{s.currentNet || '—'}</td></tr>
            <tr><td>Nodes expanded</td><td>{s.expanded.toLocaleString()}</td></tr>
            <tr title="New tracks from this run (kept tracks not counted)"><td>Track added</td><td>{s.lengthMm.toFixed(1)} mm</td></tr>
            <tr><td>Vias added</td><td>{s.vias}</td></tr>
            <tr><td>Bends</td><td>{s.bends}</td></tr>
            {s.iterations > 0 && (
              <tr title="PathFinder: nets may share cells while negotiating; shared cells cost more each iteration until none are left">
                <td>Iterations (shared cells)</td><td>{s.iterations} ({s.overused})</td>
              </tr>
            )}
            <tr title="Attempts to free space for a failed net by removing and rerouting nets in its way"><td>Rip-ups (kept)</td><td>{s.ripups} ({s.ripupsKept})</td></tr>
            <tr><td>Time</td><td>{(ctl.elapsed / 1000).toFixed(2)} s</td></tr>
          </tbody>
        </table>
      )}
      {last && last.unrouted.length > 0 && (
        <div className="unrouted">
          <p className="error small">Not routed:</p>
          <ul>
            {last.unrouted.map((u) => (
              <li key={u.net} className="small"><strong>{u.net}</strong>: {u.reason}</li>
            ))}
          </ul>
        </div>
      )}
      {last && last.unrouted.length === 0 && <p className="ok small">✓ All nets routed.</p>}
    </section>
  );
}

function Penalty({ label, value, disabled, onChange }: { label: string; value: number; disabled: boolean; onChange: (v: number) => void }) {
  return (
    <label>
      {label}
      <input
        type="number"
        min={0}
        step={0.5}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v) && v >= 0) onChange(v); // negative penalties would break admissibility
        }}
      />
    </label>
  );
}
