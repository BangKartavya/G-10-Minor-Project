import { useMemo, useRef, useState } from 'react';
import type { AutoResult } from '../../core/autoRoute';
import { placementProblems, type AnnealResult, type AnnealStats } from '../../core/placement/anneal';
import type { RouteStats } from '../../core/routing/router';
import type { Design } from '../../core/pcb/types';
import type { Netlist } from '../../core/schematic/netlist';
import { editor, useEditor } from '../../state/editor';
import type { PcbCanvasHandle } from './PcbCanvas';
import { AutoRun } from './autoRun';
import { PlaceRun } from './placeRun';
import { RunButtons, useRunControls } from './runControls';

/** A placement result fits only the parts, board and frozen flags it was computed for. */
const placementInputs = (d: Design) => [d.schematic, d.pcb.placements, d.pcb.board];
const sameInputs = (a: Design, b: Design) => placementInputs(a).every((x, i) => x === placementInputs(b)[i]);

/**
 * One-click Auto Route (place, then route, one retry) and Place only
 * (simulated annealing): seed, run controls, live stats and the cost chart.
 */
export function PlacePanel({ design, netlist, canvas }: { design: Design; netlist: Netlist; canvas: React.RefObject<PcbCanvasHandle | null> }) {
  const busy = useEditor((s) => s.busy);
  const ctl = useRunControls(70);
  const run = useRef<PlaceRun | AutoRun | null>(null);
  const settings = useEditor((s) => s.router);
  const [seed, setSeed] = useState(1);
  const [final, setFinal] = useState<{ stats: AnnealStats; warning: string | null; auto?: AutoResult } | null>(null);
  const problems = useMemo(() => placementProblems(design), [design]);

  const finish = (result: AnnealResult | null) => {
    const r = run.current;
    run.current = null;
    if (result) setFinal({ stats: result.stats, warning: result.warning });
    if (ctl.end(!!result, sameInputs) && result) {
      // One undo step. Old tracks no longer fit the new positions, so they go too.
      editor.editDesign((d) => ({ ...d, pcb: { ...d.pcb, placements: result.placements, traces: [], vias: [] } }));
    }
    // Whatever happened (applied, discarded, cancelled), draw the parts where the design has them:
    // react-konva won't re-apply position props that didn't change.
    r?.poser.pose(editor.get().doc.present.pcb.placements);
  };

  const finishAuto = (result: AutoResult | null) => {
    const r = run.current;
    run.current = null;
    if (result) setFinal({ stats: result.place, warning: result.warning, auto: result });
    if (ctl.end(!!result, sameInputs) && result) {
      // One undo step for the whole Auto Route: new placement, old tracks replaced.
      editor.editDesign((d) => ({ ...d, pcb: { ...d.pcb, placements: result.placements, traces: result.traces, vias: result.vias } }));
    }
    r?.poser.pose(editor.get().doc.present.pcb.placements);
  };

  const start = (auto: boolean) => {
    const stage = canvas.current?.stage();
    if (!stage || problems.length) return;
    setFinal(null);
    const r = auto ? new AutoRun(stage, design, netlist, settings, seed, finishAuto) : new PlaceRun(stage, design, netlist, { seed }, finish);
    run.current = r;
    ctl.begin(r, design);
  };

  const live = run.current;
  const s = ctl.running ? (live instanceof AutoRun ? live.stats.place : live?.stats) : final?.stats;
  const routing: RouteStats | null = ctl.running && live instanceof AutoRun && live.stats.phase !== 'placing' ? live.stats.route : null;
  return (
    <section>
      <h3>Auto Route</h3>
      <div className="form compact">
        <label title="Same seed, same placement: runs can be repeated exactly">
          Seed
          <span className="seed">
            <input type="number" min={0} step={1} value={seed} disabled={ctl.running} onChange={(e) => Number.isInteger(Number(e.target.value)) && setSeed(Math.max(0, Number(e.target.value)))} />
            <button onClick={() => setSeed(Math.floor(Math.random() * 1e6))} disabled={ctl.running} title="Random seed">🎲</button>
          </span>
        </label>
      </div>
      <RunButtons
        ctl={ctl}
        onCancel={() => {
          ctl.cancel();
          finish(null);
        }}
        idle={
          <>
            <button className="primary" onClick={() => start(true)} disabled={busy || problems.length > 0} title="Place the parts (simulated annealing), then route every net. Frozen parts stay put; existing tracks are replaced. One undo step.">
              ⚡ Auto Route
            </button>
            <button onClick={() => start(false)} disabled={busy || problems.length > 0} title="Only place the parts (simulated annealing). Existing tracks are removed.">
              Place only
            </button>
          </>
        }
      />
      {!ctl.running && problems.map((p) => <p key={p} className="error small">{p}</p>)}
      {live instanceof AutoRun && ctl.running && (
        <p className="small muted">
          Attempt {live.stats.attempt} of 2 · {live.stats.phase === 'placing' ? 'placing parts' : 'routing'}
        </p>
      )}
      {routing && (
        <table className="stats">
          <tbody>
            <tr><td>Nets routed</td><td>{routing.netsRouted} / {routing.netsTotal}</td></tr>
            <tr><td>Nodes expanded</td><td>{routing.expanded.toLocaleString()}</td></tr>
            <tr><td>Track length</td><td>{routing.lengthMm.toFixed(1)} mm</td></tr>
          </tbody>
        </table>
      )}
      {!routing && s && (
        <>
          <CostChart history={s.history} />
          <table className="stats">
            <tbody>
              <tr><td>Iteration</td><td>{s.iteration.toLocaleString()}</td></tr>
              <tr><td>Temperature</td><td>{s.temperature.toPrecision(3)}</td></tr>
              <tr><td>Cost (current / best)</td><td>{s.cost.toFixed(1)} / {s.bestCost.toFixed(1)}</td></tr>
              <tr title="Half-perimeter wire length, summed over nets"><td>HPWL</td><td>{s.hpwl.toFixed(1)} mm</td></tr>
              <tr><td>Overlap</td><td>{s.overlap.toFixed(1)} mm²</td></tr>
              <tr><td>Accepted</td><td>{(s.acceptRate * 100).toFixed(0)} %</td></tr>
              <tr><td>Time</td><td>{(ctl.elapsed / 1000).toFixed(2)} s</td></tr>
            </tbody>
          </table>
        </>
      )}
      {final?.warning && <p className="warn small">{final.warning}</p>}
      {final?.auto && <AutoSummary r={final.auto} />}
    </section>
  );
}

function AutoSummary({ r }: { r: AutoResult }) {
  return (
    <div className="small">
      <p className={r.unrouted.length ? 'warn' : 'ok'}>
        {r.unrouted.length ? `${r.unrouted.length} net${r.unrouted.length > 1 ? 's' : ''} not routed` : '✓ Placed and fully routed'}
        {' '}({r.attempts === 2 ? `retried; attempt ${r.kept} kept` : 'first attempt'}): {r.route.lengthMm.toFixed(1)} mm, {r.route.vias} vias, {r.route.bends} bends.
      </p>
      {r.unrouted.length > 0 && (
        <ul className="unrouted">
          {r.unrouted.map((u) => (
            <li key={u.net}><strong>{u.net}</strong>: {u.reason}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Cost per temperature step: current (grey) and best so far (blue). */
function CostChart({ history }: { history: AnnealStats['history'] }) {
  if (history.length < 2) return null;
  const W = 220;
  const H = 70;
  const max = Math.max(...history.map((h) => h.cost));
  const min = Math.min(...history.map((h) => h.best));
  const last = history[history.length - 1]!.iteration || 1;
  const pts = (key: 'cost' | 'best') =>
    history.map((h) => `${((h.iteration / last) * W).toFixed(1)},${(H - ((h[key] - min) / (max - min || 1)) * (H - 4) - 2).toFixed(1)}`).join(' ');
  return (
    <svg className="cost-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Annealing cost over time">
      <polyline points={pts('cost')} fill="none" stroke="#9a9a9a" strokeWidth={1} />
      <polyline points={pts('best')} fill="none" stroke="#2f6fde" strokeWidth={1.5} />
    </svg>
  );
}
