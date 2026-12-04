import { memo } from 'react';
import { SYMBOLS } from '../../core/model/symbols';
import type { Schematic } from '../../core/model/types';
import { componentBounds } from '../../core/schematic/edit';
import { wirePoints } from '../../core/schematic/geometry';
import { COLORS, symbolSvg } from './shapes';

/**
 * Small static SVG preview of a schematic, drawn straight from the model (no
 * JointJS). Memoised: sample schematics never change, so it renders once.
 */
export const Thumbnail = memo(function Thumbnail({ schematic, width = 180, height = 110 }: { schematic: Schematic; width?: number; height?: number }) {
  const pts = [
    ...schematic.components.flatMap((c) => {
      const b = componentBounds(c);
      return [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y + b.height }];
    }),
    ...schematic.wires.flatMap((w) => wirePoints(schematic, w.id)),
  ];
  // Fit the drawing itself (an empty sheet gets a small default box).
  const xs = pts.length ? pts.map((p) => p.x) : [0, 100];
  const ys = pts.length ? pts.map((p) => p.y) : [0, 100];
  const pad = 15;
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const w = Math.max(...xs) - minX + pad;
  const h = Math.max(...ys) - minY + pad;

  return (
    <svg width={width} height={height} viewBox={`${minX} ${minY} ${w} ${h}`} className="thumb" role="img" aria-label="Schematic preview">
      {schematic.wires.map((wire) => (
        <polyline key={wire.id} points={wirePoints(schematic, wire.id).map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={COLORS.wire} strokeWidth={2.5} />
      ))}
      {schematic.components.map((c) => {
        const { stroke, fill } = symbolSvg(SYMBOLS[c.kind]);
        return (
          <g key={c.id} transform={`translate(${c.x} ${c.y}) rotate(${c.rot * 90})`}>
            <path d={stroke} fill="none" stroke={COLORS.body} strokeWidth={2} />
            <path d={fill} fill={COLORS.body} />
          </g>
        );
      })}
    </svg>
  );
});
