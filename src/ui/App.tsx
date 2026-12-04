import { editor, useEditor, type View } from '../state/editor';
import { PcbEditor } from './pcb/PcbEditor';
import { NoticeBanner, ProjectBar } from './ProjectBar';
import { SchematicEditor } from './schematic/SchematicEditor';
import './theme.css';

const TABS: [View, string][] = [
  ['schematic', 'Schematic Editor'],
  ['pcb', 'PCB Editor'],
];

export function App() {
  const view = useEditor((s) => s.view);
  const busy = useEditor((s) => s.busy); // routing run in progress: stay on the PCB tab
  return (
    <div className="app">
      <header className="appbar">
        <strong>RouteViz</strong>
        <ProjectBar />
        <nav role="tablist">
          {TABS.map(([v, label]) => (
            <button key={v} role="tab" aria-selected={view === v} className={`tab ${view === v ? 'active' : ''}`} disabled={busy && view !== v} title={busy && view !== v ? 'Routing in progress' : undefined} onClick={() => editor.set({ view: v })}>
              {label}
            </button>
          ))}
        </nav>
      </header>
      <NoticeBanner />
      {/* Only the visible editor is mounted, so only its hotkeys are active. Both read the same design. */}
      {view === 'schematic' ? <SchematicEditor /> : <PcbEditor />}
    </div>
  );
}
