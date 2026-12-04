/**
 * Imperative canvas for the schematic editor, built on JointJS.
 *
 * Data flow is one-way:  editor store (Schematic) --sync()--> JointJS graph.
 * User gestures never edit the graph as the source of truth; they call
 * editor.edit(...) with a pure function from core/schematic/edit.ts, and the
 * resulting new Schematic is synced back. Undo/redo therefore just works.
 */
import { dia, highlighters, linkTools } from '@joint/core';
import { SYMBOLS, SYMBOL_LIST, rotatePoint } from '../../core/model/symbols';
import type { Point, SchComponent, Schematic, Wire as WireModel, WireEnd } from '../../core/model/types';
import {
  addComponent,
  addWire,
  componentBounds,
  deleteItems,
  rotateComponent,
  updateComponent,
  updateWire,
} from '../../core/schematic/edit';
import { endPosition, resquare, wirePoints } from '../../core/schematic/geometry';
import { closestRatio, lCorner, pointAtRatio, polylineLength, simplifyVertices, snapMovedCoords } from '../../core/schematic/wireGeometry';
import { editor, snapPx, UNIT_PX, type EditorState } from '../../state/editor';
import { connectorNamespace, linkAnchorNamespace } from './hops';
import { COLORS, SymbolShape, Wire, cellNamespace } from './shapes';
import type { ComponentKind, Rotation } from '../../core/model/types';

/** A wire being drawn with the wire tool (not yet in the model). */
interface Draft {
  start: WireEnd;
  startPt: Point;
  vertices: Point[];
  preview: dia.Link;
}

/** What a click landed on. */
type Hit = { kind: 'pin'; compId: string; pinId: string } | { kind: 'component'; compId: string } | { kind: 'wire'; view: dia.LinkView } | { kind: 'blank' };

const round = (v: number) => Math.round(v * 100) / 100;
const roundRatio = (v: number) => Math.round(v * 1e4) / 1e4; // 0.01 % of a wire: sub-pixel junction placement
const newId = () => crypto.randomUUID();
/** Pan/zoom kept across tab switches (the view is destroyed while the PCB tab is shown). */
let savedView: { sx: number; tx: number; ty: number } | null = null;

export class SchematicView {
  readonly graph = new dia.Graph({}, { cellNamespace });
  readonly paper: dia.Paper;
  /** JSON of every model item as last drawn; used to skip unchanged items in sync(). */
  private synced = new Map<string, string>();
  private draft: Draft | null = null;
  private dirtyVertices = new Set<string>();
  private highlightedId: string | null = null;
  private markedIds: string[] = [];
  /** Faded copy of the part being placed; follows the cursor, shows the pending rotation. */
  private ghost: dia.Element | null = null;
  private cursor: Point = { x: 0, y: 0 };
  private last: EditorState = editor.get();
  private cleanups: (() => void)[] = [];

  constructor(host: HTMLElement, private onCursor: (p: Point) => void) {
    const el = document.createElement('div');
    host.appendChild(el);
    this.paper = new dia.Paper({
      el,
      model: this.graph,
      cellViewNamespace: cellNamespace,
      width: '100%',
      height: '100%',
      async: false,
      background: { color: COLORS.background },
      drawGrid: { name: 'dot', args: { color: COLORS.grid, thickness: 1 } },
      connectorNamespace,
      linkAnchorNamespace,
      defaultConnector: { name: 'hops' }, // arc where wires cross without connecting (see hops.ts)
      defaultRouter: { name: 'normal' }, // straight segments through user bends; no automatic routing
      defaultConnectionPoint: { name: 'anchor' }, // end exactly on the pin point
      validateMagnet: () => false, // wires are only made by our wire tool
      // Middle button is for panning only: stop JointJS from also dragging a part under the cursor.
      guard: (evt) => evt.button === 1,
      interactive: (view) => view.model.isElement() && editor.get().tool.name === 'select',
    });
    this.applySnap();
    this.bindPaperEvents();
    this.bindDomEvents(el);
    this.sync(this.last.doc.present.schematic);
    this.cleanups.push(editor.subscribe(() => this.onStoreChange()));
    // Coming back from the PCB tab: same zoom and position as before. First time: show the whole sheet.
    if (savedView) {
      this.paper.scale(savedView.sx);
      this.paper.translate(savedView.tx, savedView.ty);
    } else if (this.graph.getCells().length) {
      const id = requestAnimationFrame(() => this.fit()); // after layout, when the paper has its real size
      this.cleanups.push(() => cancelAnimationFrame(id)); // destroyed before it ran (StrictMode remount)
    }
  }

  destroy(): void {
    const t = this.paper.translate();
    savedView = { sx: this.paper.scale().sx, tx: t.tx, ty: t.ty };
    this.cleanups.forEach((f) => f());
    this.paper.remove();
  }

  fit(): void {
    this.paper.transformToFitContent({ padding: 60, maxScale: 2.5, minScale: 0.2 });
  }

  // ---------------------------------------------------------------- store -> graph

  private onStoreChange(): void {
    const s = editor.get();
    const prev = this.last;
    this.last = s;
    const schematicChanged = s.doc.present.schematic !== prev.doc.present.schematic; // PCB-only edits don't touch this canvas
    if (schematicChanged) {
      // The document changed under an unfinished wire (undo/redo): its start
      // may no longer exist, so drop the draft rather than commit a broken wire.
      this.cancelDraft();
      this.sync(s.doc.present.schematic);
    }
    if (s.snap !== prev.snap) this.applySnap();
    if (s.tool !== prev.tool) {
      if (s.tool.name !== 'wire') this.cancelDraft();
      this.paper.el.style.cursor = s.tool.name === 'select' ? 'default' : 'crosshair';
      this.updateGhost();
    }
    this.applySelection();
    if (s.marked !== prev.marked || schematicChanged) this.applyMarks();
  }

  /** Red outline on items picked from the ERC / Nets panel. */
  private applyMarks(): void {
    for (const id of this.markedIds) {
      const v = this.paper.findViewByModel(id);
      if (v) highlighters.mask.remove(v, 'mark');
    }
    this.markedIds = editor.get().marked;
    for (const id of this.markedIds) {
      const v = this.paper.findViewByModel(id);
      if (!v) continue;
      highlighters.mask.add(v, v.model.isLink() ? 'line' : 'root', 'mark', {
        padding: 4,
        attrs: { stroke: COLORS.mark, 'stroke-width': 3, 'stroke-linejoin': 'round', 'stroke-opacity': 0.8 },
      });
    }
  }

  /** Pan (keeping the zoom) so the given items are in the middle of the view. */
  reveal(ids: string[]): void {
    const s = editor.get().doc.present.schematic;
    const pts: Point[] = [];
    for (const id of ids) {
      const c = s.components.find((x) => x.id === id);
      if (c) {
        const b = componentBounds(c);
        pts.push({ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y + b.height });
      } else if (s.wires.some((w) => w.id === id)) pts.push(...wirePoints(s, id));
    }
    if (pts.length === 0) return;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const centre = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    const onPaper = this.paper.localToPaperPoint(centre); // where it currently is, in paper pixels
    const area = this.paper.el.getBoundingClientRect();
    const t = this.paper.translate();
    this.paper.translate(t.tx + area.width / 2 - onPaper.x, t.ty + area.height / 2 - onPaper.y);
  }

  /** Bring the graph in line with the model. Only changed items are touched. */
  private sync(s: Schematic): void {
    const live = new Set<string>();
    for (const c of s.components) {
      live.add(c.id);
      const key = JSON.stringify(c);
      if (this.synced.get(c.id) === key) continue;
      let el: dia.Cell | undefined = this.graph.getCell(c.id);
      // An id can come back as a different kind (another sample loaded, or
      // undo across a load): the old element has the wrong symbol and ports,
      // so replace it. Wires on it were detached, so redraw them all below.
      if (el && el.get('type') !== `sch.${c.kind}`) {
        el.remove({ disconnectLinks: true });
        el = undefined;
        for (const w of s.wires) this.synced.delete(w.id);
      }
      if (!el) {
        el = this.createElement(c);
        this.graph.addCell(el);
      }
      this.applyComponent(el as dia.Element, c);
      this.synced.set(c.id, key);
    }
    // Two passes for wires: create all first, so a wire attached to another
    // wire (junction) can always find it, then set ends and bends.
    for (const w of s.wires) {
      live.add(w.id);
      const existing = this.graph.getCell(w.id);
      if (existing && !existing.isLink()) existing.remove({ disconnectLinks: true }); // id reused by a different item type
      // z 0: wires under symbols, so a click on a pin hits the pin, not the wire ending there.
      if (!this.graph.getCell(w.id)) this.graph.addCell(new Wire({ id: w.id, z: 0, source: { x: 0, y: 0 }, target: { x: 0, y: 0 } }));
    }
    for (const w of s.wires) {
      const key = JSON.stringify(w);
      if (this.synced.get(w.id) === key) continue;
      this.applyWire(this.graph.getCell(w.id) as dia.Link, w);
      this.synced.set(w.id, key);
    }
    for (const id of [...this.synced.keys()]) {
      if (live.has(id)) continue;
      this.graph.getCell(id)?.remove({ disconnectLinks: true });
      this.synced.delete(id);
    }
    this.refreshHops();
  }

  /** Hops depend on OTHER wires, so redraw every wire once all geometry is current. */
  private refreshHops(): void {
    for (const link of this.graph.getLinks()) (this.paper.findViewByModel(link) as dia.LinkView | undefined)?.requestConnectionUpdate();
  }

  private createElement(c: SchComponent): dia.Element {
    const sym = SYMBOLS[c.kind];
    const Shape = SymbolShape(c.kind);
    const el = new Shape({ id: c.id, z: 1 });
    el.addPorts(sym.pins.map((p) => ({ id: p.id, group: 'pin', args: { x: p.x + sym.width / 2, y: p.y + sym.height / 2 } })));
    return el;
  }

  private applyComponent(el: dia.Element, c: SchComponent): void {
    const sym = SYMBOLS[c.kind];
    const angle = c.rot * 90;
    el.position(c.x - sym.width / 2, c.y - sym.height / 2);
    el.rotate(angle, true);
    // Labels stay above/below the ROTATED symbol and stay upright (like KiCad):
    // compute the spot in world space, map it back into the element's frame,
    // then counter-rotate the text.
    const b = componentBounds(c);
    const toLocal = (p: Point): Point => {
      const r = rotatePoint({ x: p.x - c.x, y: p.y - c.y }, ((4 - c.rot) % 4) as Rotation);
      return { x: r.x + sym.width / 2, y: r.y + sym.height / 2 };
    };
    const label = (world: Point, text: string, visible: boolean) => {
      const p = toLocal(world);
      return { text, x: p.x, y: p.y, transform: `rotate(${-angle}, ${p.x}, ${p.y})`, display: visible ? 'block' : 'none' };
    };
    el.attr({
      ref: label({ x: c.x, y: b.y - 5 }, c.ref, c.kind !== 'ground'), // ground's "#GND1" is hidden, like KiCad's #PWR
      value: label({ x: c.x, y: b.y + b.height + 13 }, c.value, true),
    });
  }

  private applyWire(link: dia.Link, w: WireModel): void {
    link.set({
      source: toJointEnd(w.a),
      target: toJointEnd(w.b),
      // Copies: JointJS must never hold (and possibly mutate) the model's own
      // arrays, which are shared with undo history and the sample constants.
      vertices: w.vertices.map((p) => ({ x: p.x, y: p.y })),
    });
    link.attr({ line: { sourceMarker: endMarker(w.a), targetMarker: endMarker(w.b) } });
  }

  private applySnap(): void {
    const { snap } = editor.get();
    this.paper.options.drawGridSize = snap === 0 ? UNIT_PX : null; // snap off still shows a 1-unit grid
    this.paper.setGridSize(snapPx(snap));
  }

  private applySelection(): void {
    const sel = editor.get().selection;
    const id = sel?.id ?? null;
    const view = id ? this.paper.findViewByModel(id) : null;
    if (this.highlightedId === id && (!view || highlighters.mask.get(view, 'sel'))) return;
    if (this.highlightedId) {
      const old = this.paper.findViewByModel(this.highlightedId);
      if (old) highlighters.mask.remove(old, 'sel');
    }
    this.paper.removeTools();
    this.highlightedId = id;
    if (!view) return;
    highlighters.mask.add(view, view.model.isLink() ? 'line' : 'root', 'sel', {
      padding: 3,
      attrs: { stroke: COLORS.selection, 'stroke-width': 2, 'stroke-linejoin': 'round' },
    });
    if (view.model.isLink()) {
      // Drag a segment sideways to move it; neighbouring segments stretch to stay orthogonal.
      view.addTools(new dia.ToolsView({ tools: [new linkTools.Segments({ snapRadius: 0 })] }));
    }
  }

  // ---------------------------------------------------------------- gestures

  private bindPaperEvents(): void {
    const p = this.paper;
    p.on('element:pointerclick', (view: dia.ElementView, evt: dia.Event, x: number, y: number) => {
      const pinId = portOf(evt);
      const compId = String(view.model.id);
      this.onClick(pinId ? { kind: 'pin', compId, pinId } : { kind: 'component', compId }, { x, y });
    });
    p.on('link:pointerclick', (view: dia.LinkView, _evt: dia.Event, x: number, y: number) => {
      if (this.draft && view.model === this.draft.preview) return;
      this.onClick({ kind: 'wire', view }, { x, y });
    });
    p.on('blank:pointerclick', (_evt: dia.Event, x: number, y: number) => this.onClick({ kind: 'blank' }, { x, y }));
    p.on('blank:pointerdblclick', (_evt: dia.Event, x: number, y: number) => {
      if (this.draft) this.finishDraft({ kind: 'point', ...this.snap({ x, y }) }, this.snap({ x, y }));
    });
    p.on('element:pointerdown', (view: dia.ElementView, evt: dia.Event) => {
      // Grabbing a part selects it (so R/Del right after a drag act on it).
      if (editor.get().tool.name === 'select' && !portOf(evt)) editor.set({ selection: { type: 'component', id: String(view.model.id) } });
    });
    p.on('element:pointerup', (view: dia.ElementView) => this.commitMove(view.model));

    // Bends edited with the Segments tool: remember which wire changed, save on release.
    this.graph.on('change:vertices', (link: dia.Link, _v: unknown, opt: { ui?: boolean }) => {
      if (opt.ui) this.dirtyVertices.add(String(link.id));
    });
    const onUp = () => this.commitVertices();
    window.addEventListener('pointerup', onUp);
    this.cleanups.push(() => window.removeEventListener('pointerup', onUp));
  }

  private onClick(hit: Hit, raw: Point): void {
    const { tool } = editor.get();
    const pt = this.snap(raw);
    if (tool.name === 'place') {
      this.place(tool.kind, pt, tool.rot);
      return;
    }
    if (tool.name === 'wire' || (tool.name === 'select' && hit.kind === 'pin')) {
      if (tool.name === 'select') editor.set({ tool: { name: 'wire' }, selection: null });
      this.wireClick(hit, pt, raw);
      return;
    }
    // select tool
    if (hit.kind === 'component') editor.set({ selection: { type: 'component', id: hit.compId } });
    else if (hit.kind === 'wire') editor.set({ selection: { type: 'wire', id: String(hit.view.model.id) } });
    else editor.set({ selection: null });
  }

  place(kind: ComponentKind, at: Point, rot: Rotation = 0): void {
    const id = newId();
    editor.edit((s) => addComponent(s, id, kind, this.snap(at), rot));
    editor.set({ tool: { name: 'select' }, selection: { type: 'component', id }, status: '' });
  }

  private commitMove(el: dia.Element): void {
    const c = editor.get().doc.present.schematic.components.find((x) => x.id === el.id);
    if (!c) return;
    const size = el.size();
    const pos = el.position();
    const centre = this.snap({ x: pos.x + size.width / 2, y: pos.y + size.height / 2 });
    if (centre.x === c.x && centre.y === c.y) {
      this.applyComponent(el, c); // dropped where it was: snap the drawing back
      return;
    }
    // Move + re-square the attached wires is one edit, so one undo step.
    editor.edit((s) => resquare(updateComponent(s, c.id, centre), new Set([c.id])));
  }

  /** Save bends changed with the Segments tool (snapping only the moved segment). */
  private commitVertices(): void {
    if (this.dirtyVertices.size === 0) return;
    const ids = [...this.dirtyVertices];
    this.dirtyVertices.clear();
    const snap = (v: number) => this.snap({ x: v, y: v }).x;
    editor.edit((s) => {
      const reshaped = ids.reduce((acc, id) => {
        const link = this.graph.getCell(id) as dia.Link | undefined;
        if (!link || !acc.wires.some((w) => w.id === id)) return acc;
        const vertices = snapMovedCoords(wirePoints(acc, id), link.vertices(), snap);
        return updateWire(acc, id, { vertices });
      }, s);
      return resquare(reshaped, new Set(), new Set(ids));
    });
  }

  // ---------------------------------------------------------------- wire tool

  /** KiCad-style: click to start (pin, wire or empty space), click empty space to bend, click a pin/wire to finish. */
  private wireClick(hit: Hit, pt: Point, raw: Point): void {
    let end: WireEnd;
    let endPt = pt;
    if (hit.kind === 'pin') {
      end = { kind: 'pin', compId: hit.compId, pinId: hit.pinId };
      endPt = this.pinPoint(hit.compId, hit.pinId);
    } else if (hit.kind === 'wire') {
      // Junction: attach at the closest point along the clicked wire.
      const wireId = String(hit.view.model.id);
      const poly = wirePoints(editor.get().doc.present.schematic, wireId);
      const ratio = roundRatio(closestRatio(poly, raw));
      end = { kind: 'wire', wireId, ratio };
      const p = pointAtRatio(poly, ratio);
      endPt = { x: round(p.x), y: round(p.y) };
    } else {
      end = { kind: 'point', ...pt };
    }

    if (!this.draft) return this.beginDraft(end, endPt);
    if (end.kind === 'point') {
      // Bend: add the L-corner (if needed) and the clicked point.
      const d = this.draft;
      const corner = lCorner(d.vertices.at(-1) ?? d.startPt, pt);
      if (corner) d.vertices.push(corner);
      d.vertices.push(pt);
      this.updatePreview(pt);
      return;
    }
    this.finishDraft(end, endPt);
  }

  private beginDraft(start: WireEnd, startPt: Point): void {
    const preview = new Wire({
      preview: true, // ignored by the hop connector
      source: toJointEnd(start),
      target: startPt,
      connector: { name: 'normal' },
      attrs: {
        line: { stroke: COLORS.preview, strokeDasharray: '5 3', pointerEvents: 'none' },
        wrapper: { pointerEvents: 'none' },
      },
    });
    this.graph.addCell(preview);
    this.draft = { start, startPt, vertices: [], preview };
    editor.set({ status: 'Click empty space to bend, a pin or wire to finish, double-click to leave it open, Esc to cancel' });
  }

  private updatePreview(cursor: Point): void {
    const d = this.draft;
    if (!d) return;
    const corner = lCorner(d.vertices.at(-1) ?? d.startPt, cursor);
    d.preview.set({ vertices: corner ? [...d.vertices, corner] : d.vertices, target: cursor });
  }

  private finishDraft(end: WireEnd, endPt: Point): void {
    const d = this.draft;
    if (!d) return;
    this.cancelDraft();
    if (sameEnd(d.start, end)) return;
    const corner = lCorner(d.vertices.at(-1) ?? d.startPt, endPt);
    const bends = corner ? [...d.vertices, corner] : d.vertices;
    // A wire with no length (double-click on the start, or start and end on
    // the same spot) would be an invisible stub: drop it.
    if (polylineLength([d.startPt, ...bends, endPt]) === 0) return;
    const wire: WireModel = { id: newId(), a: d.start, b: end, vertices: simplifyVertices(d.startPt, bends, endPt) };
    editor.edit((s) => addWire(s, wire));
  }

  private cancelDraft(): void {
    if (!this.draft) return;
    this.draft.preview.remove();
    this.draft = null;
    editor.set({ status: '' });
  }

  // ---------------------------------------------------------------- placement ghost

  private updateGhost(): void {
    const { tool } = editor.get();
    this.ghost?.remove();
    this.ghost = null;
    if (tool.name !== 'place') return;
    const ghost = new (SymbolShape(tool.kind))({ z: 2 });
    ghost.attr({ root: { opacity: 0.45, pointerEvents: 'none' }, ref: { text: '' }, value: { text: '' } });
    ghost.rotate(tool.rot * 90, true);
    this.graph.addCell(ghost);
    this.ghost = ghost;
    this.moveGhost(this.cursor);
  }

  private moveGhost(p: Point): void {
    this.cursor = p;
    const size = this.ghost?.size();
    if (size) this.ghost?.position(p.x - size.width / 2, p.y - size.height / 2);
  }

  // ---------------------------------------------------------------- commands (hotkeys / toolbar)

  escape(): void {
    if (this.draft) this.cancelDraft();
    else editor.set({ tool: { name: 'select' }, selection: null, status: '', marked: [] });
  }

  rotate(): void {
    const { tool, selection } = editor.get();
    if (tool.name === 'place') {
      const rot = ((tool.rot + 1) % 4) as Rotation;
      editor.set({ tool: { ...tool, rot }, status: placeStatus(tool.kind, rot) });
    }
    else if (selection?.type === 'component') editor.edit((s) => resquare(rotateComponent(s, selection.id), new Set([selection.id])));
  }

  deleteSelection(): void {
    const sel = editor.get().selection;
    if (!sel) return;
    const comps = new Set(sel.type === 'component' ? [sel.id] : []);
    const wires = new Set(sel.type === 'wire' ? [sel.id] : []);
    editor.edit((s) => deleteItems(s, comps, wires, (wireId, ratio) => endPosition(s, { kind: 'wire', wireId, ratio })));
    editor.set({ selection: null });
  }

  startPlacing(kind: ComponentKind): void {
    editor.set({
      tool: { name: 'place', kind, rot: 0 },
      selection: null,
      status: placeStatus(kind, 0),
    });
  }

  // ---------------------------------------------------------------- helpers

  private pinPoint(compId: string, pinId: string): Point {
    return endPosition(editor.get().doc.present.schematic, { kind: 'pin', compId, pinId });
  }

  private snap(p: Point): Point {
    const g = snapPx(editor.get().snap);
    return { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g };
  }

  /** Pan (drag empty space, or middle-drag anywhere), wheel zoom, cursor readout, palette drop. */
  private bindDomEvents(el: HTMLElement): void {
    let pan: { x: number; y: number; tx: number; ty: number } | null = null;
    const startPan = (e: { clientX: number; clientY: number }) => {
      const t = this.paper.translate();
      pan = { x: e.clientX, y: e.clientY, tx: t.tx, ty: t.ty };
    };
    const onDown = (e: PointerEvent) => {
      const onBlank = e.target instanceof Element && !e.target.closest('.joint-cell, .joint-tool');
      if (e.button === 1 || (e.button === 0 && onBlank && editor.get().tool.name === 'select')) {
        if (e.button === 1) e.preventDefault(); // no browser autoscroll
        startPan(e);
      }
    };
    const onMove = (e: PointerEvent) => {
      // Released outside the window? No pointerup arrived, but no button is down now: stop panning.
      if (pan && (e.buttons & 0b101) === 0) pan = null;
      if (pan) this.paper.translate(pan.tx + e.clientX - pan.x, pan.ty + e.clientY - pan.y);
      const local = this.snap(this.paper.clientToLocalPoint(e.clientX, e.clientY));
      this.onCursor(local);
      if (this.draft) this.updatePreview(local);
      this.moveGhost(local);
    };
    const onUp = () => (pan = null);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // deltaMode: 0 = pixels (Chrome), 1 = lines (Firefox), 2 = pages. Normalise to pixels.
      const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
      const s = this.paper.scale().sx * Math.exp(-px * 0.0015);
      this.paper.scaleUniformAtPoint(Math.min(5, Math.max(0.2, s)), this.paper.clientToLocalPoint(e.clientX, e.clientY));
    };
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const kind = e.dataTransfer?.getData('application/x-sch-kind');
      const sym = SYMBOL_LIST.find((s) => s.kind === kind);
      const { tool } = editor.get();
      const rot = tool.name === 'place' && tool.kind === sym?.kind ? tool.rot : 0; // honour R pressed after picking it
      if (sym) this.place(sym.kind, this.paper.clientToLocalPoint(e.clientX, e.clientY), rot);
    };
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('dragover', onDragOver);
    el.addEventListener('drop', onDrop);
    this.cleanups.push(() => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    });
  }
}

// ---------------------------------------------------------------- model <-> JointJS mapping

function toJointEnd(e: WireEnd): dia.Link.EndJSON {
  switch (e.kind) {
    case 'pin':
      return { id: e.compId, port: e.pinId };
    case 'wire': // link-to-link: when the end is a link, JointJS resolves `anchor` among its *link* anchors
      return { id: e.wireId, anchor: { name: 'polylineRatio', args: { ratio: e.ratio } } };
    case 'point':
      return { x: e.x, y: e.y };
  }
}

/** Junction dot where a wire lands on another wire; small open circle on a dangling end. */
function endMarker(e: WireEnd): Record<string, unknown> | null {
  if (e.kind === 'wire') return { type: 'circle', r: 3.5, fill: COLORS.wire, stroke: 'none' };
  if (e.kind === 'point') return { type: 'circle', r: 3, fill: 'none', stroke: COLORS.wire, 'stroke-width': 1.2 };
  return null;
}

const placeStatus = (kind: ComponentKind, rot: Rotation) =>
  `Click to place ${SYMBOLS[kind].name}, rotated ${rot * 90}° (R rotates, Esc cancels)`;

function sameEnd(a: WireEnd, b: WireEnd): boolean {
  return a.kind === 'pin' && b.kind === 'pin' && a.compId === b.compId && a.pinId === b.pinId;
}

/** Id of the port (pin) under the pointer, if the click hit one. */
function portOf(evt: dia.Event): string | null {
  const t = evt.target as Element | null;
  return t?.closest('[port]')?.getAttribute('port') ?? null;
}
