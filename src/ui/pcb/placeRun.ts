/**
 * Animated placement: each frame moves the parts' Konva groups straight to
 * the annealer's live positions (no React render per frame). After the run
 * the panel re-poses them from the design (react-konva only re-applies props
 * that changed).
 */
import type Konva from 'konva';
import type { Rotation } from '../../core/model/types';
import { anneal, emptyAnnealStats, type AnnealOptions, type AnnealResult } from '../../core/placement/anneal';
import type { Design, Placement } from '../../core/pcb/types';
import type { Netlist } from '../../core/schematic/netlist';
import { StepRunner } from '../../engine/scheduler';
import { reportRunError } from './runControls';

type Pose = { compId: string; x: number; y: number; rot: Rotation };

/** Moves drawn parts; labels counter-rotate like PcbCanvas does, so text stays upright. */
export class PartPoser {
  /** The annealer's own parts array: live, and consistent whenever the generator has yielded. */
  live: readonly Pose[] = [];
  private readonly nodes: Map<string, { group: Konva.Node; labels: Konva.Node[] }>;

  constructor(
    private readonly stage: Konva.Stage,
    placements: readonly Placement[],
  ) {
    // Looked up once, not a tree search per part per frame.
    this.nodes = new Map(
      placements.flatMap((p) => {
        const group = stage.findOne(`#${CSS.escape(p.compId)}`) as Konva.Group | undefined;
        return group ? [[p.compId, { group, labels: group.find('Text') }]] : [];
      }),
    );
  }

  pose(parts: readonly (Pose | Placement)[] = this.live): void {
    for (const p of parts) {
      const n = this.nodes.get(p.compId);
      if (!n) continue;
      n.group.setAttrs({ x: p.x, y: p.y, rotation: p.rot * 90 });
      for (const t of n.labels) t.rotation(-p.rot * 90);
    }
    this.stage.batchDraw();
  }
}

export class PlaceRun {
  readonly stats = emptyAnnealStats();
  readonly runner: StepRunner<AnnealResult>;
  readonly poser: PartPoser;

  constructor(
    stage: Konva.Stage,
    private readonly design: Design,
    netlist: Netlist,
    options: AnnealOptions,
    onDone: (result: AnnealResult | null) => void,
  ) {
    this.poser = new PartPoser(stage, design.pcb.placements);
    const gen = anneal(design, netlist, options, this.stats, (parts) => (this.poser.live = parts));
    this.runner = new StepRunner(gen, {
      onFrame: () => {
        if (!this.runner.isSkipping) this.poser.pose();
      },
      onDone: (r) => onDone(r),
      onError: (e) => {
        reportRunError(e);
        onDone(null); // the panel re-poses the parts from the design
      },
    });
  }

  start(): void {
    this.runner.start();
  }

  cancel(): void {
    this.runner.cancel();
    this.poser.pose(this.design.pcb.placements); // back to where they were
  }
}
