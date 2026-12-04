import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FOOTPRINTS } from '../../core/model/footprints';
import type { ComponentKind, Point } from '../../core/model/types';
import { boardSvg } from '../../core/export/boardSvg';
import { checkBoard } from '../../core/pcb/boardCheck';
import type { DrcReport } from '../../core/pcb/drc';
import { movePlacements, rotatePlacements, setBoard, setFrozen, setRules } from '../../core/pcb/edit';
import { checkBoardSize, checkRules, gridPitch } from '../../core/pcb/rules';
import type { Board, Design, DesignRules } from '../../core/pcb/types';
import { deleteItems } from '../../core/schematic/edit';
import { analyse } from '../../core/schematic/erc';
import { endPosition } from '../../core/schematic/geometry';
import { downloadBlob, safeFileName } from '../../state/download';
import { editor, useEditor } from '../../state/editor';
import { PCB_COLORS, PcbCanvas, type LayerVisibility, type PcbCanvasHandle } from './PcbCanvas';
import { PlacePanel } from './PlacePanel';
import { RoutePanel } from './RoutePanel';
import { nextSelection, type SelectMode } from './selection';
import { useManualRoute } from './useManualRoute';

/** Freeze all if any selected part is free, otherwise unfreeze all (one key toggles a mixed selection sensibly). */
async function exportBoard(kind: 'png' | 'svg', design: Design, canvas: PcbCanvasHandle | null) {
  const name = safeFileName(editor.get().project.name);
  if (kind === 'svg') return downloadBlob(new Blob([boardSvg(design, editor.get().project.name)], { type: 'image/svg+xml' }), `${name}.board.svg`);
  const png = await canvas?.boardPng();
  if (png) downloadBlob(png, `${name}.board.png`);
  else editor.set({ notice: 'Could not render the board as PNG.' });
}

function toggleFreeze(ids: string[]) {
  if (!ids.length) return;
  const placed = editor.get().doc.present.pcb.placements.filter((p) => ids.includes(p.compId));
  const freeze = placed.some((p) => !p.frozen);
  editor.editDesign((d) => setFrozen(d, new Set(ids), freeze));
}

function deleteParts(ids: string[]) {
  if (!ids.length) return;
  // One design: deleting on the board deletes the part from the schematic (undoable).
  editor.edit((s) => deleteItems(s, new Set(ids), new Set(), (wireId, ratio) => endPosition(s, { kind: 'wire', wireId, ratio })));
  editor.set({ pcbSelection: [] });
}

export function PcbEditor() {
  const design = useEditor((s) => s.doc.present);
  const selection = useEditor((s) => s.pcbSelection);
  const canUndo = useEditor((s) => s.doc.past.length > 0);
  const canRedo = useEditor((s) => s.doc.future.length > 0);
  const canvas = useRef<PcbCanvasHandle>(null);
  const cursor = useRef<HTMLSpanElement>(null);
  const busy = useEditor((s) => s.busy);
  const [visible, setVisible] = useState<LayerVisibility>({ edge: true, pads: true, courtyard: true, silk: true, ratsnest: true, fCu: true, bCu: true });

  const { netlist } = useMemo(() => analyse(design.schematic), [design.schematic]);
  const issues = useMemo(() => checkBoard(design), [design]);
  const usedKinds = useMemo(() => [...new Set(design.schematic.components.map((c) => c.kind))], [design.schematic]);
  const movable = selection.filter((id) => !design.pcb.placements.find((p) => p.compId === id)?.frozen);

  const onSelect = useCallback((ids: string[], mode: SelectMode) => editor.set({ pcbSelection: nextSelection(editor.get().pcbSelection, ids, mode) }), []);
  const onMove = useCallback((moves: { compId: string; x: number; y: number }[]) => editor.editDesign((d) => movePlacements(d, moves)), []);
  const onToggleFreeze = useCallback((id: string) => {
    const sel = editor.get().pcbSelection;
    toggleFreeze(sel.includes(id) ? sel : [id]); // right-click a selected part: applies to the whole selection
  }, []);
  const copper = useManualRoute(design, netlist, busy);
  const routeCursor = copper.routing ? copper.onCursor : null;
  const onCursor = useCallback(
    (p: Point) => {
      if (cursor.current) cursor.current.textContent = `X ${p.x.toFixed(2)} mm  Y ${p.y.toFixed(2)} mm`;
      routeCursor?.(p); // only the route tool re-renders on mouse moves (rubber band)
    },
    [routeCursor],
  );

  const fit = useCallback(() => canvas.current?.fit(), []);
  usePcbHotkeys(fit);

  return (
    <div className="editor pcb">
      <div className="toolbar">
        <button onClick={editor.undo} disabled={busy || !canUndo} title="Undo (Ctrl+Z)">↶ Undo</button>
        <button onClick={editor.redo} disabled={busy || !canRedo} title="Redo (Ctrl+Y)">↷ Redo</button>
        <span className="sep" />
        <button onClick={() => editor.editDesign((d) => rotatePlacements(d, new Set(movable)))} disabled={busy || !movable.length} title="Rotate (R)">⟳ Rotate</button>
        <button onClick={() => toggleFreeze(selection)} disabled={busy || !selection.length} title="Freeze / unfreeze (L, or right-click a part)">🔒 Freeze</button>
        <button onClick={() => deleteParts(selection)} disabled={busy || !selection.length} title="Delete (Del)">✕ Delete</button>
        <span className="sep" />
        <button className={copper.tool === 'select' ? 'active' : ''} onClick={() => copper.setTool('select')} disabled={busy} title="Select and move parts; click a track or via to select it (Esc)">⬚ Select</button>
        <button className={copper.tool === 'route' ? 'active' : ''} onClick={() => copper.setTool('route')} disabled={busy} title="Draw tracks by hand (X)">⌇ Route track</button>
        <button onClick={() => copper.setLayer(copper.layer === 'top' ? 'bottom' : 'top')} disabled={busy} title="Active copper layer for new tracks (V)">
          <span className="swatch" style={{ background: copper.layer === 'top' ? PCB_COLORS.fCu : PCB_COLORS.bCu }} /> {copper.layer === 'top' ? 'F.Cu' : 'B.Cu'}
        </button>
        <span className="sep" />
        <button onClick={() => canvas.current?.fit()} title="Zoom to fit (F)">⤢ Fit</button>
        <span className="sep" />
        <button onClick={() => exportBoard('png', design, canvas.current)} disabled={busy} title="Save the board as a picture (as shown, ~20 px/mm)">🖼 PNG</button>
        <button onClick={() => exportBoard('svg', design, canvas.current)} disabled={busy} title="Save the board as SVG (real size in mm, one group per layer)">◇ SVG</button>
        <span className="hint muted">{copper.status ?? 'Drag empty space to pan · Shift+drag to select several · wheel to zoom'}</span>
      </div>
      <div className="workspace">
        <aside className="panel">
          <LayersPanel visible={visible} onChange={setVisible} />
          <BoardPanel board={design.pcb.board} />
          <RulesPanel rules={design.pcb.rules} kinds={usedKinds} />
        </aside>
        <PcbCanvas
          handle={canvas}
          design={design}
          netlist={netlist}
          selection={selection}
          visible={visible}
          busy={busy}
          routing={copper.routing}
          overlay={copper.overlay}
          onBoardClick={copper.onBoardClick}
          onBoardDblClick={copper.onBoardDblClick}
          pickCopper={copper.pickCopper}
          onSelect={onSelect}
          onMove={onMove}
          onToggleFreeze={onToggleFreeze}
          onCursor={onCursor}
        />
        <aside className="panel right">
          <PlacePanel design={design} netlist={netlist} canvas={canvas} />
          <RoutePanel design={design} netlist={netlist} canvas={canvas} />
          <DrcPanel report={copper.drc} />
          <h3 className="spaced">Properties</h3>
          <PartProperties design={design} selection={selection} />
          <h3 className="spaced">Board check</h3>
          {issues.length === 0 ? (
            <p className="ok">✓ All parts on the board, no frozen-part problems.</p>
          ) : (
            <ul className="issues">
              {issues.map((i, k) => (
                <li key={k}>
                  <button className={`issue ${i.severity}`} onClick={() => editor.set({ pcbSelection: i.compIds })}>
                    <span className="badge">{i.severity === 'error' ? '●' : '▲'}</span>
                    {i.message}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
      <div className="statusbar">
        <span ref={cursor} className="coords">X 0.00 mm  Y 0.00 mm</span>
        <span>Grid 1.27 mm</span>
        <span>{design.pcb.placements.length} parts · {selection.length} selected</span>
      </div>
    </div>
  );
}

function DrcPanel({ report }: { report: DrcReport }) {
  const { violations, unrouted } = report;
  return (
    <section>
      <h3 className="spaced">DRC</h3>
      {violations.length === 0 ? <p className="ok small">✓ No clearance or short violations.</p> : null}
      {violations.length > 0 && (
        <ul className="issues">
          {violations.map((v, i) => (
            <li key={i} className={`issue small ${v.kind === 'short' ? 'error' : 'warning'}`}>
              <span className="badge">{v.kind === 'short' ? '●' : '▲'}</span>
              {v.message}
            </li>
          ))}
        </ul>
      )}
      <p className={`small ${unrouted ? 'warn' : 'muted'}`}>{unrouted ? `${unrouted} connection${unrouted === 1 ? '' : 's'} not routed yet.` : 'All connections routed.'}</p>
    </section>
  );
}

function LayersPanel({ visible, onChange }: { visible: LayerVisibility; onChange: (v: LayerVisibility) => void }) {
  const rows: [keyof LayerVisibility, string, string][] = [
    ['edge', 'Board outline (Edge.Cuts)', PCB_COLORS.edge],
    ['pads', 'Pads (through-hole)', PCB_COLORS.pad],
    ['silk', 'Silkscreen', PCB_COLORS.silk],
    ['courtyard', 'Courtyards', PCB_COLORS.courtyard],
    ['ratsnest', 'Ratsnest', PCB_COLORS.ratsnest],
    ['fCu', 'F.Cu (top copper)', PCB_COLORS.fCu],
    ['bCu', 'B.Cu (bottom copper)', PCB_COLORS.bCu],
  ];
  return (
    <section>
      <h3>Layers</h3>
      {rows.map(([key, label, color]) => (
        <label key={key} className="layer-row">
          <input type="checkbox" checked={visible[key]} onChange={(e) => onChange({ ...visible, [key]: e.target.checked })} />
          <span className="swatch" style={{ background: color }} />
          {label}
        </label>
      ))}
    </section>
  );
}

/** A number field that commits on Enter/blur; invalid input is shown and not applied. */
function NumberField({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]); // undo/redo or another edit changed it
  const commit = () => {
    const v = Number(text);
    if (text.trim() !== '' && Number.isFinite(v)) onCommit(v);
    else setText(String(value));
  };
  return (
    <label className="num-field">
      {label}
      <input value={text} inputMode="decimal" onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      <span className="unit">mm</span>
    </label>
  );
}

function BoardPanel({ board }: { board: Board }) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [board]); // undo/redo or a valid change elsewhere: the old error no longer applies
  const apply = (next: Board) => {
    const problem = checkBoardSize(next);
    setError(problem);
    if (!problem) editor.editDesign((d) => setBoard(d, next));
  };
  return (
    <section>
      <h3 className="spaced">Board</h3>
      <NumberField label="Width" value={board.width} onCommit={(width) => apply({ ...board, width })} />
      <NumberField label="Height" value={board.height} onCommit={(height) => apply({ ...board, height })} />
      {error && <p className="error small">{error}</p>}
    </section>
  );
}

function RulesPanel({ rules, kinds }: { rules: DesignRules; kinds: ComponentKind[] }) {
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => setErrors([]), [rules]);
  const apply = (next: DesignRules) => {
    const bad = checkRules(next).filter((i) => i.severity === 'error').map((i) => i.message);
    setErrors(bad);
    if (!bad.length) editor.editDesign((d: Design) => setRules(d, next));
  };
  // Saved rules can be invalid if an older version allowed them: show those errors too.
  const current = checkRules(rules, kinds);
  return (
    <section>
      <h3 className="spaced">Design rules</h3>
      <NumberField label="Trace width" value={rules.traceWidth} onCommit={(traceWidth) => apply({ ...rules, traceWidth })} />
      <NumberField label="Clearance" value={rules.clearance} onCommit={(clearance) => apply({ ...rules, clearance })} />
      <NumberField label="Via diameter" value={rules.viaDiameter} onCommit={(viaDiameter) => apply({ ...rules, viaDiameter })} />
      <NumberField label="Via drill" value={rules.viaDrill} onCommit={(viaDrill) => apply({ ...rules, viaDrill })} />
      <p className="small muted" title="Track centres sit on this grid; neighbouring tracks are then exactly the clearance apart.">
        Routing grid: {gridPitch(rules).toFixed(2)} mm (trace + clearance)
      </p>
      {[...new Set([...errors, ...current.filter((i) => i.severity === 'error').map((i) => i.message)])].map((e) => (
        <p key={e} className="error small">{e}</p>
      ))}
      {current
        .filter((i) => i.severity === 'warning')
        .map((w) => (
          <p key={w.message} className="warn small">{w.message}</p>
        ))}
    </section>
  );
}

function PartProperties({ design, selection }: { design: Design; selection: string[] }) {
  if (selection.length === 0) return <p className="muted">Click a part (Shift for several, or Shift+drag a box).</p>;
  if (selection.length > 1) {
    return (
      <div className="form">
        <p>{selection.length} parts selected.</p>
        <button onClick={() => editor.editDesign((d) => setFrozen(d, new Set(selection), true))}>Freeze all</button>
        <button onClick={() => editor.editDesign((d) => setFrozen(d, new Set(selection), false))}>Unfreeze all</button>
      </div>
    );
  }
  const id = selection[0]!;
  const p = design.pcb.placements.find((x) => x.compId === id);
  const c = design.schematic.components.find((x) => x.id === id);
  if (!p || !c) return null;
  return (
    <div className="form">
      <label>Reference<span>{c.ref}</span></label>
      <label>Value<span>{c.value}</span></label>
      <label>Footprint<span className="small">{FOOTPRINTS[c.kind]?.name}</span></label>
      <label>Position<span>{p.x.toFixed(2)}, {p.y.toFixed(2)} mm</span></label>
      <label>Rotation<span>{p.rot * 90}°</span></label>
      <label className="check">
        <input type="checkbox" checked={p.frozen} onChange={(e) => editor.editDesign((d) => setFrozen(d, new Set([id]), e.target.checked))} />
        Frozen (keeps its place during auto placement)
      </label>
    </div>
  );
}

/** KiCad-like PCB hotkeys. Ignored while typing or while a dialog is open. */
function usePcbHotkeys(fit: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (editor.get().busy) return; // no manual editing while the router runs
      const k = e.key.toLowerCase();
      const sel = editor.get().pcbSelection;
      if (e.ctrlKey || e.metaKey) {
        if (k === 'z' && !e.shiftKey) editor.undo();
        else if (k === 'y' || (k === 'z' && e.shiftKey)) editor.redo();
        else return;
        e.preventDefault();
        return;
      }
      switch (k) {
        case 'r': editor.editDesign((d) => rotatePlacements(d, new Set(sel))); break;
        case 'l': toggleFreeze(sel); break;
        case 'delete': case 'backspace': deleteParts(sel); break;
        case 'escape': editor.set({ pcbSelection: [] }); break;
        case 'f': case 'home': fit(); break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fit]);
}
