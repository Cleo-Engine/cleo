import { describe, expect, it } from 'vitest';
import { closeTab, draftName, emptyTabs, focusTab, keepExisting, markEdited, readTabs } from '../src/core/docTabs';

// A Creator mode's open projects as tabs: which are open, in what order, which one is shown, and which drafts were
// changed since they were made.

describe('document tabs', () => {
  it('opens a project in a new tab right after the one shown, or shows its tab when it is open', () => {
    let t = focusTab(emptyTabs(), 'grass');
    t = focusTab(t, 'tree');
    expect(t).toMatchObject({ open: ['grass', 'tree'], active: 'tree' });
    t = focusTab(t, 'grass');
    t = focusTab(t, 'bush');
    expect(t).toMatchObject({ open: ['grass', 'bush', 'tree'], active: 'bush' });
    expect(focusTab(t, 'tree')).toMatchObject({ open: ['grass', 'bush', 'tree'], active: 'tree' });
  });

  it('closing the tab shown shows its right-hand neighbour, else its left; the last leaves none', () => {
    const t = { open: ['a', 'b', 'c'], active: 'b', edited: ['b', 'c'] };
    expect(closeTab(t, 'b')).toEqual({ open: ['a', 'c'], active: 'c', edited: ['c'] });
    expect(closeTab({ ...t, active: 'c' }, 'c')).toMatchObject({ open: ['a', 'b'], active: 'b' });
    expect(closeTab({ ...t, active: 'a' }, 'c')).toMatchObject({ active: 'a' });
    expect(closeTab({ open: ['a'], active: 'a', edited: [] }, 'a')).toEqual({ open: [], active: null, edited: [] });
    expect(closeTab(t, 'nope')).toBe(t);
  });

  it('marks drafts edited, drops tabs whose projects are gone, and reads back only what makes sense', () => {
    let t = focusTab(focusTab(emptyTabs(), 'a'), 'b');
    t = markEdited(t, 'a');
    expect(t.edited).toEqual(['a']);
    expect(markEdited(t, 'a')).toBe(t);
    expect(markEdited(t, 'x').edited).toEqual(['a']);
    expect(markEdited(t, 'a', false).edited).toEqual([]);
    expect(keepExisting(t, id => id !== 'b')).toEqual({ open: ['a'], active: 'a', edited: ['a'] });
    expect(readTabs({ open: ['a', 'a', 7, 'b'], active: 'zz', edited: ['b', 'q'] })).toEqual({ open: ['a', 'b'], active: 'a', edited: ['b'] });
    expect(readTabs({ open: [] })).toBeNull();
    expect(readTabs('junk')).toBeNull();
  });

  it('names a new draft after its start, unique among the projects', () => {
    expect(draftName('Oak', ['Grass'])).toBe('Oak');
    expect(draftName('Oak', ['oak', 'Oak 2'])).toBe('Oak 3');
    expect(draftName('  ', [])).toBe('Untitled');
  });
});
