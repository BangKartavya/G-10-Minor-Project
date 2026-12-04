/** Animated one-click Auto Route: parts move while annealing, then the routing heatmap and copper. */
import type Konva from 'konva';
import { autoRoute, emptyAutoStats, type AutoResult } from '../../core/autoRoute';
import type { Design, RouterSettings } from '../../core/pcb/types';
import type { Netlist } from '../../core/schematic/netlist';
import { StepRunner } from '../../engine/scheduler';
import { PartPoser } from './placeRun';
import { RouteView } from './routeRun';
import { reportRunError } from './runControls';

export class AutoRun {
  readonly stats = emptyAutoStats();
  readonly runner: StepRunner<AutoResult>;
  readonly poser: PartPoser;
  private readonly view: RouteView;

  constructor(stage: Konva.Stage, private readonly design: Design, netlist: Netlist, settings: RouterSettings, seed: number, onDone: (result: AutoResult | null) => void) {
    this.poser = new PartPoser(stage, design.pcb.placements);
    this.view = new RouteView(stage, design);
    const gen = autoRoute(design, netlist, settings, seed, this.stats, {
      sink: this.view.sink,
      onParts: (parts) => (this.poser.live = parts),
      onCopper: (t, v) => this.view.drawCopper(t, v),
    });
    this.runner = new StepRunner(gen, {
      onFrame: () => {
        this.view.quiet = this.runner.isSkipping;
        // Every frame, not just while placing: the annealer restores its best layout at the end.
        if (!this.runner.isSkipping) this.poser.pose();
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
    this.poser.pose(this.design.pcb.placements);
  }
}
