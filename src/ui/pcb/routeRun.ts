/**
 * Drawing for an animated routing run, in its own Konva layer on top of the board:
 *   - a heatmap image with ONE PIXEL PER GRID CELL (scaled up without
 *     smoothing): red = expanded on the top layer, blue = bottom layer,
 *     yellow = in the open set / wavefront. Writing 4 bytes per step and one
 *     putImageData per frame keeps this cheap on any machine.
 *   - the copper so far (kept + new), redrawn whenever a connection is
 *     committed or a rip-up attempt is undone.
 * Nothing here goes through React; the panels poll the stats ~10× a second.
 */
import Konva from 'konva';
import { RoutingGrid } from '../../core/routing/grid';
import { emptyStats, routeBoard, type RouteResult } from '../../core/routing/router';
import type { SearchSink } from '../../core/routing/search';
import type { Design, RouterSettings, Trace, Via } from '../../core/pcb/types';
import type { Netlist } from '../../core/schematic/netlist';
import { StepRunner } from '../../engine/scheduler';
import { PCB_COLORS } from './PcbCanvas';
import { reportRunError } from './runControls';

const EXPAND_TOP = [255, 90, 90, 120];
const EXPAND_BOTTOM = [90, 150, 255, 120];
const FRONTIER = [255, 225, 70, 220];

export class RouteView {
  readonly sink: SearchSink;
  /** While true (skip-to-end), nothing is painted: only the result matters. */
  quiet = false;
  private readonly layer = new Konva.Layer({ listening: false });
  private readonly copper = new Konva.Group();
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly pixels: ImageData;
  private dirty = false;

  constructor(
    stage: Konva.Stage,
    private readonly design: Design,
    /** Copper that stays (Route only): drawn under the new copper. */
    private readonly kept: { traces: readonly Trace[]; vias: readonly Via[] } = { traces: [], vias: [] },
  ) {
    const { board, rules } = design.pcb;
    const { pitch, W, H } = RoutingGrid.dims(board.width, board.height, rules);
    const N = W * H;
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d')!;
    this.pixels = this.ctx.createImageData(W, H);
    const image = new Konva.Image({ image: this.canvas, x: 0, y: 0, width: W * pitch, height: H * pitch, imageSmoothingEnabled: false });
    this.layer.add(image, this.copper);
    stage.add(this.layer);
    this.drawCopper([], []);

    const paint = (cell: number, rgba: number[]) => {
      if (this.quiet) return;
      const o = (cell % N) * 4;
      const d = this.pixels.data;
      d[o] = rgba[0]!;
      d[o + 1] = rgba[1]!;
      d[o + 2] = rgba[2]!;
      d[o + 3] = rgba[3]!;
      this.dirty = true;
    };
    this.sink = {
      reset: () => {
        this.pixels.data.fill(0);
        this.dirty = true;
      },
      expand: (cell) => paint(cell, cell >= N ? EXPAND_BOTTOM : EXPAND_TOP),
      frontier: (cell) => paint(cell, FRONTIER),
    };
  }

  /** Redraw ALL copper: kept + the run's copper so far (a rejected rip-up attempt removes tracks again). */
  drawCopper(traces: readonly Trace[], vias: readonly Via[]): void {
    if (this.quiet) return;
    const { traceWidth, viaDiameter } = this.design.pcb.rules;
    this.copper.destroyChildren();
    for (const t of [...this.kept.traces, ...traces]) {
      this.copper.add(
        new Konva.Line({
          points: t.points.flatMap((p) => [p.x, p.y]),
          stroke: t.layer === 'top' ? PCB_COLORS.fCu : PCB_COLORS.bCu,
          strokeWidth: traceWidth,
          lineCap: 'round',
          lineJoin: 'round',
        }),
      );
    }
    for (const v of [...this.kept.vias, ...vias]) this.copper.add(new Konva.Circle({ x: v.x, y: v.y, radius: viaDiameter / 2, fill: PCB_COLORS.via }));
  }

  /** Once per animation frame. */
  frame(): void {
    if (this.dirty) {
      this.ctx.putImageData(this.pixels, 0, 0);
      this.dirty = false;
    }
    this.layer.batchDraw();
  }

  destroy(): void {
    this.layer.destroy();
  }
}

/** Route only: keeps the design's tracks and vias and routes what is still missing. */
export class RouteRun {
  readonly stats = emptyStats();
  readonly runner: StepRunner<RouteResult>;
  private readonly view: RouteView;

  constructor(stage: Konva.Stage, design: Design, netlist: Netlist, settings: RouterSettings, onDone: (result: RouteResult | null) => void) {
    const kept = { traces: design.pcb.traces, vias: design.pcb.vias };
    this.view = new RouteView(stage, design, kept);
    const gen = routeBoard(design, netlist, settings, this.view.sink, this.stats, (t, v) => this.view.drawCopper(t, v), kept);
    this.runner = new StepRunner(gen, {
      onFrame: () => {
        this.view.quiet = this.runner.isSkipping;
        this.view.frame();
      },
      onDone: (result) => {
        this.view.destroy();
        onDone(result);
      },
      onError: (e) => {
        this.view.destroy();
        reportRunError(e);
        onDone(null);
      },
    });
  }

  start(): void {
    this.runner.start();
  }

  cancel(): void {
    this.runner.cancel();
    this.view.destroy();
  }
}
