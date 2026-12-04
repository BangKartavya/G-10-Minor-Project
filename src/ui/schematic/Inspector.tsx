import { useState } from 'react';
import { SYMBOLS } from '../../core/model/symbols';
import { updateComponent } from '../../core/schematic/edit';
import type { SchComponent } from '../../core/model/types';
import { editor, useEditor } from '../../state/editor';

/** Properties of the selected item. Ref and value are edited here (E focuses Value). */
export function Inspector({ onDelete }: { onDelete: () => void }) {
  const selection = useEditor((s) => s.selection);
  const comp = useEditor((s) =>
    s.selection?.type === 'component' ? s.doc.present.schematic.components.find((c) => c.id === s.selection?.id) : undefined,
  );

  return (
    <div>
      {!selection && <p className="muted">Nothing selected.</p>}
      {/* key: reset the form fields when another component (or a new version of it) is selected */}
      {comp && <ComponentForm key={`${comp.id}:${comp.ref}:${comp.value}`} comp={comp} />}
      {selection?.type === 'wire' && <p>Wire. Drag a segment to move it.</p>}
      {selection && (
        <button className="danger" onClick={onDelete}>Delete</button>
      )}
    </div>
  );
}

function ComponentForm({ comp }: { comp: SchComponent }) {
  const [ref, setRef] = useState(comp.ref);
  const [value, setValue] = useState(comp.value);
  const save = () => {
    const r = ref.trim();
    const v = value.trim();
    if (!r) return setRef(comp.ref); // empty designator not allowed: revert
    if (r !== comp.ref || v !== comp.value) editor.edit((s) => updateComponent(s, comp.id, { ref: r, value: v }));
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
    if (e.key === 'Escape') {
      setRef(comp.ref);
      setValue(comp.value);
      e.currentTarget.blur();
    }
  };
  return (
    <div className="form">
      <label>Type<span>{SYMBOLS[comp.kind].name}</span></label>
      <label>
        Reference
        <input value={ref} onChange={(e) => setRef(e.target.value)} onBlur={save} onKeyDown={onKey} />
      </label>
      <label>
        Value
        <input id="inspector-value" value={value} onChange={(e) => setValue(e.target.value)} onBlur={save} onKeyDown={onKey} />
      </label>
      <label>Rotation<span>{comp.rot * 90}°</span></label>
    </div>
  );
}
