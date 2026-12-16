// The running application's tree, game side: what a game in a window (player/session.tsx) tells Studio's Application
// tree about its scene, and how it takes a change made there: a remote scene tree and inspector, over the play channel
// (protocol.ts `live-watch` / `live-edit`). Studio's side is liveGame.ts.

import { Node, PROCESS_MODES, scriptInfoOf, type Scene } from 'cleo';
import { encodeLogValue, type LiveEdit, type LiveNodeDetail, type LiveTree, type LiveTreeNode, type LiveValue } from './protocol';

/** The most nodes a tree lists: a huge scene's is cut short there (the tree says how many it has). */
export const LIVE_TREE_CAP = 5000;

/** The scene's tree, depth first from its root. */
export function snapshotTree(scene: Scene, sceneName: string, cap = LIVE_TREE_CAP): LiveTree {
  const nodes: LiveTreeNode[] = [];
  let total = 0;
  const visit = (node: Node, depth: number) => {
    total++;
    if (nodes.length < cap) {
      const row: LiveTreeNode = { id: node.id, name: node.name, type: node.nodeType, depth, children: node.children.length };
      if (!node.authoredVisible) row.hidden = true;
      if (!node.spawned && depth > 0) row.dormant = true;
      const script = scriptInfoOf(node);
      if (script) row.script = script.className;
      nodes.push(row);
    }
    for (const child of node.children) visit(child, depth + 1);
  };
  visit(scene.root, 0);
  return { scene: sceneName, nodes, total };
}

const isNumberList = (value: unknown): value is ArrayLike<number> =>
  (Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView)))
  && Array.from(value as ArrayLike<unknown>).every(v => typeof v === 'number');

/** A value as it crosses the channel: numbers, booleans, strings and small vectors as they are, the rest previewed. */
export function liveValue(value: unknown): LiveValue {
  if (typeof value === 'number') return { kind: 'number', value };
  if (typeof value === 'boolean') return { kind: 'boolean', value };
  if (typeof value === 'string') return { kind: 'string', value };
  if (isNumberList(value) && value.length >= 2 && value.length <= 4) return { kind: 'vector', value: Array.from(value) };
  if (value instanceof Node) return { kind: 'node', id: value.id, name: value.name };
  return { kind: 'other', text: String(encodeLogValue(value)) };
}

/** What the Application tree's inspector shows of `node`. */
export function describeNode(node: Node): LiveNodeDetail {
  const script = scriptInfoOf(node);
  const fields = script?.fields.map(name => ({ name, value: liveValue((node as any)[name]) })) ?? [];
  return {
    id: node.id,
    name: node.name,
    type: node.nodeType,
    spawned: node.spawned,
    position: Array.from(node.position),
    rotation: Array.from(node.rotation),
    scale: Array.from(node.scale),
    visible: node.authoredVisible,
    processMode: node.processMode,
    groups: [...node.groups],
    ...(script ? { script: script.className } : {}),
    fields,
  };
}

const isVec3 = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length === 3 && value.every(v => typeof v === 'number' && Number.isFinite(v));

/**
 * Apply a change from the Application tree's inspector to `node`. A script field takes only a value of the kind it
 * holds (a vector is written into the one it has, which the script may be holding on to). False when nothing changed.
 */
export function applyLiveEdit(node: Node, edit: LiveEdit): boolean {
  switch (edit.key) {
    case 'name': {
      const name = typeof edit.value === 'string' ? edit.value.trim() : '';
      if (!name) return false;
      node.name = name;
      return true;
    }
    case 'position': case 'rotation': case 'scale': {
      if (!isVec3(edit.value)) return false;
      const v = new Float32Array(edit.value);
      if (edit.key === 'position') node.setPosition(v);
      else if (edit.key === 'rotation') node.setRotation(v);
      else node.setScale(v);
      return true;
    }
    case 'visible':
      node.visible = !!edit.value;
      return true;
    case 'processMode':
      if (!(PROCESS_MODES as readonly string[]).includes(edit.value)) return false;
      node.processMode = edit.value;
      return true;
    case 'field': {
      if (!scriptInfoOf(node)?.fields.includes(edit.field)) return false;
      const n = node as any;
      const current = n[edit.field];
      const value = edit.value;
      if (isNumberList(current) && Array.isArray(value)) {
        if (current.length !== value.length || !value.every(v => typeof v === 'number')) return false;
        for (let i = 0; i < value.length; i++) (current as any)[i] = value[i];
        return true;
      }
      if (typeof current !== typeof value || !['number', 'boolean', 'string'].includes(typeof value)) return false;
      n[edit.field] = value;
      return true;
    }
  }
  return false;
}
