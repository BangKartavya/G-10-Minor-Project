import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasUnexportedChanges, newProject, serializeProject } from '../src/core/io/project';
import { addComponent } from '../src/core/schematic/edit';
import { editor } from '../src/state/editor';
import { listProjects, projectKey, saveProject, setLastOpened, type KV } from '../src/state/persistence';
import { AUTOSAVE_DELAY_MS, memoryStorage, session } from '../src/state/session';

let kv: KV;
const stored = (id: string) => JSON.parse(kv.getItem(projectKey(id))!);
const addResistor = () => editor.edit((s) => addComponent(s, crypto.randomUUID(), 'resistor', { x: 0, y: 0 }));
const openId = () => editor.get().project.id;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-17T10:00:00.000Z'));
  kv = memoryStorage();
});
afterEach(() => {
  session.dispose();
  vi.useRealTimers();
});

describe('session', () => {
  it('first start creates and opens "Untitled"', () => {
    session.init(kv);
    expect(editor.get().project.name).toBe('Untitled');
    expect(listProjects(kv, '').entries).toHaveLength(1);
  });

  it('reopens the last opened project', () => {
    const p = newProject('p1', 'Mine', '2026-11-01T00:00:00.000Z');
    saveProject(kv, p);
    setLastOpened(kv, 'p1');
    session.init(kv);
    expect(openId()).toBe('p1');
  });

  it('autosaves an edit after the delay and marks it changed (not exported)', () => {
    session.init(kv);
    addResistor();
    expect(stored(openId()).schematic.components).toHaveLength(0); // not yet
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(stored(openId()).schematic.components).toHaveLength(1);
    expect(hasUnexportedChanges({ meta: editor.get().project, schematic: editor.get().doc.present.schematic })).toBe(true);
  });

  it('a grid-snap change is saved but is not a design change', () => {
    session.init(kv);
    const before = editor.get().project.modified;
    vi.setSystemTime(new Date('2026-11-17T11:00:00.000Z'));
    editor.set({ snap: 5 });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(stored(openId()).settings.snap).toBe(5);
    expect(editor.get().project.modified).toBe(before);
  });

  it('switching projects first saves the pending edit of the one being left', () => {
    session.init(kv);
    const first = openId();
    addResistor(); // pending, timer not fired
    session.create();
    expect(stored(first).schematic.components).toHaveLength(1);
    expect(editor.get().project.name).toBe('Untitled 2');
  });

  it('opening a project is not an edit (no bump, fresh undo history)', () => {
    session.init(kv);
    saveProject(kv, { ...newProject('other', 'Other', '2026-11-01T00:00:00.000Z'), meta: { ...newProject('other', 'Other', '2026-11-01T00:00:00.000Z').meta, exportedAt: '2026-11-01T00:00:00.000Z' } });
    session.open('other');
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(editor.get().project.modified).toBe('2026-11-01T00:00:00.000Z');
    expect(editor.get().doc.past).toHaveLength(0);
  });

  it('import creates a new, already-exported project with a unique name', () => {
    session.init(kv);
    const first = openId();
    session.importText(serializeProject(newProject('x', 'Untitled', '2026-01-01T00:00:00.000Z')));
    expect(openId()).not.toBe(first);
    expect(editor.get().project.name).toBe('Untitled 2');
    expect(editor.get().project.exportedAt).toBe(editor.get().project.modified);
  });

  it('a bad import leaves the open project alone and explains why', () => {
    session.init(kv);
    const first = openId();
    session.importText('{ nope');
    expect(openId()).toBe(first);
    expect(editor.get().notice).toMatch(/Import failed: The file is not valid JSON/);
  });

  it('deleting the open project opens the next one (or a new one)', () => {
    session.init(kv);
    const first = openId();
    session.create();
    const second = openId();
    session.remove(second);
    expect(openId()).toBe(first);
    session.remove(first);
    expect(editor.get().project.name).toBe('Untitled');
    expect(listProjects(kv, '').entries).toHaveLength(1);
  });

  describe('another tab changes the open project', () => {
    it('shows their version', () => {
      session.init(kv);
      const id = openId();
      const theirs = { ...newProject(id, 'Untitled', '2026-11-17T10:00:00.000Z'), schematic: addComponent({ components: [], wires: [] }, 'r', 'resistor', { x: 0, y: 0 }) };
      session.onExternalChange(projectKey(id), serializeProject(theirs));
      expect(editor.get().doc.present.schematic.components.map((c) => c.id)).toEqual(['r']);
      expect(editor.get().notice).toMatch(/changed in another tab/);
    });

    it('keeps this tab\'s unsaved edits as a conflict copy', () => {
      session.init(kv);
      const id = openId();
      addResistor(); // unsaved here
      session.onExternalChange(projectKey(id), serializeProject(newProject(id, 'Untitled', '2026-11-17T10:00:00.000Z')));
      const copy = listProjects(kv, '').entries.find((e) => e.meta.name === 'Untitled (conflict copy)');
      expect(copy?.project.schematic.components).toHaveLength(1);
      expect(editor.get().doc.present.schematic.components).toHaveLength(0); // theirs on screen
      expect(editor.get().notice).toMatch(/conflict copy/);
    });

    it('ignores changes to other projects', () => {
      session.init(kv);
      const before = editor.get().doc;
      session.onExternalChange(projectKey('someone-else'), '{}');
      expect(editor.get().doc).toBe(before);
    });
  });
});
