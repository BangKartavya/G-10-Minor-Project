import type { Schematic } from '../../core/model/types';
import { SAMPLES } from '../samples';
import { Thumbnail } from './Thumbnail';

/** Sample designs from /samples. Loading one replaces the sheet as a normal, undoable edit. */
export function SamplesPanel({ onLoad }: { onLoad: (s: Schematic) => void }) {
  return (
    <div className="samples">
      {SAMPLES.map((s) => (
        <div key={s.file} className="sample-card">
          <Thumbnail schematic={s.schematic} />
          <strong>{s.name}</strong>
          <p className="muted">{s.description}</p>
          <button onClick={() => onLoad(s.schematic)}>Load</button>
        </div>
      ))}
      <p className="muted small">Loading replaces the sheet. Ctrl+Z brings your work back.</p>
    </div>
  );
}
