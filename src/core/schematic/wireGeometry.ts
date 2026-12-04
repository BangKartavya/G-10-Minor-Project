/** Geometry helpers for drawing orthogonal (KiCad-style) wires. */
import type { Point } from '../model/types';

/**
 * Corner needed to go from `from` to `to` with one horizontal then one
 * vertical segment, or null if they already share an x or y.
 */
export function lCorner(from: Point, to: Point): Point | null {
  return from.x !== to.x && from.y !== to.y ? { x: to.x, y: from.y } : null;
}

/**
 * Make every segment of start -> vertices -> end horizontal or vertical by
 * inserting L-corners where needed (used after a part is moved, like KiCad's
 * drag), then clean up. Returns the new interior vertices.
 */
export function orthogonalize(start: Point, vertices: Point[], end: Point): Point[] {
  const out: Point[] = [];
  let prev = start;
  for (const p of [...vertices, end]) {
    const corner = lCorner(prev, p);
    if (corner) out.push(corner);
    out.push(p);
    prev = p;
  }
  out.pop(); // that was `end` itself
  return simplifyVertices(start, out, end);
}

/**
 * Snap only what the user just moved. After a segment drag, a coordinate that
 * already existed on the wire (old bends or the two ends) is kept exactly, so
 * untouched bends never jump and stay lined up with off-grid pins/junctions;
 * new coordinates (the dragged segment's) are snapped to the grid.
 */
export function snapMovedCoords(before: readonly Point[], after: readonly Point[], snap: (v: number) => number): Point[] {
  const xs = new Set(before.map((p) => p.x));
  const ys = new Set(before.map((p) => p.y));
  return after.map((p) => ({ x: xs.has(p.x) ? p.x : snap(p.x), y: ys.has(p.y) ? p.y : snap(p.y) }));
}

const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

export function polylineLength(pts: readonly Point[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1]!, pts[i]!);
  return len;
}

/**
 * Point at `ratio` (0..1) of the way along a polyline. Junctions are stored
 * this way, measured on the wire's straight segments (not on the drawn path
 * with its hop arcs), so a junction never drifts when hops appear.
 */
export function pointAtRatio(pts: readonly Point[], ratio: number): Point {
  const first = pts[0];
  if (!first) throw new Error('empty polyline');
  let left = Math.min(1, Math.max(0, ratio)) * polylineLength(pts);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const d = dist(a, b);
    if (left <= d && d > 0) return { x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d };
    left -= d;
  }
  return pts[pts.length - 1]!;
}

/** Ratio (0..1) along the polyline of the point closest to p. Inverse of pointAtRatio. */
export function closestRatio(pts: readonly Point[], p: Point): number {
  const total = polylineLength(pts);
  if (total === 0) return 0;
  let best = Infinity;
  let bestLen = 0;
  let walked = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const d = dist(a, b);
    // Project p onto segment ab, clamped to the segment.
    const t = d === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (d * d)));
    const q = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    const e = dist(p, q);
    if (e < best) {
      best = e;
      bestLen = walked + t * d;
    }
    walked += d;
  }
  return bestLen / total;
}

/**
 * Clean the bend points of a wire running start -> vertices -> end:
 * drops repeated points and middle points of straight runs (three points
 * on one horizontal or vertical line). Returns only the interior vertices.
 */
export function simplifyVertices(start: Point, vertices: Point[], end: Point): Point[] {
  const pts: Point[] = [];
  const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
  // b is redundant if a, b, c lie on one horizontal or vertical line (this also
  // removes back-tracking like A -> B -> A, which would just overlap itself).
  const straight = (a: Point, b: Point, c: Point) => (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
  for (const p of [start, ...vertices, end]) {
    pts.push(p);
    for (;;) {
      const n = pts.length;
      if (n >= 2 && same(pts[n - 2]!, pts[n - 1]!)) pts.splice(n - 1, 1);
      else if (n >= 3 && straight(pts[n - 3]!, pts[n - 2]!, pts[n - 1]!)) pts.splice(n - 2, 1);
      else break;
    }
  }
  // Start and end are fixed by what the wire is attached to; return the bends only.
  return pts.length >= 2 ? pts.slice(1, -1) : [];
}
