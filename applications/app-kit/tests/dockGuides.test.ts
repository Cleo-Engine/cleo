import { describe, expect, it } from 'vitest';
import {
  GUIDE_SIZE, ROOT_SHARE, addPanelAtRootEdge, compassFor, compassFits, dockTo, guideButtons, hitGuide, previewRect, rootLayout, rootTargets,
  sameTarget, type CompassGroup, type DockTarget, type Rect,
} from '../src/layout/dockGuidesModel';

// The docking guides' geometry and their one action (layout/dockGuidesModel.ts): the workspace's four edge guides, the
// compass on the group under the pointer, what a hovered guide previews, and what a drop on it moves where.

const root: Rect = { left: 0, top: 0, width: 1000, height: 600 };
const groupRect: Rect = { left: 600, top: 100, width: 300, height: 400 };
const compass = (over: Partial<CompassGroup> = {}): CompassGroup => ({ id: 'g2', rect: groupRect, center: true, edges: true, ...over });
const centreOf = (r: Rect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

describe('guide layout', () => {
  it('puts one guide at the middle of each edge of the workspace', () => {
    const buttons = guideButtons(root, null);
    expect(buttons.map(b => b.target)).toEqual([
      { kind: 'root', side: 'left' }, { kind: 'root', side: 'right' }, { kind: 'root', side: 'top' }, { kind: 'root', side: 'bottom' },
    ]);
    const [left, right, top, bottom] = buttons.map(b => centreOf(b.rect));
    expect(left.y).toBe(300);
    expect(right.y).toBe(300);
    expect(top.x).toBe(500);
    expect(bottom.x).toBe(500);
    expect(left.x).toBeLessThan(GUIDE_SIZE * 2);
    expect(right.x).toBeGreaterThan(1000 - GUIDE_SIZE * 2);
    for (const b of buttons) {
      expect(b.rect.left).toBeGreaterThanOrEqual(0);
      expect(b.rect.top + b.rect.height).toBeLessThanOrEqual(600);
    }
  });

  it('draws a compass of five on the group, centred on it, its arms on their sides', () => {
    const buttons = guideButtons(root, compass()).filter(b => b.target.kind === 'group');
    const at = new Map(buttons.map(b => [(b.target as { position: string }).position, centreOf(b.rect)]));
    expect([...at.keys()].sort()).toEqual(['bottom', 'center', 'left', 'right', 'top']);
    expect(at.get('center')).toEqual({ x: 750, y: 300 });
    expect(at.get('left')!.x).toBeLessThan(750);
    expect(at.get('right')!.x).toBeGreaterThan(750);
    expect(at.get('top')!.y).toBeLessThan(300);
    expect(at.get('bottom')!.y).toBeGreaterThan(300);
  });

  it('leaves out the centre for a group that takes no tabs, and the compass for one too small to hold it', () => {
    const noCentre = guideButtons(root, compass({ center: false })).filter(b => b.target.kind === 'group');
    expect(noCentre.map(b => (b.target as { position: string }).position)).toEqual(['left', 'right', 'top', 'bottom']);
    const tiny = { left: 0, top: 0, width: 80, height: 400 };
    expect(compassFits(tiny)).toBe(false);
    expect(guideButtons(root, compass({ rect: tiny })).some(b => b.target.kind === 'group')).toBe(false);
  });
});

describe('hit and preview', () => {
  it('finds the guide under the point, the compass before an edge guide it overlaps', () => {
    const buttons = guideButtons(root, compass());
    const centre = buttons.find(b => b.target.kind === 'group' && b.target.position === 'center')!;
    expect(hitGuide(buttons, centreOf(centre.rect).x, centreOf(centre.rect).y)).toEqual({ kind: 'group', groupId: 'g2', position: 'center' });
    expect(hitGuide(buttons, 300, 300)).toBeNull();
    // A compass on a group against the workspace's right edge, its right arm over the right edge guide.
    const edge = { left: 860, top: 200, width: 140, height: 200 };
    const crowded = guideButtons(root, compass({ rect: edge }));
    const rightEdge = crowded.find(b => b.target.kind === 'root' && b.target.side === 'right')!;
    const p = centreOf(rightEdge.rect);
    expect(hitGuide(crowded, p.x, p.y)?.kind).toBe('group');
  });

  it('previews a strip of the workspace for an edge guide, half a group for a split, all of it for a tab', () => {
    expect(previewRect({ kind: 'root', side: 'left' }, root, null)).toEqual({ left: 0, top: 0, width: 1000 * ROOT_SHARE, height: 600 });
    expect(previewRect({ kind: 'root', side: 'bottom' }, root, null)).toEqual({ left: 0, top: 600 * (1 - ROOT_SHARE), width: 1000, height: 600 * ROOT_SHARE });
    expect(previewRect({ kind: 'group', groupId: 'g2', position: 'right' }, root, groupRect)).toEqual({ left: 750, top: 100, width: 150, height: 400 });
    expect(previewRect({ kind: 'group', groupId: 'g2', position: 'top' }, root, groupRect)).toEqual({ left: 600, top: 100, width: 300, height: 200 });
    expect(previewRect({ kind: 'group', groupId: 'g2', position: 'center' }, root, groupRect)).toEqual(groupRect);
  });

  it('tells two guides apart', () => {
    const a: DockTarget = { kind: 'group', groupId: 'g2', position: 'left' };
    expect(sameTarget(a, { ...a })).toBe(true);
    expect(sameTarget(a, { kind: 'group', groupId: 'g2', position: 'right' })).toBe(false);
    expect(sameTarget({ kind: 'root', side: 'top' }, { kind: 'root', side: 'top' })).toBe(true);
    expect(sameTarget({ kind: 'root', side: 'top' }, a)).toBe(false);
    expect(sameTarget(null, null)).toBe(true);
    expect(sameTarget(a, null)).toBe(false);
  });
});

// A dockview stand-in: groups and panels that record where they were moved.
function fakeDock() {
  const calls: unknown[] = [];
  const mkGroup = (id: string, panelIds: string[], locked: boolean | 'no-drop-target' = false): any => {
    const g: any = { id, panels: [], api: { locked, moveTo: (o: any) => calls.push(['group.moveTo', id, o.group?.id ?? null, o.position]) } };
    g.panels = panelIds.map(pid => ({ id: pid, group: g, api: { moveTo: (o: any) => calls.push(['panel.moveTo', pid, o.group?.id ?? null, o.position]) } }));
    return g;
  };
  const groups = [mkGroup('a', ['p1', 'p2']), mkGroup('b', ['p3']), mkGroup('viewport', ['viewport'], true)];
  let made = 0;
  const api: any = {
    getGroup: (id: string) => groups.find(g => g.id === id),
    getPanel: (id: string) => groups.flatMap(g => g.panels).find((p: any) => p.id === id),
    addGroup: (o: any) => { calls.push(['addGroup', o.direction]); return mkGroup(`new${++made}`, []); },
  };
  return { api, calls, groups };
}

describe('the compass a group gets', () => {
  const { groups } = fakeDock();
  const [a, b, viewport] = groups;
  it('splits beside the viewport but never tabs into it', () => {
    expect(compassFor(viewport, groupRect, { groupId: 'a', panelId: 'p1' })).toMatchObject({ center: false, edges: true });
  });
  it('offers nothing on a group that takes no drop at all', () => {
    const closed = { ...b, api: { ...b.api, locked: 'no-drop-target' } };
    expect(compassFor(closed, groupRect, { groupId: 'a', panelId: 'p1' })).toBeNull();
  });
  it('lets a tab split its own group, but not land in it, and a whole group never on itself', () => {
    expect(compassFor(a, groupRect, { groupId: 'a', panelId: 'p1' })).toMatchObject({ center: false, edges: true });
    expect(compassFor(a, groupRect, { groupId: 'a', panelId: null })).toBeNull();
    expect(compassFor(b, groupRect, { groupId: 'b', panelId: 'p3' })).toBeNull();
  });
});

describe('docking', () => {
  it('moves a tab beside or into another group', () => {
    const { api, calls } = fakeDock();
    expect(dockTo(api, { groupId: 'a', panelId: 'p1' }, { kind: 'group', groupId: 'b', position: 'left' })).toBe(true);
    expect(dockTo(api, { groupId: 'a', panelId: 'p2' }, { kind: 'group', groupId: 'b', position: 'center' })).toBe(true);
    expect(calls).toEqual([['panel.moveTo', 'p1', 'b', 'left'], ['panel.moveTo', 'p2', 'b', 'center']]);
  });

  it('moves a lone tab, a group or a floating window as its whole group', () => {
    const { api, calls } = fakeDock();
    dockTo(api, { groupId: 'b', panelId: 'p3' }, { kind: 'group', groupId: 'viewport', position: 'right' });
    dockTo(api, { groupId: 'a', panelId: null }, { kind: 'group', groupId: 'b', position: 'bottom' });
    expect(calls).toEqual([['group.moveTo', 'b', 'viewport', 'right'], ['group.moveTo', 'a', 'b', 'bottom']]);
  });

  it('docks along a whole side of the workspace: a new group for one tab, the group itself otherwise', () => {
    const { api, calls } = fakeDock();
    dockTo(api, { groupId: 'a', panelId: 'p1' }, { kind: 'root', side: 'top' });
    dockTo(api, { groupId: 'b', panelId: null }, { kind: 'root', side: 'left' });
    expect(calls).toEqual([['addGroup', 'above'], ['panel.moveTo', 'p1', 'new1', 'center'], ['group.moveTo', 'b', null, 'left']]);
  });

  it('does nothing for a drop that leaves everything where it is, or for what no longer exists', () => {
    const { api, calls } = fakeDock();
    expect(dockTo(api, { groupId: 'a', panelId: 'p1' }, { kind: 'group', groupId: 'a', position: 'center' })).toBe(false);
    expect(dockTo(api, { groupId: 'b', panelId: 'p3' }, { kind: 'group', groupId: 'b', position: 'left' })).toBe(false);
    expect(dockTo(api, { groupId: 'gone', panelId: null }, { kind: 'root', side: 'left' })).toBe(false);
    expect(dockTo(api, { groupId: 'a', panelId: 'p1' }, { kind: 'group', groupId: 'gone', position: 'left' })).toBe(false);
    expect(calls).toEqual([]);
  });

  it('splits a tab off to an edge of its own group', () => {
    const { api, calls } = fakeDock();
    expect(dockTo(api, { groupId: 'a', panelId: 'p2' }, { kind: 'group', groupId: 'a', position: 'right' })).toBe(true);
    expect(calls).toEqual([['panel.moveTo', 'p2', 'a', 'right']]);
  });
});

// dockview shares the workspace out evenly when a group lands on one of its edges; the guides give the new group the
// strip their preview showed and the others their old proportions.
describe('sizes after docking on the workspace edge', () => {
  const leaf = (id: string, size?: number) => ({ type: 'leaf' as const, data: { id }, size });
  const branch = (data: any[], size?: number) => ({ type: 'branch' as const, data, size });

  it('reads the top split: its direction, the groups in each child, and a group spanning each', () => {
    const layout = rootLayout({
      orientation: 'HORIZONTAL',
      root: branch([leaf('scene', 280), branch([leaf('viewport', 586), leaf('assets', 220)], 980), branch([branch([leaf('a'), leaf('b')])], 340)]),
    })!;
    expect(layout.axis).toBe('width');
    expect(layout.children).toEqual([
      { leafIds: ['scene'], size: 280, handle: 'scene' },
      { leafIds: ['viewport', 'assets'], size: 980, handle: 'viewport' },
      // No group directly inside spans that child: it is left to take up what remains.
      { leafIds: ['a', 'b'], size: 340, handle: null },
    ]);
    expect(rootLayout(null)).toBeNull();
  });

  it('gives a new column its share and the old columns their old proportions of the rest', () => {
    const before = rootLayout({ orientation: 'HORIZONTAL', root: branch([leaf('scene', 280), branch([leaf('viewport'), leaf('assets')], 980), leaf('right', 340)]) });
    const after = rootLayout({ orientation: 'HORIZONTAL', root: branch([leaf('console', 400), leaf('scene', 400), branch([leaf('viewport'), leaf('assets')], 400), leaf('right', 400)]) })!;
    const sizes = new Map(rootTargets(before, after, 'console', 0.3));
    expect(sizes.get('console')).toBeCloseTo(480);
    expect(sizes.get('scene')).toBeCloseTo(196);
    expect(sizes.get('viewport')).toBeCloseTo(686);
    expect(sizes.get('right')).toBeCloseTo(238);
  });

  it('keeps the rest whole when docking across the split wrapped the old layout in a new one', () => {
    const before = rootLayout({ orientation: 'HORIZONTAL', root: branch([leaf('scene', 300), leaf('viewport', 1300)]) });
    const after = rootLayout({ orientation: 'VERTICAL', root: branch([leaf('console', 450), branch([leaf('scene'), leaf('viewport')], 450)]) })!;
    expect(after.axis).toBe('height');
    expect(rootTargets(before, after, 'console', ROOT_SHARE)).toEqual([['console', 900 * ROOT_SHARE], ['scene', 900 * (1 - ROOT_SHARE)]]);
  });

  it('changes nothing when the docked group is not a child of the top split', () => {
    const after = rootLayout({ orientation: 'HORIZONTAL', root: branch([leaf('scene', 800), leaf('viewport', 800)]) })!;
    expect(rootTargets(null, after, 'console', 0.3)).toEqual([]);
  });
});

// A panel added as a column of its own (Studio's Agent window): dockview would share the width out evenly.
describe('adding a panel along a whole side', () => {
  it('gives the new column the width asked for and the others their old proportions of the rest', () => {
    const leaf = (id: string, size: number) => ({ type: 'leaf', data: { id }, size });
    let grid: any = { orientation: 'HORIZONTAL', root: { type: 'branch', data: [leaf('scene', 300), leaf('viewport', 900), leaf('props', 400)] } };
    const sized: [string, number][] = [];
    const panel = { id: 'agent', group: { id: 'g-agent' } };
    const api: any = {
      toJSON: () => ({ grid }),
      addPanel: (o: any) => {
        expect(o).toMatchObject({ id: 'agent', component: 'agent', position: { direction: 'right' } });
        // dockview's even share.
        grid = { orientation: 'HORIZONTAL', root: { type: 'branch', data: [leaf('scene', 400), leaf('viewport', 400), leaf('props', 400), leaf('g-agent', 400)] } };
        return panel;
      },
      getGroup: (id: string) => ({ api: { setSize: (s: { width: number }) => sized.push([id, s.width]) } }),
    };
    expect(addPanelAtRootEdge(api, { id: 'agent', component: 'agent' } as any, 'right', 400)).toBe(panel);
    const last = new Map(sized);
    expect(last.get('g-agent')).toBeCloseTo(400);
    expect(last.get('scene')).toBeCloseTo(225);
    expect(last.get('viewport')).toBeCloseTo(675);
    expect(last.get('props')).toBeCloseTo(300);
  });
});
