/**
 * The project file: what Export writes, Import reads, and autosave stores.
 *
 *   { format: "pcb-studio", schemaVersion, meta, schematic, pcb, settings }
 *
 * Every file carries a schema version. When a later milestone adds fields
 * (routing, algorithm settings, ...), it bumps SCHEMA_VERSION and adds one
 * migration step, so files saved by older versions still open.
 *
 * History: v1 (M3) schematic only; v2 (M4) adds `pcb` (board, rules, placements);
 * v3 (M5) adds pcb.traces, pcb.vias and pcb.router (router settings).
 */
import { SNAP_OPTIONS, type Schematic, type SnapUnits } from '../model/types';
import { DEFAULT_ROUTER, defaultPcb, type Pcb } from '../pcb/types';
import { parsePcb } from './parsePcb';
import { parseSchematic } from './parseSchematic';

/** The app was first called PCB Studio. This id is written into every saved and exported file, so it stays (renaming it would make old files unreadable). */
export const PROJECT_FORMAT = 'pcb-studio';
export const SCHEMA_VERSION = 3;

export interface ProjectMeta {
  id: string;
  name: string;
  created: string; // ISO 8601
  modified: string; // ISO 8601, bumped on every change
  /** `modified` at the last export, or null if never exported. */
  exportedAt: string | null;
}

export interface ProjectSettings {
  snap: SnapUnits;
}

export interface Project {
  format: typeof PROJECT_FORMAT;
  schemaVersion: typeof SCHEMA_VERSION;
  meta: ProjectMeta;
  schematic: Schematic;
  pcb: Pcb;
  settings: ProjectSettings;
}

export function newProject(
  id: string,
  name: string,
  now: string,
  schematic: Schematic = { components: [], wires: [] },
  pcb: Pcb = defaultPcb(),
): Project {
  return {
    format: PROJECT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    meta: { id, name, created: now, modified: now, exportedAt: null },
    schematic,
    pcb,
    settings: { snap: 1 },
  };
}

/** Pretty (indented) for exported files people may open; compact for browser storage (about half the size). */
export const serializeProject = (p: Project, pretty = true): string => (pretty ? JSON.stringify(p, null, 2) : JSON.stringify(p));

/** Thrown for files from a newer app version: not damaged, just not readable by this version. */
export class NewerVersionError extends Error {
  constructor(readonly version: number) {
    super(`This project was saved by a newer version of RouteViz (format ${version}; this app reads up to ${SCHEMA_VERSION}).`);
    this.name = 'NewerVersionError';
  }
}

/** Changes since the last export? (An empty, never-exported sheet doesn't count.) */
export function hasUnexportedChanges(p: Pick<Project, 'meta' | 'schematic'>): boolean {
  const empty = p.schematic.components.length === 0 && p.schematic.wires.length === 0;
  if (p.meta.exportedAt === null) return !empty;
  return p.meta.exportedAt < p.meta.modified; // ISO strings compare in time order
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Upgrade steps: MIGRATIONS[v] turns a version-v object into version v+1.
 *
 * Version 0 = files from before projects existed: a bare sample file
 * ({ name, description, schematic }) or a bare schematic ({ components, wires }).
 * Importing either gives a normal project.
 */
const MIGRATIONS: Record<number, (old: Obj) => Obj> = {
  0: (old) => {
    const schematic = 'schematic' in old ? old.schematic : old;
    const name = typeof old.name === 'string' && old.name ? old.name : 'Imported schematic';
    return {
      format: PROJECT_FORMAT,
      schemaVersion: 1,
      meta: { id: 'imported', name, created: '1970-01-01T00:00:00.000Z', modified: '1970-01-01T00:00:00.000Z', exportedAt: null },
      schematic,
      settings: { snap: 1 },
    };
  },
  // M4: projects gain a PCB. Parts get placed in the staging row when opened.
  1: (old) => ({ ...old, schemaVersion: 2, pcb: { board: defaultPcb().board, rules: defaultPcb().rules, placements: [] } }),
  // M5: routing results and router settings.
  2: (old) => ({ ...old, schemaVersion: 3, pcb: { ...(old.pcb as object), traces: [], vias: [], router: { ...DEFAULT_ROUTER } } }),
};

/** Parse a project from file text or an already-parsed object. Throws a readable Error on anything invalid. */
export function parseProject(input: string | unknown): Project {
  let data: unknown = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      throw new Error('The file is not valid JSON.');
    }
  }
  if (!isObj(data)) throw new Error('The file does not contain a project.');

  let version: number;
  if ('format' in data) {
    // Claims to be a project: it must be a well-formed one (no silent fallback that drops its metadata).
    if (data.format !== PROJECT_FORMAT) throw new Error('This is not a RouteViz project file.');
    if (typeof data.schemaVersion !== 'number' || !Number.isInteger(data.schemaVersion) || data.schemaVersion < 1) {
      throw new Error('The project file has an invalid "schemaVersion".');
    }
    version = data.schemaVersion;
  } else if ('schematic' in data || ('components' in data && 'wires' in data)) {
    version = 0; // legacy: a bare sample or schematic (no "format" field at all)
  } else {
    throw new Error('This is not a RouteViz project file.');
  }
  if (version > SCHEMA_VERSION) throw new NewerVersionError(version);
  for (let v = version; v < SCHEMA_VERSION; v++) data = MIGRATIONS[v]!(data as Obj);
  return checkCurrent(data as Obj);
}

/** Validate an object that claims to be a current-version project. */
function checkCurrent(o: Obj): Project {
  const meta = o.meta;
  if (!isObj(meta)) throw new Error('project: "meta" is missing.');
  const str = (k: string): string => {
    const v = meta[k];
    if (typeof v !== 'string' || v === '') throw new Error(`project meta: "${k}" must be a non-empty string.`);
    return v;
  };
  const exportedAt = meta.exportedAt;
  if (exportedAt !== null && typeof exportedAt !== 'string') throw new Error('project meta: "exportedAt" must be a string or null.');
  const settings = isObj(o.settings) ? o.settings : {};
  const snap = settings.snap ?? 1;
  if (!SNAP_OPTIONS.includes(snap as SnapUnits)) throw new Error(`project settings: grid snap ${String(snap)} is not one of ${SNAP_OPTIONS.join(', ')}.`);
  const schematic = parseSchematic(o.schematic, 'project schematic');
  return {
    format: PROJECT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    meta: { id: str('id'), name: str('name'), created: str('created'), modified: str('modified'), exportedAt },
    schematic,
    pcb: parsePcb(o.pcb, schematic),
    settings: { snap: snap as SnapUnits },
  };
}
