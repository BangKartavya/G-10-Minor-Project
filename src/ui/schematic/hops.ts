/**
 * Rendering-only helpers registered with the JointJS paper:
 *
 *  - `hops` connector: draws a small arc where a wire CROSSES another wire
 *    without being connected. Rule (order-independent, unlike JointJS's
 *    jumpover): only horizontal segments hop, only over vertical segments,
 *    and only where the crossing is strictly inside both segments. A wire
 *    ending on another wire (T-junction) touches it at an endpoint, so it
 *    never hops.
 *
 *  - `polylineRatio` link anchor: places a junction at a ratio of the parent
 *    wire's straight-segment length (see core pointAtRatio), ignoring hops.
 */
import { connectors, dia, g, linkAnchors } from '@joint/core';
import type { Point } from '../../core/model/types';
import { pointAtRatio } from '../../core/schematic/wireGeometry';

export const HOP_RADIUS = 5;

/** The polyline a wire is drawn along: start, bends, end. */
export function wirePolyline(view: dia.LinkView): Point[] {
  return [view.sourcePoint, ...view.route, view.targetPoint].map((p) => ({ x: p.x, y: p.y }));
}

function hops(sourcePoint: g.Point, targetPoint: g.Point, route: g.Point[], _opt: unknown, linkView: dia.LinkView): string {
  const pts: Point[] = [sourcePoint, ...route, targetPoint];
  // ponytail: checks every other wire, O(wires² · segments); a spatial index if schematics get large.
  const verticals: [Point, Point][] = [];
  for (const link of linkView.paper?.model.getLinks() ?? []) {
    if (link === linkView.model || link.get('preview')) continue;
    const v = linkView.paper?.findViewByModel(link) as dia.LinkView | undefined;
    if (!v?.sourcePoint || !v.targetPoint) continue;
    const other = wirePolyline(v);
    for (let i = 1; i < other.length; i++) {
      const c = other[i - 1]!;
      const d = other[i]!;
      if (c.x === d.x && c.y !== d.y) verticals.push([c, d]);
    }
  }

  let path = `M ${pts[0]!.x} ${pts[0]!.y}`;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (a.y === b.y && a.x !== b.x) {
      const dir = Math.sign(b.x - a.x);
      const xs = verticals
        .filter(([c, d]) => strictlyBetween(c.x, a.x, b.x, 0) && strictlyBetween(a.y, c.y, d.y, 0))
        .map(([c]) => c.x)
        .sort((u, v) => (u - v) * dir);
      let pen = a.x; // where the drawn line has got to on this segment
      for (const x of xs) {
        // Shrink the hop near a bend or a neighbouring hop instead of dropping
        // it: an unmarked crossing would look like a connection.
        const r = Math.min(HOP_RADIUS, Math.abs(x - pen), Math.abs(b.x - x));
        if (r < 1) continue; // ponytail: crossings < 1 px apart share one hop
        // sweep 1 = clockwise on screen: going right, the arc bulges upward (and going left, sweep 0 does)
        path += ` L ${x - dir * r} ${a.y} A ${r} ${r} 0 0 ${dir > 0 ? 1 : 0} ${x + dir * r} ${a.y}`;
        pen = x + dir * r;
      }
    }
    path += ` L ${b.x} ${b.y}`;
  }
  return path;
}

/** v strictly inside (p, q) in either order, keeping `margin` from both ends. */
function strictlyBetween(v: number, p: number, q: number, margin: number): boolean {
  return v > Math.min(p, q) + margin && v < Math.max(p, q) - margin;
}

function polylineRatio(view: dia.LinkView, _magnet: SVGElement, _ref: unknown, opt: { ratio?: number }): g.Point {
  const p = pointAtRatio(wirePolyline(view), opt.ratio ?? 0.5);
  return new g.Point(p.x, p.y);
}

export const connectorNamespace = { ...connectors, hops };
export const linkAnchorNamespace = { ...linkAnchors, polylineRatio };
