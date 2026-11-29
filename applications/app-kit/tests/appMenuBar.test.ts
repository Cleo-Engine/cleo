import { describe, it, expect } from 'vitest';
import { expandMore, isSelectable, moreRowCount, nextSelectable, rowsAtLevel, tidyMenu, type MenuEntry } from '../src/ui/MenuList';

// The shared menu's keyboard walk (ui/MenuList.tsx), which the menu bar and right-click menus both use: which rows
// the arrow keys land on.

const item = (label: string, disabled = false): MenuEntry => ({ kind: 'item', label, disabled, onSelect: () => {} });
const sep: MenuEntry = { kind: 'separator' };

describe('the menu bar walk', () => {
  const items: MenuEntry[] = [item('Save'), item('Save All', true), sep, item('New Scene'), { kind: 'submenu', label: 'Publish', items: [item('Web')] }];

  it('lands only on rows that can be chosen', () => {
    expect(items.map(isSelectable)).toEqual([true, false, false, true, true]);
  });

  it('walks down and up past separators and disabled rows, wrapping round', () => {
    expect(nextSelectable(items, -1, 1)).toBe(0);
    expect(nextSelectable(items, 0, 1)).toBe(3);
    expect(nextSelectable(items, 3, 1)).toBe(4);
    expect(nextSelectable(items, 4, 1)).toBe(0);
    expect(nextSelectable(items, -1, -1)).toBe(4);
    expect(nextSelectable(items, 3, -1)).toBe(0);
  });

  it('finds nothing in a menu with nothing to choose', () => {
    expect(nextSelectable([], -1, 1)).toBe(-1);
    expect(nextSelectable([sep, item('Undo', true)], -1, 1)).toBe(-1);
  });
});

describe('a menu built from rules', () => {
  const labels = (items: MenuEntry[]) => items.map(e => (e.kind === 'separator' ? '-' : String(e.label)));

  it('keeps no separator first, last or doubled where its neighbours dropped out', () => {
    expect(labels(tidyMenu([sep, item('Rename'), sep, sep, item('Delete'), sep]))).toEqual(['Rename', '-', 'Delete']);
  });

  it('drops a submenu left with nothing in it, and tidies the ones it keeps', () => {
    const menu: MenuEntry[] = [
      { kind: 'submenu', label: 'Add', items: [sep] },
      { kind: 'submenu', label: 'Select', items: [sep, item('Children'), sep] },
    ];
    const out = tidyMenu(menu);
    expect(labels(out)).toEqual(['Select']);
    expect(labels((out[0] as Extract<MenuEntry, { kind: 'submenu' }>).items)).toEqual(['Children']);
  });
});

describe('submenus to any depth', () => {
  const add: MenuEntry = { kind: 'submenu', label: 'Add child', items: [
    { kind: 'submenu', label: 'Lights', items: [item('Point'), item('Spot')] },
    { kind: 'submenu', label: 'Audio', disabled: true, items: [item('Sound')] },
  ] };
  const menu: MenuEntry[] = [item('Rename'), add]

  it('finds the rows each open level shows', () => {
    const label = (rows: MenuEntry[] | null) => rows?.map(e => (e.kind === 'separator' ? '-' : String(e.label)))
    expect(label(rowsAtLevel(menu, [{ active: 1 }], 1))).toEqual(['Lights', 'Audio'])
    expect(label(rowsAtLevel(menu, [{ active: 1 }, { active: 0 }], 2))).toEqual(['Point', 'Spot'])
  })

  it('opens nothing under a row that is not a submenu, or one that is off', () => {
    expect(rowsAtLevel(menu, [{ active: 0 }], 1)).toBeNull()
    expect(rowsAtLevel(menu, [{ active: 1 }, { active: 1 }], 2)).toBeNull()
  })
})

describe('a short menu with More options', () => {
  const rest: MenuEntry[] = [item('Cut'), sep, item('Select children'), { kind: 'submenu', label: 'Add child', items: [item('Light')] }];
  const menu: MenuEntry[] = [item('Rename'), item('Delete'), sep, { kind: 'more', items: rest }];

  it('is one row that can be chosen, counting the rows it holds', () => {
    expect(isSelectable(menu[3])).toBe(true);
    expect(nextSelectable(menu, 1, 1)).toBe(3);
    expect(moreRowCount(rest)).toBe(3);
  });

  it('shows its rows in its place once chosen, after a separator that tidies into the one above it', () => {
    expect(expandMore(menu, false)).toEqual(menu);
    const open = tidyMenu(expandMore(menu, true));
    expect(open.map(e => (e.kind === 'separator' ? '-' : e.kind === 'more' ? 'more' : e.label))).toEqual(
      ['Rename', 'Delete', '-', 'Cut', '-', 'Select children', 'Add child']);
    // The first row that came in its place, found from the row before it.
    expect(nextSelectable(open, 3 - 1, 1)).toBe(3);
  });

  it('is dropped when every row it holds is', () => {
    const rename = item('Rename');
    expect(tidyMenu([rename, { kind: 'more', items: [sep] }])).toEqual([rename]);
  });
});
