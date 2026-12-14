import type { AddPanelOptions, DockviewApi, DockviewGroupPanel, IDockviewPanel } from 'dockview-react';

/**
 * The docking guides' geometry and their one action, apart from React and the DOM so they can be tested.
 *
 * While a panel is dragged (its tab, its group's header, or a floating window by its title), the guides show where it
 * can land: four at the middle of the workspace's edges, which dock it along that whole side, and a compass of five
 * on the group under the pointer, which put it beside that group (left, right, above, below) or in it as a tab
 * (centre). Hovering one draws the area it would take; letting go on it docks there. See DockGuides.tsx.
 */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type DockSide = 'left' | 'right' | 'top' | 'bottom';
export type DockPosition = DockSide | 'center';

export type DockTarget =
  | { kind: 'root'; side: DockSide }
  | { kind: 'group'; groupId: string; position: DockPosition };

export interface GuideButton {
  target: DockTarget;
  rect: Rect;
}

/** What is being dragged: one panel (a tab), or a whole group (its header, or a floating window). */
export interface DockSource {
  groupId: string;
  panelId: string | null;
}

/** The group the compass is drawn on, and which of its five drops it takes. */
export interface CompassGroup {
  id: string;
  rect: Rect;
  /** Dropping into it as a tab: off for a locked group (the viewport) and for the group being dragged. */
  center: boolean;
  /** Splitting beside it: off for the group being dragged when nothing else would be left in it. */
  edges: boolean;
}

/** Side of one guide, in CSS pixels. */
export const GUIDE_SIZE = 32;
/** Space between the compass's centre guide and its four arms. */
export const GUIDE_GAP = 4;
/** How far the workspace's edge guides sit in from the edge. */
export const ROOT_INSET = 10;
/** How much of the workspace a guide on its edge previews: about what dockview gives a new column or row. */
export const ROOT_SHARE = 0.3;

/** The guides to draw: the workspace's four edges, and the compass on `group` when it has room for one. */
export function guideButtons(root: Rect, group: CompassGroup | null, size = GUIDE_SIZE, gap = GUIDE_GAP): GuideButton[] {
  const out: GuideButton[] = [];
  const cx = root.left + root.width / 2;
  const cy = root.top + root.height / 2;
  const at = (x: number, y: number): Rect => ({ left: x - size / 2, top: y - size / 2, width: size, height: size });
  const half = size / 2 + ROOT_INSET;
  out.push({ target: { kind: 'root', side: 'left' }, rect: at(root.left + half, cy) });
  out.push({ target: { kind: 'root', side: 'right' }, rect: at(root.left + root.width - half, cy) });
  out.push({ target: { kind: 'root', side: 'top' }, rect: at(cx, root.top + half) });
  out.push({ target: { kind: 'root', side: 'bottom' }, rect: at(cx, root.top + root.height - half) });

  if (group && (group.center || group.edges) && compassFits(group.rect, size, gap)) {
    const gx = group.rect.left + group.rect.width / 2;
    const gy = group.rect.top + group.rect.height / 2;
    const step = size + gap;
    if (group.center) out.push({ target: { kind: 'group', groupId: group.id, position: 'center' }, rect: at(gx, gy) });
    if (group.edges) {
      out.push({ target: { kind: 'group', groupId: group.id, position: 'left' }, rect: at(gx - step, gy) });
      out.push({ target: { kind: 'group', groupId: group.id, position: 'right' }, rect: at(gx + step, gy) });
      out.push({ target: { kind: 'group', groupId: group.id, position: 'top' }, rect: at(gx, gy - step) });
      out.push({ target: { kind: 'group', groupId: group.id, position: 'bottom' }, rect: at(gx, gy + step) });
    }
  }
  return out;
}

/** Whether a compass (three guides across, three down, and a margin) fits inside `rect`. */
export function compassFits(rect: Rect, size = GUIDE_SIZE, gap = GUIDE_GAP): boolean {
  const span = 3 * size + 2 * gap + 8;
  return rect.width >= span && rect.height >= span;
}

/** The guide under the point, or null. Later guides (the compass) win over earlier ones (the edges) where they overlap. */
export function hitGuide(buttons: readonly GuideButton[], x: number, y: number): DockTarget | null {
  for (let i = buttons.length - 1; i >= 0; i--) {
    const r = buttons[i].rect;
    if (x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height) return buttons[i].target;
  }
  return null;
}

/** The area a target would take: a strip of the workspace for its edges, half of a group for a split, all of it as a tab. */
export function previewRect(target: DockTarget, root: Rect, groupRect: Rect | null): Rect | null {
  const split = (r: Rect, side: DockPosition, share: number): Rect => {
    switch (side) {
      case 'left': return { left: r.left, top: r.top, width: r.width * share, height: r.height };
      case 'right': return { left: r.left + r.width * (1 - share), top: r.top, width: r.width * share, height: r.height };
      case 'top': return { left: r.left, top: r.top, width: r.width, height: r.height * share };
      case 'bottom': return { left: r.left, top: r.top + r.height * (1 - share), width: r.width, height: r.height * share };
      case 'center': return { ...r };
    }
  };
  if (target.kind === 'root') return split(root, target.side, ROOT_SHARE);
  return groupRect ? split(groupRect, target.position, 0.5) : null;
}

/** Two targets that mean the same drop (so a re-render can be skipped while the pointer stays on one guide). */
export function sameTarget(a: DockTarget | null, b: DockTarget | null): boolean {
  if (!a || !b) return a === b;
  if (a.kind === 'root' || b.kind === 'root') return a.kind === b.kind && (a as { side: DockSide }).side === (b as { side: DockSide }).side;
  return a.groupId === b.groupId && a.position === b.position;
}

/** The compass a group gets while `source` is dragged, or null when it takes no drop at all. */
export function compassFor(group: DockviewGroupPanel, rect: Rect, source: DockSource): CompassGroup | null {
  const locked = group.api.locked;
  if (locked === 'no-drop-target') return null;
  const own = group.id === source.groupId;
  // A whole group cannot land on itself, and neither can a tab that is its group's only one.
  if (own && (source.panelId === null || group.panels.length <= 1)) return null;
  return { id: group.id, rect, center: !locked && !own, edges: true };
}

/** One child of the workspace's top split: the groups inside it, its size along the split, and a group to size it by. */
export interface RootChild {
  leafIds: string[];
  size: number;
  /** A group that spans the whole child along the split (setting its size sets the child's); null when none does. */
  handle: string | null;
}

/** The workspace's top split, from dockview's serialized grid: which way it runs and its children. */
export interface RootLayout {
  axis: 'width' | 'height';
  children: RootChild[];
}

interface GridNodeJson {
  type: 'leaf' | 'branch';
  data: any;
  size?: number;
}

/** The top split of a serialized grid (`api.toJSON().grid`), or null when there is none to read. */
export function rootLayout(grid: { root: GridNodeJson; orientation: string } | undefined | null): RootLayout | null {
  if (!grid?.root || grid.root.type !== 'branch' || !Array.isArray(grid.root.data)) return null;
  const leaves = (n: GridNodeJson): string[] =>
    n.type === 'leaf' ? [String(n.data?.id)] : (n.data as GridNodeJson[]).flatMap(leaves);
  const children = (grid.root.data as GridNodeJson[]).map(c => ({
    leafIds: leaves(c),
    size: c.size ?? 0,
    // In a branch the children run across the top split, so each leaf directly inside it spans the branch along it.
    handle: c.type === 'leaf' ? String(c.data?.id) : (c.data as GridNodeJson[]).find(d => d.type === 'leaf')?.data?.id ?? null,
  }));
  return { axis: grid.orientation === 'HORIZONTAL' ? 'width' : 'height', children };
}

function rootLayoutOf(api: DockviewApi): RootLayout | null {
  try { return rootLayout(api.toJSON().grid as any); } catch { return null; }
}

/**
 * The sizes to give the top split after `landed` was docked on one of its edges: `share` of it to the new child, and
 * the rest to the others in the proportions they had before (matched by the groups inside them). A child dockview
 * wrapped into a new split (docking across the old one) keeps the rest whole. [group id, size] pairs, in order.
 */
export function rootTargets(before: RootLayout | null, after: RootLayout, landed: string, share: number): [string, number][] {
  const total = after.children.reduce((sum, c) => sum + c.size, 0);
  const fresh = after.children.find(c => c.leafIds.length === 1 && c.leafIds[0] === landed);
  if (!fresh || total <= 0) return [];
  const others = after.children.filter(c => c !== fresh);
  const weight = (c: RootChild) => {
    if (before && before.axis === after.axis) {
      const was = before.children.find(b => b.leafIds.some(id => c.leafIds.includes(id)));
      if (was) return was.size;
    }
    return c.size;
  };
  const weights = others.map(weight);
  const sum = weights.reduce((a, b) => a + b, 0);
  const rest = total * (1 - share);
  const out: [string, number][] = [];
  for (const c of after.children) {
    if (!c.handle) continue;
    if (c === fresh) out.push([c.handle, total * share]);
    else out.push([c.handle, sum > 0 ? (weights[others.indexOf(c)] / sum) * rest : rest / others.length]);
  }
  return out;
}

/**
 * Size groups along `axis`. Each set moves its neighbours, so the pass runs a few times; three settle it exactly for
 * the handful of columns a workspace has.
 */
function applySizes(api: DockviewApi, axis: 'width' | 'height', sizes: [string, number][]): void {
  for (let pass = 0; pass < 3; pass++) {
    for (const [id, size] of sizes) api.getGroup(id)?.api.setSize(axis === 'width' ? { width: size } : { height: size });
  }
}

/** dockview's absolute direction for a side of the workspace. */
function rootDirection(side: DockSide): 'left' | 'right' | 'above' | 'below' {
  return side === 'top' ? 'above' : side === 'bottom' ? 'below' : side;
}

/**
 * Add a panel as a column (or row) of its own along `side` of the whole workspace, `size` px across (at most 60% of
 * it), the other columns keeping their shares. dockview's own edge add shares the workspace out evenly among the
 * columns, which would squeeze the viewport.
 */
export function addPanelAtRootEdge(api: DockviewApi, options: AddPanelOptions, side: DockSide, size: number): IDockviewPanel {
  const before = rootLayoutOf(api);
  const panel = api.addPanel({ ...options, position: { direction: rootDirection(side) } } as AddPanelOptions);
  const after = rootLayoutOf(api);
  const total = after ? after.children.reduce((sum, c) => sum + c.size, 0) : 0;
  if (after && total > 0) applySizes(api, after.axis, rootTargets(before, after, panel.group.id, Math.min(0.6, Math.max(0, size) / total)));
  return panel;
}

/**
 * Move what is dragged to `target`. Returns false when it was not done: the source or target no longer exists, or the
 * drop would leave everything where it is.
 */
export function dockTo(api: DockviewApi, source: DockSource, target: DockTarget): boolean {
  const from = api.getGroup(source.groupId);
  if (!from) return false;
  const panel = source.panelId ? api.getPanel(source.panelId) : undefined;
  if (source.panelId && !panel) return false;
  // A tab that is its group's only one moves as its group: same result, and no empty group left behind.
  const whole = !panel || from.panels.length <= 1;

  if (target.kind === 'root') {
    const before = rootLayoutOf(api);
    let landed: string | undefined;
    if (whole) {
      const first = from.panels[0]?.id;
      from.api.moveTo({ position: target.side });
      landed = first ? api.getPanel(first)?.group.id : undefined;
    } else {
      const group = api.addGroup({ direction: rootDirection(target.side) });
      panel!.api.moveTo({ group, position: 'center' });
      landed = group.id;
    }
    // dockview shares the workspace out evenly among its columns (or rows) when one is added on an edge, which
    // squeezes the viewport to a quarter; give the new one the strip the preview showed and the rest their old shares.
    const after = rootLayoutOf(api);
    if (landed && after) applySizes(api, after.axis, rootTargets(before, after, landed, ROOT_SHARE));
    return true;
  }

  // getGroup is typed by the group's interface; what it returns is the group itself, which moveTo takes.
  const to = api.getGroup(target.groupId) as DockviewGroupPanel | undefined;
  if (!to) return false;
  if (to === from && (whole || target.position === 'center')) return false;
  if (whole) from.api.moveTo({ group: to, position: target.position });
  else panel!.api.moveTo({ group: to, position: target.position });
  return true;
}
