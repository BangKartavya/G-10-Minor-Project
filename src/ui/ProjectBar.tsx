import { useRef, useState } from 'react';
import { hasUnexportedChanges } from '../core/io/project';
import { editor, useEditor } from '../state/editor';
import { MAX_IMPORT_BYTES, session } from '../state/session';
import { ProjectsDialog } from './ProjectsDialog';

/** Top-bar project controls: name (click to rename), Projects list, Export, Import. */
export function ProjectBar() {
  const project = useEditor((s) => s.project);
  const busy = useEditor((s) => s.busy); // a routing run must finish in the project it started in
  const schematic = useEditor((s) => s.doc.present.schematic);
  const [editing, setEditing] = useState(false);
  const [showList, setShowList] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const unexported = hasUnexportedChanges({ meta: project, schematic });

  const onFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (fileInput.current) fileInput.current.value = ''; // allow importing the same file again
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      editor.set({ notice: `Import failed: "${file.name}" is ${(file.size / 1e6).toFixed(1)} MB, far larger than any project. Wrong file?` });
      return;
    }
    try {
      session.importText(await file.text());
    } catch (e) {
      editor.set({ notice: `Import failed: could not read "${file.name}" (${e instanceof Error ? e.message : String(e)}).` });
    }
  };

  return (
    <div className="projectbar">
      {editing ? (
        <input
          className="project-name"
          autoFocus
          defaultValue={project.name}
          aria-label="Project name"
          onBlur={(e) => {
            session.rename(project.id, e.target.value);
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <button className="project-name" title="Rename project" onClick={() => setEditing(true)}>
          {project.name}
        </button>
      )}
      <button onClick={() => setShowList(true)} disabled={busy} title={busy ? "Routing in progress" : undefined}>Projects</button>
      <button onClick={() => void session.exportCurrent()} title={unexported ? 'Changes since the last export' : 'Exported'}>
        Export{unexported && <span className="unsaved-dot" aria-label="not exported" />}
      </button>
      <button onClick={() => fileInput.current?.click()} disabled={busy}>Import</button>
      <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={(e) => void onFile(e.target.files)} />
      {unexported && <span className="unsaved-note">Not exported since last change</span>}
      {showList && <ProjectsDialog onClose={() => setShowList(false)} />}
    </div>
  );
}

/** Save/load problems, shown until dismissed. */
export function NoticeBanner() {
  const notice = useEditor((s) => s.notice);
  if (!notice) return null;
  return (
    <div className="notice" role="alert">
      <span>{notice}</span>
      <button onClick={() => editor.set({ notice: null })} aria-label="Dismiss">✕</button>
    </div>
  );
}
