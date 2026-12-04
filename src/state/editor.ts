/**
 * Editor state: the design history (schematic + PCB) plus UI state (tool,
 * selections, snap, which editor is showing). A tiny observable store; React
 * reads it via useSyncExternalStore and the canvases subscribe directly, so
 * canvas updates never go through React.
 */
import { useSyncExternalStore } from 'react';
import type { ComponentKind, Rotation, Schematic, SnapUnits } from '../core/model/types';
import { emptySchematic } from '../core/model/types';
import { newProject, type ProjectMeta } from '../core/io/project';
import { pruneRouting, syncPlacements } from '../core/pcb/sync';
import { DEFAULT_ROUTER, defaultPcb, type Design, type RouterSettings } from '../core/pcb/types';
import { commit, initHistory, redo, undo, type History } from './history';

export type Selection = { type: 'component' | 'wire'; id: string } | null;
export type Tool = { name: 'select' } | { name: 'wire' } | { name: 'place'; kind: ComponentKind; rot: Rotation };
export type View = 'schematic' | 'pcb';
export type { SnapUnits } from '../core/model/types';
/** 1 grid unit in schematic pixels. */
export const UNIT_PX = 10;

export interface EditorState {
  /** Schematic and PCB in one document: one undo history covers both editors. */
  doc: History<Design>;
  view: View;
  /** Schematic selection (one item). */
  selection: Selection;
  /** PCB selection: component ids (several, for freezing/rotating together). */
  pcbSelection: string[];
  tool: Tool;
  snap: SnapUnits;
  /** One-line hint for the status bar. */
  status: string;
  /** Items highlighted from the ERC or Nets panel (cleared by the next edit). */
  marked: string[];
  /** Name, id and dates of the open project (see state/session.ts). */
  project: ProjectMeta;
  /** A message for the user (save/load problems), shown as a dismissible banner. */
  notice: string | null;
  /** An animated routing run is in progress: manual editing is disabled until it ends. */
  busy: boolean;
  /**
   * Router choices. Saved with the project (pcb.router) but, like the grid
   * setting, NOT part of the undo history: trying penalty values shouldn't
   * fill Ctrl+Z with settings changes.
   */
  router: RouterSettings;
}

let state: EditorState = {
  doc: initHistory({ schematic: emptySchematic(), pcb: defaultPcb() }),
  view: 'schematic',
  selection: null,
  pcbSelection: [],
  tool: { name: 'select' },
  snap: 1,
  status: '',
  marked: [],
  project: newProject('', 'Untitled', new Date(0).toISOString()).meta, // replaced by session.init()
  notice: null,
  busy: false,
  router: { ...DEFAULT_ROUTER },
};
const listeners = new Set<() => void>();

/** Drop PCB-selected ids whose part no longer exists (after undo, delete, sample load). */
const liveSelection = (ids: string[], d: Design) => {
  const placed = new Set(d.pcb.placements.map((p) => p.compId));
  return ids.every((id) => placed.has(id)) ? ids : ids.filter((id) => placed.has(id));
};

export const editor = {
  get: (): EditorState => state,
  set(patch: Partial<EditorState>): void {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Apply an edit to the whole design as one undo step. */
  editDesign(fn: (d: Design) => Design): void {
    const doc = commit(state.doc, fn(state.doc.present));
    if (doc !== state.doc) editor.set({ doc, marked: [], pcbSelection: liveSelection(state.pcbSelection, doc.present) });
  },
  /**
   * Apply an edit to the schematic as one undo step. The board follows in the
   * same step: new parts get a placement, deleted parts lose theirs.
   */
  edit(fn: (s: Schematic) => Schematic): void {
    editor.editDesign((d) => {
      const schematic = fn(d.schematic);
      return schematic === d.schematic ? d : pruneRouting(syncPlacements({ ...d, schematic }));
    });
  },
  undo: () => {
    const doc = undo(state.doc);
    editor.set({ doc, selection: null, marked: [], pcbSelection: liveSelection(state.pcbSelection, doc.present) });
  },
  redo: () => {
    const doc = redo(state.doc);
    editor.set({ doc, selection: null, marked: [], pcbSelection: liveSelection(state.pcbSelection, doc.present) });
  },
};

export const snapPx = (snap: SnapUnits): number => (snap === 0 ? 1 : snap * UNIT_PX);

export function useEditor<T>(select: (s: EditorState) => T): T {
  return useSyncExternalStore(editor.subscribe, () => select(state));
}
