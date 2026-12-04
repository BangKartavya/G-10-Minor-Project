import { describe, expect, it } from 'vitest';
import { newProject, serializeProject } from '../src/core/io/project';
import {
  deleteProject,
  getLastOpened,
  listNames,
  listProjects,
  loadProject,
  saveProject,
  setLastOpened,
  StorageFullError,
  uniqueName,
  type KV,
} from '../src/state/persistence';

/** In-memory stand-in for localStorage. `quota` makes setItem fail like a full browser store. */
class FakeStorage implements KV {
  readonly data = new Map<string, string>();
  quota = Infinity;
  get length() {
    return this.data.size;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (v.length > this.quota) {
      const e = new Error('The quota has been exceeded.');
      e.name = 'QuotaExceededError';
      throw e;
    }
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const NOW = '2026-11-17T12:00:00.000Z';
const proj = (id: string, name: string, modified: string) => ({ ...newProject(id, name, modified), meta: { ...newProject(id, name, modified).meta, modified } });

describe('browser storage', () => {
  it('saves, lists newest first, loads and deletes', () => {
    const kv = new FakeStorage();
    saveProject(kv, proj('a', 'Old', '2026-11-01T00:00:00.000Z'));
    saveProject(kv, proj('b', 'New', '2026-11-10T00:00:00.000Z'));
    expect(listProjects(kv, NOW).entries.map((e) => e.meta.name)).toEqual(['New', 'Old']);
    const r = loadProject(kv, 'a', NOW);
    expect('project' in r && r.project.meta.name).toBe('Old');
    deleteProject(kv, 'a');
    expect(listProjects(kv, NOW).entries.map((e) => e.meta.id)).toEqual(['b']);
    expect(loadProject(kv, 'a', NOW)).toEqual({ error: 'That project no longer exists.' });
  });

  it('remembers the last opened project', () => {
    const kv = new FakeStorage();
    expect(getLastOpened(kv)).toBeNull();
    setLastOpened(kv, 'b');
    expect(getLastOpened(kv)).toBe('b');
  });

  it('sets a damaged entry aside instead of crashing, and keeps its text', () => {
    const kv = new FakeStorage();
    saveProject(kv, proj('good', 'Good', NOW));
    kv.setItem('pcbstudio:project:bad', '{ this is not json');
    const { entries, errors } = listProjects(kv, NOW);
    expect(entries.map((e) => e.meta.id)).toEqual(['good']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/set aside .*not valid JSON/);
    expect(kv.getItem('pcbstudio:project:bad')).toBeNull(); // no longer listed...
    expect(kv.getItem(`pcbstudio:corrupt:bad:${NOW}`)).toBe('{ this is not json'); // ...but not lost
  });

  it('leaves a project from a NEWER app version untouched (switching git branches must not lose it)', () => {
    const kv = new FakeStorage();
    const future = JSON.stringify({ format: 'pcb-studio', schemaVersion: 99, meta: { name: 'From M9' } });
    kv.setItem('pcbstudio:project:future', future);
    const { entries, errors } = listProjects(kv, NOW);
    expect(entries).toEqual([]);
    expect(errors[0]).toMatch(/"From M9" was saved by a newer version .* not been changed/);
    expect(kv.getItem('pcbstudio:project:future')).toBe(future); // still there, unmodified
    expect([...kv.data.keys()].some((k) => k.includes('corrupt'))).toBe(false);
    expect(listNames(kv)).toEqual(['From M9']); // new projects won't take its name
  });

  it('stores compact JSON (half the size of the pretty export)', () => {
    const kv = new FakeStorage();
    const p = proj('a', 'A', NOW);
    saveProject(kv, p);
    expect(kv.getItem('pcbstudio:project:a')).toBe(JSON.stringify(p));
  });

  it('uses the storage key as the project id, whatever the file says', () => {
    const kv = new FakeStorage();
    kv.setItem('pcbstudio:project:real', serializeProject(proj('other', 'X', NOW)));
    const r = loadProject(kv, 'real', NOW);
    expect('project' in r && r.project.meta.id).toBe('real');
  });

  it('reports a full storage clearly', () => {
    const kv = new FakeStorage();
    kv.quota = 10;
    expect(() => saveProject(kv, proj('a', 'A', NOW))).toThrow(StorageFullError);
  });

  it('picks unused names', () => {
    expect(uniqueName('Untitled', [])).toBe('Untitled');
    expect(uniqueName('Untitled', ['Untitled', 'Untitled 2'])).toBe('Untitled 3');
  });
});
