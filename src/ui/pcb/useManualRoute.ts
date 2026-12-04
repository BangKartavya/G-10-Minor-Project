/**
 * The PCB editor's copper tools: the Route tool (draw tracks by hand with
 * live DRC) and selecting/deleting single tracks and vias in Select mode.
 * The geometry lives in core/pcb/manualRoute.ts; this hook only holds the
 * draft and the cursor and turns clicks and keys into those calls.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Point } from '../../core/model/types';
import { checkDrc, type DrcReport } from '../../core/pcb/drc';
import { addCorner, commitDraft, copperAt, deleteCopper, draftCopper, snapRoute, startDraft, switchLayer, type Draft } from '../../core/pcb/manualRoute';
import type { Design, Layer } from '../../core/pcb/types';
import type { Netlist } from '../../core/schematic/netlist';
import { editor } from '../../state/editor';
import type { Overlay } from './PcbCanvas';

export type PcbTool = 'select' | 'route';
type CopperSel = { kind: 'trace' | 'via'; index: number } | null;

export function useManualRoute(design: Design, netlist: Netlist, busy: boolean) {
  const [tool, setTool] = useState<PcbTool>('select');
  const [layer, setLayer] = useState<Layer>('top');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [copperSel, setCopperSel] = useState<CopperSel>(null);
  const [hint, setHint] = useState<string | null>(null);

  // Any change to the design (commit, undo, another tab) ends the draft and the copper selection:
  // their indices and nets belong to the old design.
  useEffect(() => {
    setDraft(null);
    setCopperSel(null);
  }, [design]);
  useEffect(() => {
    if (busy) setTool('select');
  }, [busy]);
  useEffect(() => {
    setDraft(null); // switching tools drops an unfinished track
    setHint(null);
  }, [tool]);

  /** Where a click/hover connects: same-net copper under the mouse, else the snapped grid point. */
  const target = useCallback(
    (p: Point, dr: Draft | null): { at: Point; joinsNet: boolean } => {
      const hit = copperAt(design, netlist, p, dr ? dr.layer : null);
      if (dr && hit && hit.net === dr.net) return { at: hit.at, joinsNet: true };
      return { at: snapRoute(p), joinsNet: false };
    },
    [design, netlist],
  );

  const commit = useCallback(
    (dr: Draft) => {
      setDraft(null);
      editor.editDesign((d) => commitDraft(d, dr)); // one undo step per drawn track
    },
    [],
  );

  const onBoardClick = useCallback(
    (p: Point, e: MouseEvent) => {
      if (tool === 'select') {
        const hit = copperAt(design, netlist, p, null);
        setCopperSel(hit && hit.kind !== 'pad' ? { kind: hit.kind, index: hit.index } : null);
        if (!e.shiftKey) editor.set({ pcbSelection: [] });
        return;
      }
      if (!draft) {
        const hit = copperAt(design, netlist, p, layer);
        if (!hit) return setHint('Start on a pad, a via or a track.');
        setHint(null);
        setDraft(startDraft(hit, layer));
        return;
      }
      const t = target(p, draft);
      const next = addCorner(draft, t.at);
      const start = draft.points[0]!;
      const backAtStart = draft.traces.length === 0 && t.at.x === start.x && t.at.y === start.y;
      if (t.joinsNet && !backAtStart) commit(next); // reached copper of the same net: done
      else setDraft(next);
    },
    [tool, draft, design, netlist, layer, target, commit],
  );

  /**
   * Select mode, click on a part: a track or via under the mouse wins over the part (tracks
   * run into courtyards to reach their pads). Returns true if copper was picked.
   */
  const pickCopper = useCallback(
    (p: Point): boolean => {
      const hit = copperAt(design, netlist, p, null);
      if (!hit || hit.kind === 'pad') {
        setCopperSel(null);
        return false;
      }
      setCopperSel({ kind: hit.kind, index: hit.index });
      editor.set({ pcbSelection: [] });
      return true;
    },
    [design, netlist],
  );

  const onBoardDblClick = useCallback(() => {
    if (draft) commit(draft);
  }, [draft, commit]);

  const onCursor = useCallback((p: Point) => setCursor(p), []);

  // Keys. A ref keeps one listener with the latest state.
  const keys = useRef({ tool, draft, cursor, copperSel, target, commit });
  keys.current = { tool, draft, cursor, copperSel, target, commit };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      if (document.querySelector('[aria-modal="true"]') || editor.get().busy) return;
      const s = keys.current;
      const k = e.key.toLowerCase();
      if (k === 'x') {
        setTool('route');
        setCopperSel(null);
      } else if (k === 'v') {
        if (s.draft && s.cursor) setDraft(switchLayer(s.draft, s.target(s.cursor, s.draft).at));
        else setLayer((l) => (l === 'top' ? 'bottom' : 'top'));
      } else if (k === 'enter' && s.draft) {
        s.commit(s.draft);
      } else if (k === 'escape' && (s.draft || s.tool === 'route' || s.copperSel)) {
        if (s.draft) setDraft(null);
        else if (s.tool === 'route') setTool('select');
        else setCopperSel(null);
      } else if ((k === 'delete' || k === 'backspace') && s.copperSel) {
        const sel = s.copperSel;
        setCopperSel(null);
        editor.editDesign((d) => deleteCopper(d, sel));
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation(); // the part hotkeys (Esc, Del) must not act too
    };
    window.addEventListener('keydown', onKey, true); // capture: runs before the part hotkeys
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Live DRC: the board as it is, and the board with the track being drawn (rubber band included).
  const drc: DrcReport = useMemo(() => checkDrc(design, netlist), [design, netlist]);
  const preview = useMemo(() => {
    if (!draft) return null;
    const c = draftCopper(draft, cursor ? target(cursor, draft).at : undefined);
    return { copper: c, report: checkDrc(design, netlist, c) }; // only the draft's own violations: cheap per mouse move
  }, [draft, cursor, design, netlist, target]);

  const overlay: Overlay = {
    traces: preview?.copper.traces ?? [],
    vias: preview?.copper.vias ?? [],
    bad: !!preview && preview.report.violations.length > 0,
    markers: [...drc.violations, ...(preview?.report.violations ?? [])].map((v) => v.at),
    selected: copperSel,
  };

  const status =
    tool === 'route'
      ? (hint ??
        (draft
          ? `Drawing ${draft.net} on ${draft.layer === 'top' ? 'F.Cu' : 'B.Cu'} · click: corner · V: via · end on same-net copper, Enter or double-click: finish · Esc: cancel`
          : `Route (${layer === 'top' ? 'F.Cu' : 'B.Cu'}): click a pad, via or track to start · V: switch layer · Esc: back to select`))
      : copperSel
        ? `Selected ${copperSel.kind} · Del: delete`
        : null;

  return { tool, setTool, layer, setLayer, overlay, drc, status, onBoardClick, onBoardDblClick, onCursor, pickCopper, routing: tool === 'route' };
}
