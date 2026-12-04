import { useEffect, useMemo, useRef, useState } from 'react';
import { SYMBOL_LIST } from '../../core/model/symbols';
import { SNAP_OPTIONS } from '../../core/model/types';
import { analyse } from '../../core/schematic/erc';
import { syncPlacements } from '../../core/pcb/sync';
import { editor, useEditor, UNIT_PX, type SnapUnits } from '../../state/editor';
import { ErcPanel } from './ErcPanel';
import { Inspector } from './Inspector';
import { NetsPanel } from './NetsPanel';
import { Palette } from './Palette';
import { SamplesPanel } from './SamplesPanel';
import { SchematicView } from './SchematicView';


export function SchematicEditor() {
  const hostRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLSpanElement>(null);
  const [view, setView] = useState<SchematicView | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // Cursor readout is written straight to the DOM: no React render per mouse move.
    const v = new SchematicView(host, (p) => {
      if (cursorRef.current) cursorRef.current.textContent = `X ${(p.x / UNIT_PX).toFixed(1)}  Y ${(p.y / UNIT_PX).toFixed(1)}`;
    });
    setView(v);
    return () => v.destroy();
  }, []);

  useHotkeys(view);

  const tool = useEditor((s) => s.tool);
  const snap = useEditor((s) => s.snap);
  const status = useEditor((s) => s.status);
  const canUndo = useEditor((s) => s.doc.past.length > 0);
  const canRedo = useEditor((s) => s.doc.future.length > 0);
  const hasSelection = useEditor((s) => s.selection !== null);
  const schematic = useEditor((s) => s.doc.present.schematic);
  const [leftTab, setLeftTab] = useState('Components');
  const [rightTab, setRightTab] = useState('Properties');

  // Netlist + ERC are recomputed live, only when the schematic object changes (never throws).
  const { netlist, issues } = useMemo(() => analyse(schematic), [schematic]);
  const errorCount = issues.filter((i) => i.severity === 'error').length;

  const mark = (ids: string[]) => {
    editor.set({ marked: ids, selection: null });
    view?.reveal(ids);
  };

  return (
    <div className="editor">
      <div className="toolbar">
        <button onClick={editor.undo} disabled={!canUndo} title="Undo (Ctrl+Z)">↶ Undo</button>
        <button onClick={editor.redo} disabled={!canRedo} title="Redo (Ctrl+Y)">↷ Redo</button>
        <span className="sep" />
        <button className={tool.name === 'select' ? 'active' : ''} onClick={() => view?.escape()} title="Select (Esc)">⬚ Select</button>
        <button className={tool.name === 'wire' ? 'active' : ''} onClick={() => editor.set({ tool: { name: 'wire' }, selection: null })} title="Wire (W)">
          ⌐ Wire
        </button>
        <span className="sep" />
        <button onClick={() => view?.rotate()} disabled={!hasSelection && tool.name !== 'place'} title="Rotate (R)">⟳ Rotate</button>
        <button onClick={() => view?.deleteSelection()} disabled={!hasSelection} title="Delete (Del)">✕ Delete</button>
        <span className="sep" />
        <button onClick={() => view?.fit()} title="Zoom to fit (F)">⤢ Fit</button>
        <label className="snap">
          Grid
          <select value={snap} onChange={(e) => editor.set({ snap: Number(e.target.value) as SnapUnits })}>
            {SNAP_OPTIONS.map((g) => (
              <option key={g} value={g}>{g === 0 ? 'off' : `${g} unit${g > 1 ? 's' : ''}`}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="workspace">
        <aside className="panel">
          <Tabs tabs={['Components', 'Samples']} active={leftTab} onChange={setLeftTab} />
          {leftTab === 'Components' ? (
            <Palette onPick={(kind) => view?.startPlacing(kind)} />
          ) : (
            <SamplesPanel
              onLoad={(s) => {
                // A new circuit: start its board fresh (same board size and rules), parts in the staging row.
                editor.editDesign((d) => syncPlacements({ schematic: s, pcb: { ...d.pcb, placements: [] } }));
                editor.set({ selection: null, tool: { name: 'select' } });
                view?.fit();
              }}
            />
          )}
        </aside>
        <div className="canvas" ref={hostRef} />
        <aside className="panel right">
          <Tabs
            tabs={['Properties', 'ERC', 'Nets']}
            labels={{ ERC: `ERC${errorCount ? ` (${errorCount})` : ''}`, Nets: `Nets (${netlist.nets.length})` }}
            active={rightTab}
            onChange={setRightTab}
          />
          {rightTab === 'Properties' && <Inspector onDelete={() => view?.deleteSelection()} />}
          {rightTab === 'ERC' && <ErcPanel issues={issues} onPick={(i) => mark(i.targets.map((t) => t.id))} />}
          {rightTab === 'Nets' && <NetsPanel schematic={schematic} netlist={netlist} onPick={(n) => mark([...new Set([...n.pins.map((p) => p.compId), ...n.wireIds])])} />}
        </aside>
      </div>
      <div className="statusbar">
        <span ref={cursorRef} className="coords">X 0.0  Y 0.0</span>
        <span>Grid: {snap === 0 ? 'off' : `${snap} u`}</span>
        <span>Tool: {tool.name}</span>
        <span className="hint">{status}</span>
      </div>
    </div>
  );
}

function Tabs({ tabs, labels = {}, active, onChange }: { tabs: string[]; labels?: Record<string, string>; active: string; onChange: (t: string) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t} role="tab" aria-selected={t === active} className={t === active ? 'active' : ''} onClick={() => onChange(t)}>
          {labels[t] ?? t}
        </button>
      ))}
    </div>
  );
}

/** KiCad-like hotkeys. Ignored while typing in a text field. */
function useHotkeys(view: SchematicView | null) {
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      if (document.querySelector('[aria-modal="true"]')) return; // a dialog is open: keys belong to it, not the sheet behind
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (k === 'z' && !e.shiftKey) editor.undo();
        else if (k === 'y' || (k === 'z' && e.shiftKey)) editor.redo();
        else return;
        e.preventDefault();
        return;
      }
      if (e.shiftKey && !e.altKey) {
        const sym = SYMBOL_LIST.find((s) => s.hotkey.toLowerCase() === k);
        if (sym) view.startPlacing(sym.kind);
        return;
      }
      switch (k) {
        case 'escape': view.escape(); break;
        case 'delete': case 'backspace': view.deleteSelection(); break;
        case 'r': view.rotate(); break;
        case 'w': editor.set({ tool: { name: 'wire' }, selection: null }); break;
        case 'f': case 'home': view.fit(); break;
        case 'e': document.getElementById('inspector-value')?.focus(); break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);
}
