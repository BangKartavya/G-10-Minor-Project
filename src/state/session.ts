/**
 * The open project's life cycle: which project is open, autosave, import,
 * export, the project list, and changes made by another browser tab.
 * Connects the editor store to browser storage.
 */
import { hasUnexportedChanges, newProject, parseProject, serializeProject, type Project } from '../core/io/project';
import { pruneRouting, syncPlacements } from '../core/pcb/sync';
import { downloadBlob, safeFileName } from './download';
import { editor } from './editor';
import { initHistory } from './history';
import {
  deleteProject,
  getLastOpened,
  listNames,
  listProjects,
  loadProject,
  projectKey,
  saveProject,
  setLastOpened,
  StorageFullError,
  uniqueName,
  type KV,
  type ProjectEntry,
} from './persistence';

export const AUTOSAVE_DELAY_MS = 800;
export const MAX_IMPORT_BYTES = 5_000_000; // more than any real project; protects against picking the wrong file
const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();

/** localStorage, or an in-memory stand-in if the browser blocks it (some private modes). */
function openStorage(): { kv: KV; persistent: boolean } {
  try {
    const ls = window.localStorage;
    ls.setItem('pcbstudio:probe', '1');
    ls.removeItem('pcbstudio:probe');
    return { kv: ls, persistent: true };
  } catch {
    return { kv: memoryStorage(), persistent: false };
  }
}

export function memoryStorage(): KV {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

let kv: KV = memoryStorage();
let timer: ReturnType<typeof setTimeout> | null = null;
let loading = false; // true while a project is being opened: that is not an edit
let cleanups: (() => void)[] = [];

/** The open project as a file object, built from the editor state. */
function current(): Project {
  const s = editor.get();
  const { schematic, pcb } = s.doc.present;
  // Router settings live outside the undo history (editor.router) but are saved in the file as pcb.router.
  return { ...newProject(s.project.id, s.project.name, s.project.created, schematic, { ...pcb, router: s.router }), meta: s.project, settings: { snap: s.snap } };
}

function saveNow(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  try {
    saveProject(kv, current());
  } catch (e) {
    editor.set({ notice: e instanceof StorageFullError ? e.message : `Saving failed: ${e instanceof Error ? e.message : String(e)}` });
  }
}

function scheduleSave(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(saveNow, AUTOSAVE_DELAY_MS);
}

/** Show a project in the editor. Undo history starts fresh (it is not saved). */
function show(p: Project): void {
  if (timer) saveNow(); // finish saving the project we are leaving
  loading = true;
  editor.set({
    project: p.meta,
    // syncPlacements: parts without a placement yet (e.g. a project from before M4) go to the staging row.
    // pruneRouting: drop loaded tracks of nets that no longer exist (hand-edited or older files).
    doc: initHistory(pruneRouting(syncPlacements({ schematic: p.schematic, pcb: p.pcb }))),
    router: p.pcb.router,
    snap: p.settings.snap,
    selection: null,
    pcbSelection: [],
    marked: [],
    tool: { name: 'select' },
  });
  loading = false;
  setLastOpened(kv, p.meta.id);
}

function createAndShow(name: string, schematic?: Project['schematic']): void {
  const p = newProject(newId(), uniqueName(name, listNames(kv)), now(), schematic);
  saveProject(kv, p);
  show(p);
}

function listen<K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void): void {
  if (typeof window === 'undefined') return; // tests run without a browser window
  window.addEventListener(type, fn);
  cleanups.push(() => window.removeEventListener(type, fn));
}

export const session = {
  /** Call once before the first render. `storage` is for tests; the app uses localStorage. */
  init(storage?: KV): void {
    session.dispose();
    const opened = storage ? { kv: storage, persistent: true } : openStorage();
    kv = opened.kv;
    const notices: string[] = opened.persistent ? [] : ['This browser is blocking storage: autosave is off. Use Export to keep your work.'];

    const lastId = getLastOpened(kv);
    const last = lastId ? loadProject(kv, lastId, now()) : null;
    if (last && 'error' in last) notices.push(last.error);
    const { entries, errors } = listProjects(kv, now());
    notices.push(...errors.filter((e) => !notices.includes(e)));
    if (last && 'project' in last) show(last.project);
    else if (entries[0]) show(entries[0].project);
    else createAndShow('Untitled');
    editor.set({ notice: notices.length ? notices.join(' ') : null });

    // Autosave. A change to the circuit bumps "modified" (it is then "not
    // exported"); a rename or grid-snap change is saved without counting as
    // a design change.
    let prev = editor.get();
    cleanups.push(
      editor.subscribe(() => {
        const s = editor.get();
        const designChanged = s.doc.present !== prev.doc.present;
        const otherChanged = s.snap !== prev.snap || s.router !== prev.router || s.project !== prev.project;
        prev = s;
        if (loading || (!designChanged && !otherChanged)) return;
        if (designChanged) editor.set({ project: { ...s.project, modified: now() } }); // re-enters as a project change: saves
        else scheduleSave();
      }),
    );

    // Leaving the page: save immediately, and warn if the work was never exported.
    listen('pagehide', () => timer && saveNow());
    listen('beforeunload', (e) => {
      if (timer) saveNow();
      if (hasUnexportedChanges(current())) {
        e.preventDefault();
        e.returnValue = ''; // browsers show their own generic "Leave site?" text
      }
    });
    // Another tab of this app wrote to storage (storage events never fire in the tab that wrote).
    listen('storage', (e) => session.onExternalChange(e.key, e.newValue));
  },

  /** Stop autosave and listeners (tests; also makes init() safe to call twice). */
  dispose(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    cleanups.forEach((f) => f());
    cleanups = [];
  },

  /**
   * Another tab saved or deleted the project open here. Their version wins
   * on screen; if this tab had unsaved edits, those are kept as a separate
   * "(conflict copy)" project, so neither tab's work is lost.
   */
  onExternalChange(key: string | null, newValue: string | null): void {
    const me = editor.get().project;
    if (key !== projectKey(me.id)) return;
    if (newValue === null) {
      editor.set({ notice: `"${me.name}" was deleted in another tab. It will be saved again here if you keep editing.` });
      return;
    }
    let theirs: Project;
    try {
      const parsed = parseProject(newValue);
      theirs = { ...parsed, meta: { ...parsed.meta, id: me.id } };
    } catch {
      return; // unreadable (e.g. newer version): leave this tab as it is
    }
    let note = `"${me.name}" was changed in another tab; showing that version.`;
    if (timer) {
      clearTimeout(timer);
      timer = null;
      const t = now();
      const copy = { ...current(), meta: { id: newId(), name: uniqueName(`${me.name} (conflict copy)`, listNames(kv)), created: t, modified: t, exportedAt: null } };
      saveProject(kv, copy);
      note += ` Your unsaved changes from this tab are in "${copy.meta.name}".`;
    }
    show(theirs);
    editor.set({ notice: note });
  },

  /** Pure read: the caller decides how to show `errors` (never sets state during a render). */
  list(): { entries: ProjectEntry[]; errors: string[] } {
    return listProjects(kv, now());
  },

  open(id: string): void {
    if (id === editor.get().project.id) return;
    if (timer) saveNow();
    const r = loadProject(kv, id, now());
    if ('project' in r) show(r.project);
    else editor.set({ notice: r.error });
  },

  create(): void {
    if (timer) saveNow();
    createAndShow('Untitled');
  },

  rename(id: string, name: string): void {
    const clean = name.trim();
    if (!clean) return;
    if (id === editor.get().project.id) {
      editor.set({ project: { ...editor.get().project, name: clean } }); // autosave picks it up
      return;
    }
    const r = loadProject(kv, id, now());
    if ('project' in r) saveProject(kv, { ...r.project, meta: { ...r.project.meta, name: clean } });
    else editor.set({ notice: r.error });
  },

  duplicate(id: string): void {
    if (timer) saveNow();
    const r = loadProject(kv, id, now());
    if (!('project' in r)) return editor.set({ notice: r.error });
    const t = now();
    const name = uniqueName(`${r.project.meta.name} (copy)`, listNames(kv));
    saveProject(kv, { ...r.project, meta: { id: newId(), name, created: t, modified: t, exportedAt: null } });
  },

  /** Permanently delete (the UI confirms first). Deleting the open project opens another. */
  remove(id: string): void {
    const wasOpen = id === editor.get().project.id;
    if (wasOpen && timer) {
      clearTimeout(timer); // don't re-save what we are deleting
      timer = null;
    }
    deleteProject(kv, id);
    if (!wasOpen) return;
    const next = listProjects(kv, now()).entries[0];
    if (next) show(next.project);
    else createAndShow('Untitled');
  },

  /**
   * Save the open project to a .json file, and only then mark it exported.
   * Where the browser has a real save dialog (Chrome/Edge: showSaveFilePicker)
   * we know whether the file was written; cancelling leaves the
   * "not exported" warning on. Other browsers just download, and we can't
   * tell if the user cancelled.
   */
  async exportCurrent(): Promise<void> {
    const s = editor.get();
    const exported = { ...current(), meta: { ...s.project, exportedAt: s.project.modified } };
    const text = serializeProject(exported);
    const fileName = `${safeFileName(s.project.name)}.routeviz.json`;
    const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
    try {
      if (picker) {
        const handle = await picker({ suggestedName: fileName, types: [{ description: 'RouteViz project', accept: { 'application/json': ['.json'] } }] });
        const out = await handle.createWritable();
        await out.write(text);
        await out.close();
      } else {
        downloadBlob(new Blob([text], { type: 'application/json' }), fileName);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return; // user cancelled: still not exported
      editor.set({ notice: `Export failed: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    // Only now: the exported state matches what was written (if edits happened meanwhile, "modified" moved on).
    const p = editor.get().project;
    if (p.id === s.project.id) editor.set({ project: { ...p, exportedAt: s.project.modified } });
  },

  /** Open a project file as a NEW project (never overwrites the open one). */
  importText(text: string): void {
    let p: Project;
    try {
      p = parseProject(text);
    } catch (e) {
      editor.set({ notice: `Import failed: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    if (timer) saveNow();
    const t = now();
    const imported: Project = {
      ...p,
      // It matches the file it came from, so it counts as exported.
      meta: { id: newId(), name: uniqueName(p.meta.name, listNames(kv)), created: t, modified: t, exportedAt: t },
    };
    saveProject(kv, imported);
    show(imported);
  },
};

/** Minimal typing for the File System Access API's save dialog (not in every TS DOM lib). */
type SaveFilePicker = (opts: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }> }>;
