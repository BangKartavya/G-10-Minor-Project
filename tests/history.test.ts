import { describe, expect, it } from 'vitest';
import { HISTORY_LIMIT, commit, initHistory, redo, undo } from '../src/state/history';

describe('undo/redo history', () => {
  it('undoes and redoes in order', () => {
    let h = initHistory('a');
    h = commit(h, 'b');
    h = commit(h, 'c');
    h = undo(h);
    expect(h.present).toBe('b');
    h = undo(h);
    expect(h.present).toBe('a');
    expect(undo(h)).toBe(h); // nothing left to undo
    h = redo(redo(h));
    expect(h.present).toBe('c');
    expect(redo(h)).toBe(h);
  });

  it('a new edit after undo discards the redo branch', () => {
    let h = commit(commit(initHistory(1), 2), 3);
    h = commit(undo(h), 9);
    expect(h.future).toEqual([]);
    expect(undo(h).present).toBe(2);
  });

  it('ignores no-op edits (same object)', () => {
    const h = initHistory({ n: 1 });
    expect(commit(h, h.present)).toBe(h);
  });

  it('keeps at most HISTORY_LIMIT undo steps', () => {
    let h = initHistory(0);
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) h = commit(h, i);
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    expect(h.past[0]).toBe(20);
  });
});
