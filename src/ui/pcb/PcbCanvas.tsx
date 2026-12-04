/**
 * The board, drawn with Konva (react-konva). World units are millimetres:
 * the Stage's scale converts mm to screen pixels, so all footprint data is
 * drawn as-is. Pan/zoom change the Stage transform directly (no React
 * render per mouse move); React only re-renders when the design changes.
 */
import Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { Circle, Group, Layer, Line, Rect, Stage, Text } from 'react-konva';
import { FOOTPRINTS, type FootprintDef } from '../../core/model/footprints';
import type { Point, SchComponent } from '../../core/model/types';
import { courtyardRect, footprintOf, snapMm } from '../../core/pcb/geometry';
import { ratsnest } from '../../core/pcb/ratsnest';
import type { Design, Placement, Trace, Via } from '../../core/pcb/types';
import type { Netlist } from '../../core/schematic/netlist';
import type { SelectMode } from './selection';

export const PCB_COLORS = {
  background: '#001023',
  board: '#06182c',
  edge: '#d0d240',
  pad: '#c8a64b',
  drill: '#000000',
  courtyard: '#7a7a7a',
  silk: '#e8e8e8',
  ratsnest: '#9ad7ff',
  selected: '#4ea1ff',
  frozen: '#38d0c8',
  fCu: '#c83434',
  bCu: '#4d7fc4',
  via: '#b8b8b8',
} as const;

export interface LayerVisibility {
  edge: boolean;
  pads: boolean;
  courtyard: boolean;
  silk: boolean;
  ratsnest: boolean;
  fCu: boolean;
  bCu: boolean;
}

/** Things drawn over the board by the editor: a track being drawn, DRC markers, selected copper. */
export interface Overlay {
  traces: Trace[];
  vias: Via[];
  /** The track being drawn would add DRC violations. */
  bad: boolean;
  markers: Point[];
  selected: { kind: 'trace' | 'via'; index: number } | null;
}

export interface PcbCanvasHandle {
  fit(): void;
  /** The Konva stage, for an animated routing run to draw on. */
  stage(): Konva.Stage | null;
  /** The board as drawn (layers as shown), PNG at about 20 px per mm. */
  boardPng(): Promise<Blob | null>;
}

interface Props {
  design: Design;
  netlist: Netlist;
  selection: string[];
  visible: LayerVisibility;
  /** A routing run is animating: parts can't be touched and the old copper is hidden. */
  busy: boolean;
  /** Route tool: parts can't be grabbed, clicks go to onBoardClick. */
  routing: boolean;
  overlay: Overlay;
  /** A click on empty board space (not on a part), in mm. */
  onBoardClick(p: Point, e: MouseEvent): void;
  onBoardDblClick(p: Point): void;
  /** A click on a part: true if a track/via under the mouse was picked instead. */
  pickCopper(p: Point): boolean;
  onSelect(ids: string[], mode: SelectMode): void;
  onMove(moves: { compId: string; x: number; y: number }[]): void;
  onToggleFreeze(compId: string): void;
  onCursor(p: Point): void;
  handle: Ref<PcbCanvasHandle>;
}

/** Pan/zoom survive switching to the schematic tab and back (the canvas is unmounted meanwhile). */
let savedView: { scale: number; x: number; y: number } | null = null;

/** Parts being dragged together, and how far they have moved (mm). */
interface DragState {
  ids: string[];
  origin: Map<string, Point>;
  dx: number;
  dy: number;
}

export function PcbCanvas({ design, netlist, selection, visible, busy, routing, overlay, onBoardClick, onBoardDblClick, pickCopper, onSelect, onMove, onToggleFreeze, onCursor, handle }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<Konva.Stage>(null);
  const [size, setSize] = useState({ w: 800, h: 600, measured: false });
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const selectBox = useRef<Konva.Rect>(null);
  const boxStart = useRef<Point | null>(null);
  // Latest props for the stable drag callbacks below.
  const latest = useRef({ design, selection });
  latest.current = { design, selection };

  // Follow the container's size.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight, measured: true }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = () => {
    const st = stage.current;
    if (!st) return;
    const rects = design.pcb.placements.map((p) => courtyardRect(p, footprintOf(kindOf(design, p.compId))));
    const xs = [0, design.pcb.board.width, ...rects.flatMap((r) => [r.x, r.x + r.w])];
    const ys = [0, design.pcb.board.height, ...rects.flatMap((r) => [r.y, r.y + r.h])];
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const pad = 5;
    const scale = Math.min(size.w / (maxX - minX + 2 * pad), size.h / (maxY - minY + 2 * pad));
    st.scale({ x: scale, y: scale });
    st.position({ x: (size.w - (maxX + minX) * scale) / 2, y: (size.h - (maxY + minY) * scale) / 2 });
    st.batchDraw();
  };
  const boardPng = async (): Promise<Blob | null> => {
    const st = stage.current;
    if (!st) return null;
    const k = st.scaleX();
    const { width, height } = design.pcb.board;
    // Only the board, copper and parts: hide airwires, DRC markers, drafts and highlights meanwhile.
    const overlays = st.getLayers().slice(2);
    overlays.forEach((l) => l.hide());
    try {
      const blob = await st.toBlob({ x: st.x(), y: st.y(), width: width * k, height: height * k, pixelRatio: 20 / k });
      return blob instanceof Blob ? blob : null;
    } finally {
      overlays.forEach((l) => l.show());
    }
  };
  useImperativeHandle(handle, () => ({ fit, stage: () => stage.current, boardPng }));

  // First real size: restore the previous view, or fit the board.
  const ready = useRef(false);
  useEffect(() => {
    if (ready.current || !size.measured || !stage.current) return;
    ready.current = true;
    if (savedView) {
      stage.current.scale({ x: savedView.scale, y: savedView.scale });
      stage.current.position({ x: savedView.x, y: savedView.y });
    } else fit();
  });
  useEffect(
    () => () => {
      const st = stage.current;
      if (st) savedView = { scale: st.scaleX(), x: st.x(), y: st.y() };
    },
    [],
  );

  /** Mouse position in board millimetres. */
  const toMm = (): Point | null => {
    const st = stage.current;
    const p = st?.getPointerPosition();
    if (!st || !p) return null;
    return { x: (p.x - st.x()) / st.scaleX(), y: (p.y - st.y()) / st.scaleY() };
  };

  const onWheel = (e: KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const st = stage.current;
    const p = st?.getPointerPosition();
    if (!st || !p) return;
    const px = e.evt.deltaY * (e.evt.deltaMode === 1 ? 16 : e.evt.deltaMode === 2 ? size.h : 1);
    const old = st.scaleX();
    const next = Math.min(200, Math.max(1, old * Math.exp(-px * 0.0015)));
    const at = { x: (p.x - st.x()) / old, y: (p.y - st.y()) / old }; // keep the point under the cursor fixed
    st.scale({ x: next, y: next });
    st.position({ x: p.x - at.x * next, y: p.y - at.y * next });
    st.batchDraw();
  };

  // Empty space: drag = pan (Stage is draggable), Shift+drag = box select (adds), click = clear selection.
  const onDown = (e: KonvaEventObject<MouseEvent>) => {
    if (e.target !== stage.current || !e.evt.shiftKey) return;
    stage.current.draggable(false); // no panning while drawing the box (re-enabled on mouse up)
    boxStart.current = toMm();
  };
  const onMoveMouse = () => {
    const m = toMm();
    if (m) onCursor(m);
    const s = boxStart.current;
    if (s && m && selectBox.current) {
      selectBox.current.setAttrs({ visible: true, x: Math.min(s.x, m.x), y: Math.min(s.y, m.y), width: Math.abs(m.x - s.x), height: Math.abs(m.y - s.y) });
      selectBox.current.getLayer()?.batchDraw();
    }
  };
  const onUp = () => {
    stage.current?.draggable(true);
    const s = boxStart.current;
    const m = toMm();
    boxStart.current = null;
    selectBox.current?.visible(false);
    if (!s || !m) return;
    const [x0, x1, y0, y1] = [Math.min(s.x, m.x), Math.max(s.x, m.x), Math.min(s.y, m.y), Math.max(s.y, m.y)];
    const inside = design.pcb.placements.filter((p) => {
      const r = courtyardRect(p, footprintOf(kindOf(design, p.compId)));
      return r.x >= x0 && r.y >= y0 && r.x + r.w <= x1 && r.y + r.h <= y1;
    });
    onSelect(inside.map((p) => p.compId), 'add');
  };
  const onClick = (e: KonvaEventObject<MouseEvent>) => {
    const m = toMm();
    if (e.target === stage.current && m && e.evt.button === 0) onBoardClick(m, e.evt);
  };
  const onDblClick = (e: KonvaEventObject<MouseEvent>) => {
    const m = toMm();
    if (e.target === stage.current && m) onBoardDblClick(m);
  };

  // Parts are memoised with stable handlers; read the latest pickCopper through a ref.
  const pick = useRef(pickCopper);
  pick.current = pickCopper;
  const copperFirst = useCallback((): boolean => {
    const m = toMmRef.current();
    return !!m && pick.current(m);
  }, []);
  const toMmRef = useRef(toMm);
  toMmRef.current = toMm;

  /** Snap a dragged part to the 1.27 mm grid while it moves (positions here are in screen pixels). */
  const snapDrag = useCallback((pos: Konva.Vector2d): Konva.Vector2d => {
    const st = stage.current;
    if (!st) return pos;
    const k = st.scaleX();
    return { x: snapMm((pos.x - st.x()) / k) * k + st.x(), y: snapMm((pos.y - st.y()) / k) * k + st.y() };
  }, []);

  // Dragging a selected part drags every selected, unfrozen part with it.
  const onDragStart = useCallback((id: string) => {
    const { design: d, selection: sel } = latest.current;
    const movable = new Set(d.pcb.placements.filter((p) => !p.frozen).map((p) => p.compId));
    const ids = (sel.includes(id) ? sel : [id]).filter((x) => movable.has(x));
    const origin = new Map(d.pcb.placements.filter((p) => ids.includes(p.compId)).map((p) => [p.compId, { x: p.x, y: p.y }]));
    dragRef.current = { ids, origin, dx: 0, dy: 0 };
  }, []);
  const onDrag = useCallback((id: string, x: number, y: number) => {
    const ds = dragRef.current;
    const o = ds?.origin.get(id);
    if (!ds || !o) return;
    const next = { ...ds, dx: x - o.x, dy: y - o.y };
    dragRef.current = next;
    // Move the other selected parts' drawings directly (Konva), then let the airwires follow.
    for (const other of ds.ids) {
      if (other === id) continue;
      const oo = ds.origin.get(other)!;
      stage.current?.findOne(`#${CSS.escape(other)}`)?.position({ x: oo.x + next.dx, y: oo.y + next.dy });
    }
    setDrag(next);
  }, []);
  const onDrop = useCallback(() => {
    const ds = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!ds || (ds.dx === 0 && ds.dy === 0)) return;
    onMove(ds.ids.map((compId) => ({ compId, x: ds.origin.get(compId)!.x + ds.dx, y: ds.origin.get(compId)!.y + ds.dy })));
  }, [onMove]);

  const airwires = useMemo(() => {
    const d = drag
      ? {
          ...design,
          pcb: {
            ...design.pcb,
            placements: design.pcb.placements.map((p) => (drag.origin.has(p.compId) ? { ...p, x: p.x + drag.dx, y: p.y + drag.dy } : p)),
          },
        }
      : design;
    return ratsnest(d, netlist);
  }, [design, netlist, drag]);

  return (
    <div className="pcb-canvas" ref={box} onContextMenu={(e) => e.preventDefault()}>
      <Stage
        ref={stage}
        width={size.w}
        height={size.h}
        draggable
        onWheel={onWheel}
        onMouseDown={onDown}
        onMouseMove={onMoveMouse}
        onMouseUp={onUp}
        onClick={onClick}
        onDblClick={onDblClick}
        style={{ background: PCB_COLORS.background }}
      >
        <Layer listening={false}>
          <BoardShape width={design.pcb.board.width} height={design.pcb.board.height} showEdge={visible.edge} />
          {!busy && <Copper pcb={design.pcb} visible={visible} />}
        </Layer>
        <Layer listening={!busy && !routing}>
          <Parts
            design={design}
            selection={selection}
            visible={visible}
            snapDrag={snapDrag}
            onSelect={onSelect}
            onToggleFreeze={onToggleFreeze}
            copperFirst={copperFirst}
            onDragStart={onDragStart}
            onDrag={onDrag}
            onDrop={onDrop}
          />
        </Layer>
        <Layer listening={false}>
          {/* Hidden while routing: the pre-run airwires would be drawn over the copper being laid. */}
          {visible.ratsnest &&
            !busy &&
            airwires.map((a, i) => (
              <Line key={i} points={[a.from.x, a.from.y, a.to.x, a.to.y]} stroke={PCB_COLORS.ratsnest} strokeWidth={0.12} opacity={0.8} />
            ))}
          {/* Hidden while routing, like the copper the markers refer to. */}
          {!busy && <OverlayShapes overlay={overlay} pcb={design.pcb} />}
          <Rect ref={selectBox} visible={false} stroke={PCB_COLORS.selected} strokeWidth={0.15} dash={[0.6, 0.4]} fill="rgba(78,161,255,0.08)" />
        </Layer>
      </Stage>
    </div>
  );
}

const kindOf = (d: Design, compId: string) => d.schematic.components.find((c) => c.id === compId)!.kind;

/** Committed tracks and vias: bottom layer first, top layer over it (as seen from above). */
const Copper = memo(function Copper({ pcb, visible }: { pcb: Design['pcb']; visible: LayerVisibility }) {
  const line = (t: Design['pcb']['traces'][number], i: number) => (
    <Line
      key={i}
      points={t.points.flatMap((p) => [p.x, p.y])}
      stroke={t.layer === 'top' ? PCB_COLORS.fCu : PCB_COLORS.bCu}
      strokeWidth={pcb.rules.traceWidth}
      lineCap="round"
      lineJoin="round"
    />
  );
  return (
    <>
      {visible.bCu && pcb.traces.filter((t) => t.layer === 'bottom').map(line)}
      {visible.fCu && pcb.traces.filter((t) => t.layer === 'top').map(line)}
      {(visible.fCu || visible.bCu) &&
        pcb.vias.map((v, i) => (
          <Group key={`v${i}`} x={v.x} y={v.y}>
            <Circle radius={pcb.rules.viaDiameter / 2} fill={PCB_COLORS.via} />
            <Circle radius={pcb.rules.viaDrill / 2} fill={PCB_COLORS.drill} />
          </Group>
        ))}
    </>
  );
});

function OverlayShapes({ overlay: o, pcb }: { overlay: Overlay; pcb: Design['pcb'] }) {
  const sel = o.selected;
  const selTrace = sel?.kind === 'trace' ? pcb.traces[sel.index] : undefined;
  const selVia = sel?.kind === 'via' ? pcb.vias[sel.index] : undefined;
  return (
    <>
      {selTrace && (
        <Line points={selTrace.points.flatMap((p) => [p.x, p.y])} stroke="#ffffff" strokeWidth={pcb.rules.traceWidth + 0.25} opacity={0.5} lineCap="round" lineJoin="round" />
      )}
      {selVia && <Circle x={selVia.x} y={selVia.y} radius={pcb.rules.viaDiameter / 2 + 0.2} stroke="#ffffff" strokeWidth={0.15} />}
      {o.traces.map((t, i) => (
        <Line
          key={i}
          points={t.points.flatMap((p) => [p.x, p.y])}
          stroke={o.bad ? '#ff3b3b' : t.layer === 'top' ? PCB_COLORS.fCu : PCB_COLORS.bCu}
          strokeWidth={pcb.rules.traceWidth}
          opacity={0.85}
          lineCap="round"
          lineJoin="round"
        />
      ))}
      {o.vias.map((v, i) => (
        <Circle key={`v${i}`} x={v.x} y={v.y} radius={pcb.rules.viaDiameter / 2} fill={PCB_COLORS.via} opacity={0.85} />
      ))}
      {o.markers.map((m, i) => (
        <Group key={`m${i}`} x={m.x} y={m.y}>
          <Circle radius={0.7} stroke="#ff3b3b" strokeWidth={0.15} />
          <Line points={[-0.5, -0.5, 0.5, 0.5]} stroke="#ff3b3b" strokeWidth={0.15} />
          <Line points={[-0.5, 0.5, 0.5, -0.5]} stroke="#ff3b3b" strokeWidth={0.15} />
        </Group>
      ))}
    </>
  );
}

const BoardShape = memo(function BoardShape({ width, height, showEdge }: { width: number; height: number; showEdge: boolean }) {
  return <Rect x={0} y={0} width={width} height={height} fill={PCB_COLORS.board} stroke={showEdge ? PCB_COLORS.edge : undefined} strokeWidth={0.2} listening={false} />;
});

interface PartHandlers {
  copperFirst(): boolean;
  snapDrag(pos: Konva.Vector2d): Konva.Vector2d;
  onSelect(ids: string[], mode: SelectMode): void;
  onToggleFreeze(compId: string): void;
  onDragStart(id: string): void;
  onDrag(id: string, x: number, y: number): void;
  onDrop(): void;
}

/** All footprints. Memoised: dragging only re-renders the airwires, not every part. */
const Parts = memo(function Parts({ design, selection, visible, ...handlers }: { design: Design; selection: string[]; visible: LayerVisibility } & PartHandlers) {
  const comps = new Map(design.schematic.components.map((c) => [c.id, c]));
  return (
    <>
      {design.pcb.placements.map((p) => {
        const c = comps.get(p.compId)!;
        return <Part key={p.compId} place={p} comp={c} fp={FOOTPRINTS[c.kind]!} selected={selection.includes(p.compId)} visible={visible} {...handlers} />;
      })}
    </>
  );
});

function Part(props: { place: Placement; comp: SchComponent; fp: FootprintDef; selected: boolean; visible: LayerVisibility } & PartHandlers) {
  const { place: p, comp, fp, selected, visible } = props;
  const { w, h } = fp.courtyard;
  const angle = p.rot * 90;
  const outline = selected ? PCB_COLORS.selected : p.frozen ? PCB_COLORS.frozen : PCB_COLORS.courtyard;
  return (
    <Group
      id={p.compId}
      x={p.x}
      y={p.y}
      rotation={angle}
      draggable={!p.frozen}
      dragBoundFunc={props.snapDrag}
      onMouseDown={(e) => {
        e.cancelBubble = true; // don't start panning the stage
        // Grabbing an unselected part selects just it (so it can be dragged at once);
        // grabbing a selected one keeps the selection, so several parts move together.
        if (e.evt.button === 0 && !e.evt.shiftKey && !selected) props.onSelect([p.compId], 'replace');
      }}
      onClick={(e) => {
        if (e.evt.button !== 0 || props.copperFirst()) return;
        props.onSelect([p.compId], e.evt.shiftKey ? 'toggle' : 'replace');
      }}
      onContextMenu={(e) => {
        e.evt.preventDefault();
        props.onToggleFreeze(p.compId);
      }}
      onDragStart={() => props.onDragStart(p.compId)}
      onDragMove={(e) => props.onDrag(p.compId, e.target.x(), e.target.y())}
      onDragEnd={() => props.onDrop()}
    >
      {/* Courtyard: hit area for the whole part; dashed normally, solid when frozen or selected. */}
      <Rect
        x={-w / 2}
        y={-h / 2}
        width={w}
        height={h}
        fill="rgba(0,0,0,0.001)"
        stroke={visible.courtyard || selected || p.frozen ? outline : undefined}
        strokeWidth={selected || p.frozen ? 0.2 : 0.08}
        dash={selected || p.frozen ? undefined : [0.4, 0.3]}
      />
      {visible.silk &&
        (fp.body.shape === 'circle' ? (
          <Circle radius={fp.body.w / 2} stroke={PCB_COLORS.silk} strokeWidth={0.12} listening={false} />
        ) : (
          <Rect x={-fp.body.w / 2} y={-fp.body.h / 2} width={fp.body.w} height={fp.body.h} stroke={PCB_COLORS.silk} strokeWidth={0.12} listening={false} />
        ))}
      {visible.pads &&
        fp.pads.map((pad) => (
          <Group key={pad.num} x={pad.x} y={pad.y} listening={false}>
            {pad.num === '1' ? (
              <Rect x={-pad.dia / 2} y={-pad.dia / 2} width={pad.dia} height={pad.dia} fill={PCB_COLORS.pad} />
            ) : (
              <Circle radius={pad.dia / 2} fill={PCB_COLORS.pad} />
            )}
            <Circle radius={pad.drill / 2} fill={PCB_COLORS.drill} />
          </Group>
        ))}
      {/* Labels stay upright: counter-rotate around their own anchor. */}
      {visible.silk && (
        <Text text={comp.ref} x={0} y={-h / 2 - 0.4} rotation={-angle} width={12} offsetX={6} offsetY={1.2} align="center" fontSize={1.2} fill={PCB_COLORS.silk} listening={false} />
      )}
      {p.frozen && <Text text="🔒" x={w / 2} y={-h / 2} rotation={-angle} fontSize={1.4} offsetX={0.7} offsetY={0.7} listening={false} />}
    </Group>
  );
}
