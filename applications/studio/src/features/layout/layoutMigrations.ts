// Moves for stored dock arrangements (DockLayout's per-mode trees) when Studio's default layout moves a panel, so an
// arrangement saved by an older build gains the move without losing the rest of what its user set up. Plain JSON in,
// plain JSON out: nothing here touches dockview at run time, so the moves are testable without a DOM.

import type { SerializedDockview } from 'dockview-react';

/** One group's saved state: the panel ids it holds as tabs, the one showing, and any tab groups over them. */
interface GroupState {
  views: string[];
  activeView?: string;
  tabGroups?: { panelIds: string[] }[];
}

interface GridNode {
  type: 'leaf' | 'branch';
  data: unknown;
}

/** Every group in a tree: the grid's, and every floating and popout window's. */
function groupsOf(tree: SerializedDockview): GroupState[] {
  const out: GroupState[] = [];
  const walk = (node: GridNode | undefined) => {
    if (!node) return;
    if (node.type === 'leaf') {
      const data = node.data as GroupState | undefined;
      if (data && Array.isArray(data.views)) out.push(data);
    } else if (Array.isArray(node.data)) {
      for (const child of node.data as GridNode[]) walk(child);
    }
  };
  walk(tree.grid?.root as GridNode | undefined);
  const windows = [...(tree.floatingGroups ?? []), ...(tree.popoutGroups ?? [])] as { data?: GroupState; grid?: { root?: GridNode } }[];
  for (const w of windows) {
    if (w.data && Array.isArray(w.data.views)) out.push(w.data);
    walk(w.grid?.root);
  }
  return out;
}

/**
 * The Saves panel, moved from wherever a tree holds it to the tab after the Add palettes (Scene Elements, UI
 * Elements), its place in the default layout since layout 34. The tab that was showing in either group stays.
 *
 * A tree with no Add palette group (a mode that hides them, and so hides Saves too) loses its Saves panel; a tree
 * where Saves is the only tab of its group returns null, because taking it out would leave an empty group behind: the
 * caller drops that tree and the mode gets the default layout. A tree without Saves comes back as it was.
 */
export function moveSavesBesideAddPalettes(tree: SerializedDockview): SerializedDockview | null {
  const copy = structuredClone(tree);
  const groups = groupsOf(copy);
  const from = groups.find(g => g.views.includes('saves'));
  if (!from) return copy;
  const to = groups.find(g => g.views.includes('sceneAdd') || g.views.includes('uiAdd'));
  if (from === to) return copy;
  if (from.views.length === 1) return null;
  from.views = from.views.filter(id => id !== 'saves');
  if (from.activeView === 'saves') from.activeView = from.views[0];
  if (from.tabGroups) {
    from.tabGroups = from.tabGroups
      .map(t => ({ ...t, panelIds: t.panelIds.filter(id => id !== 'saves') }))
      .filter(t => t.panelIds.length > 0);
  }
  if (to) to.views.push('saves');
  else delete copy.panels.saves;
  return copy;
}

/**
 * Every mode's tree with Saves moved beside the Add palettes (moveSavesBesideAddPalettes); a tree that cannot take
 * the move is dropped, which rebuilds that one mode's default.
 */
export function moveSavesInLayouts<K extends string>(layouts: Partial<Record<K, SerializedDockview>>): Partial<Record<K, SerializedDockview>> {
  const out: Partial<Record<K, SerializedDockview>> = {};
  for (const [mode, tree] of Object.entries(layouts) as [K, SerializedDockview | undefined][]) {
    if (!tree) continue;
    try {
      const moved = moveSavesBesideAddPalettes(tree);
      if (moved) out[mode] = moved;
    } catch { /* an unreadable tree: dropped, as a stale version's would be */ }
  }
  return out;
}
