import { SYMBOL_LIST, type SymbolDef } from '../../core/model/symbols';
import type { ComponentKind } from '../../core/model/types';
import { COLORS, symbolSvg } from './shapes';

/** Component list: drag onto the canvas, or click then click the canvas. */
export function Palette({ onPick }: { onPick: (kind: ComponentKind) => void }) {
  return (
    <div className="palette">
      {SYMBOL_LIST.map((sym) => (
        <button
          key={sym.kind}
          className="palette-item"
          draggable
          onDragStart={(e) => e.dataTransfer.setData('application/x-sch-kind', sym.kind)}
          onClick={() => onPick(sym.kind)}
          title={`${sym.name} (Shift+${sym.hotkey})`}
        >
          <SymbolIcon sym={sym} />
          <span className="name">{sym.name}</span>
          <kbd>⇧{sym.hotkey}</kbd>
        </button>
      ))}
    </div>
  );
}

function SymbolIcon({ sym }: { sym: SymbolDef }) {
  const { stroke, fill, texts } = symbolSvg(sym);
  const pad = 4;
  return (
    <svg
      width={36}
      height={28}
      viewBox={`${-sym.width / 2 - pad} ${-sym.height / 2 - pad} ${sym.width + 2 * pad} ${sym.height + 2 * pad}`}
    >
      <path d={stroke} fill="none" stroke={COLORS.body} strokeWidth={2} strokeLinecap="round" />
      <path d={fill} fill={COLORS.body} />
      {texts.map((t, i) => (
        <text key={i} x={t.x} y={t.y} fontSize={t.size} fill={COLORS.body} textAnchor="middle">{t.text}</text>
      ))}
    </svg>
  );
}
