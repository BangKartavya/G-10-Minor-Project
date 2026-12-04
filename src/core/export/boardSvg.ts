/**
 * The board as an SVG document, built from the design's geometry (not a
 * screenshot): millimetre units, one <g> per layer, so it can be opened in
 * Inkscape/Illustrator or a browser and each layer hidden or recoloured.
 *
 * Layers (bottom to top, as seen from above): board (Edge.Cuts), B.Cu,
 * F.Cu, pads, vias, drills, silkscreen. Parts entirely outside the board
 * (staging row) are left out; parts overlapping its edge are kept.
 */
import { footprintOf, padWorld, courtyardRect, overlapArea } from '../pcb/geometry';
import type { Design } from '../pcb/types';

const COLORS = { board: '#06182c', edge: '#d0d240', fCu: '#c83434', bCu: '#4d7fc4', pad: '#c8a64b', via: '#b8b8b8', drill: '#000000', silk: '#e8e8e8' };

const n = (v: number) => String(Math.round(v * 1e4) / 1e4);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

export function boardSvg(d: Design, title: string): string {
  const { board, rules, traces, vias } = d.pcb;
  const comps = new Map(d.schematic.components.map((c) => [c.id, c]));
  const boardRect = { x: 0, y: 0, w: board.width, h: board.height };
  const onBoard = d.pcb.placements.filter((p) => overlapArea(courtyardRect(p, footprintOf(comps.get(p.compId)!.kind)), boardRect) > 0);

  const track = (layer: 'top' | 'bottom') =>
    traces
      .filter((t) => t.layer === layer)
      .map((t) => `<polyline points="${t.points.map((p) => `${n(p.x)},${n(p.y)}`).join(' ')}"/>`)
      .join('');
  const pads: string[] = [];
  const drills: string[] = [];
  const silk: string[] = [];
  for (const p of onBoard) {
    const c = comps.get(p.compId)!;
    const fp = footprintOf(c.kind);
    for (const pad of fp.pads) {
      const at = padWorld(p, pad);
      const r = pad.dia / 2;
      pads.push(pad.num === '1' ? `<rect x="${n(at.x - r)}" y="${n(at.y - r)}" width="${n(2 * r)}" height="${n(2 * r)}"/>` : `<circle cx="${n(at.x)}" cy="${n(at.y)}" r="${n(r)}"/>`);
      drills.push(`<circle cx="${n(at.x)}" cy="${n(at.y)}" r="${n(pad.drill / 2)}"/>`);
    }
    const b = fp.body;
    const shape = b.shape === 'circle' ? `<circle r="${n(b.w / 2)}"/>` : `<rect x="${n(-b.w / 2)}" y="${n(-b.h / 2)}" width="${n(b.w)}" height="${n(b.h)}"/>`;
    silk.push(`<g transform="translate(${n(p.x)} ${n(p.y)}) rotate(${p.rot * 90})">${shape}</g>`);
    const top = courtyardRect(p, fp).y;
    silk.push(`<text x="${n(p.x)}" y="${n(top - 0.4)}" fill="${COLORS.silk}" stroke="none">${esc(c.ref)}</text>`);
  }
  for (const v of vias) drills.push(`<circle cx="${n(v.x)}" cy="${n(v.y)}" r="${n(rules.viaDrill / 2)}"/>`);

  const W = n(board.width);
  const H = n(board.height);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">`,
    `<title>${esc(title)}</title>`,
    `<g id="Edge.Cuts"><rect width="${W}" height="${H}" fill="${COLORS.board}" stroke="${COLORS.edge}" stroke-width="0.2"/></g>`,
    `<g id="B.Cu" fill="none" stroke="${COLORS.bCu}" stroke-width="${n(rules.traceWidth)}" stroke-linecap="round" stroke-linejoin="round">${track('bottom')}</g>`,
    `<g id="F.Cu" fill="none" stroke="${COLORS.fCu}" stroke-width="${n(rules.traceWidth)}" stroke-linecap="round" stroke-linejoin="round">${track('top')}</g>`,
    `<g id="Pads" fill="${COLORS.pad}">${pads.join('')}</g>`,
    `<g id="Vias" fill="${COLORS.via}">${vias.map((v) => `<circle cx="${n(v.x)}" cy="${n(v.y)}" r="${n(rules.viaDiameter / 2)}"/>`).join('')}</g>`,
    `<g id="Drills" fill="${COLORS.drill}">${drills.join('')}</g>`,
    `<g id="F.Silkscreen" fill="none" stroke="${COLORS.silk}" stroke-width="0.12" font-family="sans-serif" font-size="1.2" text-anchor="middle">${silk.join('')}</g>`,
    `</svg>`,
  ].join('\n');
}
