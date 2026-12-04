import { useEffect, useState } from 'react';
import { editor, useEditor } from '../state/editor';
import { session } from '../state/session';
import type { ProjectEntry } from '../state/persistence';
import { Thumbnail } from './schematic/Thumbnail';

/** Saved projects: open, rename, duplicate, delete, or start a new one. */
export function ProjectsDialog({ onClose }: { onClose: () => void }) {
  const currentId = useEditor((s) => s.project.id);
  const [{ entries, errors }, setList] = useState<{ entries: ProjectEntry[]; errors: string[] }>(() => session.list());
  const [renaming, setRenaming] = useState<string | null>(null);
  const refresh = () => setList(session.list());

  // Report unreadable projects AFTER rendering (setting store state during a render is not allowed).
  useEffect(() => {
    if (errors.length) editor.set({ notice: errors.join(' ') });
  }, [errors]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Projects" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>Projects</h2>
          <button
            onClick={() => {
              session.create();
              onClose();
            }}
          >
            + New project
          </button>
          <button onClick={onClose} aria-label="Close">✕</button>
        </header>
        <p className="muted small">Saved in this browser only. Use Export to keep a copy or move a project to another computer.</p>
        <ul className="project-list">
          {entries.map(({ meta, project }) => (
            <li key={meta.id} className={meta.id === currentId ? 'current' : ''}>
              <Thumbnail schematic={project.schematic} width={120} height={72} />
              <div className="info">
                {renaming === meta.id ? (
                  <input
                    autoFocus
                    defaultValue={meta.name}
                    aria-label="New name"
                    onBlur={(e) => {
                      session.rename(meta.id, e.target.value);
                      setRenaming(null);
                      refresh();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                ) : (
                  <strong>{meta.name}</strong>
                )}
                <span className="muted small">
                  {meta.id === currentId ? 'Open now · ' : ''}edited {new Date(meta.modified).toLocaleString()}
                </span>
              </div>
              <div className="actions">
                <button
                  onClick={() => {
                    session.open(meta.id);
                    onClose();
                  }}
                  disabled={meta.id === currentId}
                >
                  Open
                </button>
                <button onClick={() => setRenaming(meta.id)}>Rename</button>
                <button
                  onClick={() => {
                    session.duplicate(meta.id);
                    refresh();
                  }}
                >
                  Duplicate
                </button>
                <button
                  className="danger"
                  onClick={() => {
                    if (!window.confirm(`Delete "${meta.name}" permanently? This cannot be undone.`)) return;
                    session.remove(meta.id);
                    refresh();
                  }}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
