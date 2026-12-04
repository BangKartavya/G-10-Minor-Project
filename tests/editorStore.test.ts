import { beforeEach, describe, expect, it } from 'vitest';
import { setFrozen } from '../src/core/pcb/edit';
import { defaultPcb } from '../src/core/pcb/types';
import { addComponent, deleteItems } from '../src/core/schematic/edit';
import { emptySchematic } from '../src/core/model/types';
import { editor } from '../src/state/editor';
import { initHistory } from '../src/state/history';

beforeEach(() => editor.set({ doc: initHistory({ schematic: emptySchematic(), pcb: defaultPcb() }), pcbSelection: [] }));

describe('editor store: one design, one history', () => {
  it('a schematic edit gives the new part a placement in the same undo step', () => {
    editor.edit((s) => addComponent(s, 'r', 'resistor', { x: 0, y: 0 }));
    expect(editor.get().doc.present.pcb.placements.map((p) => p.compId)).toEqual(['r']);
    editor.undo();
    expect(editor.get().doc.present.pcb.placements).toEqual([]); // both sides undone together
  });

  it('ground symbols get no placement', () => {
    editor.edit((s) => addComponent(s, 'g', 'ground', { x: 0, y: 0 }));
    expect(editor.get().doc.present.pcb.placements).toEqual([]);
  });

  it('deleting a part removes its placement and drops it from the PCB selection', () => {
    editor.edit((s) => addComponent(s, 'r', 'resistor', { x: 0, y: 0 }));
    editor.set({ pcbSelection: ['r'] });
    editor.edit((s) => deleteItems(s, new Set(['r']), new Set(), () => ({ x: 0, y: 0 })));
    expect(editor.get().doc.present.pcb.placements).toEqual([]);
    expect(editor.get().pcbSelection).toEqual([]);
  });

  it('PCB edits share the same undo history', () => {
    editor.edit((s) => addComponent(s, 'r', 'resistor', { x: 0, y: 0 }));
    editor.editDesign((d) => setFrozen(d, new Set(['r']), true));
    expect(editor.get().doc.present.pcb.placements[0]!.frozen).toBe(true);
    editor.undo();
    expect(editor.get().doc.present.pcb.placements[0]!.frozen).toBe(false);
    editor.redo();
    expect(editor.get().doc.present.pcb.placements[0]!.frozen).toBe(true);
  });
});
