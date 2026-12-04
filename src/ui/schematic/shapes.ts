/**
 * JointJS shape definitions generated from the symbol DATA in core/model.
 * One element type per component kind ("sch.resistor", ...) plus "sch.Wire".
 */
import { dia, shapes } from '@joint/core';
import { SYMBOL_LIST, type Primitive, type SymbolDef } from '../../core/model/symbols';

/** KiCad-like default schematic colours. */
export const COLORS = {
  background: '#F5F4EF',
  grid: '#9a9a9a',
  body: '#840000',
  wire: '#008400',
  text: '#006464',
  selection: '#1e6fff',
  mark: '#e0301e',
  preview: '#3a8a3a',
} as const;

/** Stroked outline + filled dots + texts of a symbol, in centre-origin coords. */
export function symbolSvg(sym: SymbolDef): { stroke: string; fill: string; texts: Extract<Primitive, { type: 'text' }>[] } {
  const stroke: string[] = [];
  const fill: string[] = [];
  const texts: Extract<Primitive, { type: 'text' }>[] = [];
  const circle = (cx: number, cy: number, r: number) =>
    `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
  for (const p of sym.primitives) {
    switch (p.type) {
      case 'line':
        stroke.push(`M ${p.x1} ${p.y1} L ${p.x2} ${p.y2}`);
        break;
      case 'polyline':
        stroke.push(p.points.map((q, i) => `${i ? 'L' : 'M'} ${q.x} ${q.y}`).join(' '));
        break;
      case 'circle':
        (p.fill ? fill : stroke).push(circle(p.cx, p.cy, p.r));
        break;
      case 'arc': {
        const sx = p.cx + p.r * Math.cos(p.start);
        const sy = p.cy + p.r * Math.sin(p.start);
        const ex = p.cx + p.r * Math.cos(p.end);
        const ey = p.cy + p.r * Math.sin(p.end);
        const large = Math.abs(p.end - p.start) > Math.PI ? 1 : 0;
        const sweep = p.end > p.start ? 1 : 0; // SVG sweep 1 = increasing angle in y-down coords
        stroke.push(`M ${r2(sx)} ${r2(sy)} A ${p.r} ${p.r} 0 ${large} ${sweep} ${r2(ex)} ${r2(ey)}`);
        break;
      }
      case 'text':
        texts.push(p);
        break;
    }
  }
  return { stroke: stroke.join(' '), fill: fill.join(' '), texts };
}

const r2 = (v: number) => Math.round(v * 100) / 100;

function defineSymbol(sym: SymbolDef) {
  const { stroke, fill, texts } = symbolSvg(sym);
  return dia.Element.define(
    `sch.${sym.kind}`,
    {
      size: { width: sym.width, height: sym.height },
      attrs: {
        hit: { width: 'calc(w)', height: 'calc(h)', fill: 'transparent' }, // makes the whole box clickable
        outline: { d: stroke, fill: 'none', stroke: COLORS.body, strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
        dots: { d: fill, fill: COLORS.body },
        ref: { fill: COLORS.text, fontSize: 11, fontFamily: 'monospace', textAnchor: 'middle' },
        value: { fill: COLORS.text, fontSize: 11, fontFamily: 'monospace', textAnchor: 'middle' },
      },
      ports: {
        groups: {
          pin: {
            position: { name: 'absolute' },
            markup: [{ tagName: 'circle', selector: 'pinHit' }],
            attrs: { pinHit: { r: 5, fill: 'transparent', cursor: 'crosshair' } },
          },
        },
      },
    },
    {
      markup: [
        { tagName: 'rect', selector: 'hit' },
        {
          tagName: 'g',
          attributes: { transform: `translate(${sym.width / 2}, ${sym.height / 2})` },
          children: [
            { tagName: 'path', selector: 'outline' },
            { tagName: 'path', selector: 'dots' },
            ...texts.map((t) => ({
              tagName: 'text',
              textContent: t.text,
              attributes: { x: t.x, y: t.y, 'font-size': t.size, fill: COLORS.body, 'text-anchor': 'middle' },
            })),
          ],
        },
        { tagName: 'text', selector: 'ref' },
        { tagName: 'text', selector: 'value' },
      ],
    },
  );
}

const Wire = dia.Link.define(
  'sch.Wire',
  {
    attrs: {
      wrapper: { connection: true, stroke: 'transparent', strokeWidth: 10, fill: 'none' }, // wide click target
      line: { connection: true, stroke: COLORS.wire, strokeWidth: 2, fill: 'none', strokeLinejoin: 'round' },
    },
  },
  {
    markup: [
      { tagName: 'path', selector: 'wrapper' },
      { tagName: 'path', selector: 'line' },
    ],
  },
);

type ElementClass = ReturnType<typeof defineSymbol>;
const symbolShapes: Record<string, ElementClass> = {};
for (const sym of SYMBOL_LIST) symbolShapes[sym.kind] = defineSymbol(sym);

/** Namespace passed to Graph/Paper so JointJS can find our types by name. */
export const cellNamespace = { ...shapes, sch: { ...symbolShapes, Wire } };
export { Wire };
export const SymbolShape = (kind: string): ElementClass => {
  const cls = symbolShapes[kind];
  if (!cls) throw new Error(`no shape for ${kind}`);
  return cls;
};
