/**
 * Projects in browser storage (localStorage).
 *
 * Layout: one key per project, plus the id of the last opened one.
 *   pcbstudio:project:<id>   -> project file text (same format as Export)
 *   pcbstudio:last           -> id
 *   pcbstudio:corrupt:<id>:<time> -> raw text of an entry that failed to load
 *
 * The list is found by scanning keys, so there is no separate index that
 * could disagree with the data. Every function takes the storage as a
 * parameter, so tests use an in-memory fake instead of the real browser.
 */
import { NewerVersionError, parseProject, serializeProject, type Project, type ProjectMeta } from '../core/io/project';

export type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

// Keys keep the app's original name (PCB Studio): renaming them would hide every saved project.
const PREFIX = 'pcbstudio:project:';
const LAST = 'pcbstudio:last';
const CORRUPT = 'pcbstudio:corrupt:';

export const projectKey = (id: string): string => PREFIX + id;

export class StorageFullError extends Error {
  constructor() {
    super('Browser storage is full, so the project could not be saved. Export it to a file, then delete old projects.');
  }
}

export interface ProjectEntry {
  meta: ProjectMeta;
  project: Project;
}

export function saveProject(kv: KV, p: Project): void {
  try {
    kv.setItem(PREFIX + p.meta.id, serializeProject(p, false));
  } catch (e) {
    // Browsers throw a DOMException named QuotaExceededError (older Firefox: NS_ERROR_DOM_QUOTA_REACHED).
    if (e instanceof Error && /quota/i.test(e.name + e.message)) throw new StorageFullError();
    throw e;
  }
}

/**
 * Load one project. A damaged entry is moved aside (kept under a "corrupt"
 * key, never silently lost) and reported as an error instead of crashing.
 * A project saved by a NEWER app version is not damaged: it is left exactly
 * where it is (so that version still finds it) and only reported.
 */
export function loadProject(kv: KV, id: string, now: string): { project: Project } | { error: string } {
  const raw = kv.getItem(PREFIX + id);
  if (raw === null) return { error: 'That project no longer exists.' };
  try {
    const project = parseProject(raw);
    // The key is the authority on identity (guards against hand-edited files).
    return { project: { ...project, meta: { ...project.meta, id } } };
  } catch (e) {
    if (e instanceof NewerVersionError) {
      return { error: `"${nameIn(raw) ?? id}" was saved by a newer version of RouteViz (format ${e.version}); open it with that version. It has not been changed.` };
    }
    quarantine(kv, id, raw, now);
    return { error: `A saved project could not be opened and was set aside (${e instanceof Error ? e.message : String(e)}).` };
  }
}

/** Best-effort project name from raw text, without validating the rest. */
function nameIn(raw: string): string | null {
  try {
    const name: unknown = JSON.parse(raw)?.meta?.name;
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

/**
 * Names of all stored projects, without validating them: cheap, for picking
 * unused names. Includes projects this version can't open, so a new name
 * never collides with one of those either.
 */
export function listNames(kv: KV): string[] {
  const names: string[] = [];
  for (let i = 0; i < kv.length; i++) {
    const k = kv.key(i);
    if (!k?.startsWith(PREFIX)) continue;
    const name = nameIn(kv.getItem(k) ?? '');
    if (name) names.push(name);
  }
  return names;
}

/** All loadable projects, most recently edited first, plus messages for any damaged ones. */
export function listProjects(kv: KV, now: string): { entries: ProjectEntry[]; errors: string[] } {
  const ids: string[] = [];
  for (let i = 0; i < kv.length; i++) {
    const k = kv.key(i);
    if (k?.startsWith(PREFIX)) ids.push(k.slice(PREFIX.length));
  }
  const entries: ProjectEntry[] = [];
  const errors: string[] = [];
  for (const id of ids) {
    const r = loadProject(kv, id, now);
    if ('project' in r) entries.push({ meta: r.project.meta, project: r.project });
    else errors.push(r.error);
  }
  entries.sort((a, b) => b.meta.modified.localeCompare(a.meta.modified));
  return { entries, errors };
}

export const deleteProject = (kv: KV, id: string): void => kv.removeItem(PREFIX + id);

export const getLastOpened = (kv: KV): string | null => kv.getItem(LAST);
export const setLastOpened = (kv: KV, id: string): void => kv.setItem(LAST, id);

function quarantine(kv: KV, id: string, raw: string, now: string): void {
  try {
    kv.setItem(`${CORRUPT}${id}:${now}`, raw);
  } catch {
    // Storage full: keep the original where it is rather than lose it.
    return;
  }
  kv.removeItem(PREFIX + id);
}

/** "Untitled", "Untitled 2", ... : first name not already used. */
export function uniqueName(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
}
