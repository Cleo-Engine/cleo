// The Application tree's rows (sceneInspector/LiveGameTree.tsx): which nodes of the running application's tree show,
// given what the user opened and what the filter asks for. Pure.

import type { LiveTreeNode } from './protocol';

export interface LiveRow {
  node: LiveTreeNode;
  open: boolean;
}

/**
 * The rows to draw. Without a filter: the root open and every other node closed until opened (`opened`, by id).
 * With one: every node whose name has it and every ancestor of one, all open.
 */
export function liveRows(nodes: readonly LiveTreeNode[], opened: ReadonlyMap<string, boolean>, filter: string): LiveRow[] {
  const term = filter.trim().toLowerCase();
  const rows: LiveRow[] = [];
  if (term) {
    // Each node's parent: the nearest node before it one level up.
    const parent = new Int32Array(nodes.length).fill(-1);
    const stack: number[] = [];
    nodes.forEach((n, i) => {
      while (stack.length && nodes[stack[stack.length - 1]].depth >= n.depth) stack.pop();
      if (stack.length) parent[i] = stack[stack.length - 1];
      stack.push(i);
    });
    const keep = nodes.map(n => n.name.toLowerCase().includes(term));
    // Open where a child shows: a match whose own children all miss reads as closed.
    const open = new Array<boolean>(nodes.length).fill(false);
    for (let i = nodes.length - 1; i >= 0; i--) if (keep[i] && parent[i] >= 0) keep[parent[i]] = open[parent[i]] = true;
    nodes.forEach((node, i) => { if (keep[i]) rows.push({ node, open: open[i] }); });
    return rows;
  }
  // The depth below which the nodes are inside a closed one, while skipping them.
  let closedAt = Infinity;
  for (const node of nodes) {
    if (node.depth > closedAt) continue;
    closedAt = Infinity;
    const open = node.children > 0 && (opened.get(node.id) ?? node.depth === 0);
    rows.push({ node, open });
    if (node.children > 0 && !open) closedAt = node.depth;
  }
  return rows;
}
