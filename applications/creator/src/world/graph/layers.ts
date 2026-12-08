// The World graph read as a LAYER STACK, the way Photoshop, Gaea's Layers mode or Unreal's landscape edit layers
// show a terrain: a base at the bottom and, above it, each step that changes the height in order. The graph stays the
// one source of truth: the stack is read from it (layersOf) and every edit here rewires its edges (insertLayer,
// moveLayer, removeLayer, setLayer*), so the Graph tab always shows what the Layers tab made, and the other way round.
//
// The stack is the chain that ends at the Output's height input, walked down:
//   - a node whose only height input is its pass-through (a landform, an erosion pass) is a MODIFIER: it changes the
//     height below it, through an optional mask;
//   - a Combine is a BLEND: its Layer input (b) is the layer's content (a shape, or a whole sub-graph), blended onto
//     its Base input (a) by its operation, strength and mask; the walk goes on down its Base;
//   - a node with no height input (a shape) is the BASE, where the walk ends;
//   - anything else (a node with several height inputs, an output other than its height) is a GROUP: the stack shows
//     it as one opaque layer, edited in the graph, and ends there.
// Pure: no React, no DOM. Tests: tests/worldGraph.test.ts.

import { newId } from '../ids';
import { edgeInto, OUTPUT_TYPE, outputNode, type GraphEdge, type GraphNode, type PortRef, type WorldGraph } from './graphDoc';
import { nodeType } from './nodeRegistry';
import { OUTPUT_PORT, type NodeType } from './nodeTypes';
import { makeNode } from './build';
import { NODE_DX } from './migrate';

export type LayerRole = 'base' | 'modifier' | 'blend' | 'group';

export interface StackLayer {
  /** The node the layer is (a blend's Combine). */
  node: string;
  role: LayerRole;
  /** The input the chain below enters it by (none for a base or a group). */
  chainPort: string | null;
  /** A blend's content: the node feeding its Layer input, if any. */
  content: string | null;
  /** What masks the layer, if it can be masked and something does. */
  mask: PortRef | null;
  /** The mask input it has, if any (a Combine's Mask, a landform's Mask). */
  maskPort: string | null;
}

/** The stack, top first (the layer the Output reads is [0]). */
export interface LayerStack {
  layers: StackLayer[];
}

/** The height input a node passes through when it is a modifier: its declared one, else its only height input. */
export function chainInput(t: NodeType | undefined): string | null {
  if (!t) return null;
  const heights = t.inputs.filter(p => p.type === 'height');
  if (t.type === 'combine') return 'a';
  if (heights.length !== 1) return null;
  return t.passthrough ?? heights[0].id;
}

const maskInput = (t: NodeType | undefined): string | null => t?.inputs.find(p => p.type === 'mask' && p.id === 'mask')?.id ?? null;

/** The stack the graph's Output reads, top first. Empty when nothing feeds the Output. */
export function layersOf(g: WorldGraph): LayerStack {
  const out = outputNode(g);
  const layers: StackLayer[] = [];
  if (!out) return { layers };
  let into = edgeInto(g, out.id, OUTPUT_PORT);
  const seen = new Set<string>();
  while (into && !seen.has(into.from.node)) {
    const id = into.from.node;
    seen.add(id);
    const node = g.nodes.find(n => n.id === id);
    const t = node ? nodeType(node.type) : undefined;
    const port = chainInput(t);
    const maskPort = maskInput(t);
    const mask = maskPort ? edgeInto(g, id, maskPort)?.from ?? null : null;
    const heightOut = into.from.port === 'height';
    if (!node || !t || !heightOut) { layers.push({ node: id, role: 'group', chainPort: null, content: null, mask: null, maskPort: null }); break; }
    if (t.type === 'combine') {
      layers.push({ node: id, role: 'blend', chainPort: 'a', content: edgeInto(g, id, 'b')?.from.node ?? null, mask, maskPort });
      into = edgeInto(g, id, 'a');
      continue;
    }
    if (!t.inputs.some(p => p.type === 'height')) { layers.push({ node: id, role: 'base', chainPort: null, content: null, mask: null, maskPort: null }); break; }
    if (!port) { layers.push({ node: id, role: 'group', chainPort: null, content: null, mask: null, maskPort: null }); break; }
    layers.push({ node: id, role: 'modifier', chainPort: port, content: null, mask, maskPort });
    into = edgeInto(g, id, port);
  }
  return { layers };
}

/** Where a layer's output goes in the chain: the layer above's chain input, or the Output's. */
function consumerOf(g: WorldGraph, stack: LayerStack, index: number): PortRef | null {
  if (index === 0) {
    const out = outputNode(g);
    return out ? { node: out.id, port: OUTPUT_PORT } : null;
  }
  const above = stack.layers[index - 1];
  return above.chainPort ? { node: above.node, port: above.chainPort } : null;
}

const setEdge = (edges: GraphEdge[], from: PortRef, to: PortRef): GraphEdge[] => {
  const kept = edges.filter(e => !(e.to.node === to.node && e.to.port === to.port));
  const same = edges.find(e => e.to.node === to.node && e.to.port === to.port && e.from.node === from.node && e.from.port === from.port);
  return [...kept, same ?? { id: newId('e'), from, to }];
};

const dropEdgeInto = (edges: GraphEdge[], to: PortRef): GraphEdge[] => edges.filter(e => !(e.to.node === to.node && e.to.port === to.port));

/**
 * Rewire the chain so its layers run in `order` (top first; nodes of the current stack's modifiers and blends, and
 * `added`, a node not in it yet; any base or group stays at the bottom). Only the chain's own edges change; the result
 * is the same graph object when nothing would.
 */
function rechain(g: WorldGraph, order: readonly string[], added?: string): WorldGraph {
  const out = outputNode(g);
  if (!out) return g;
  const stack = layersOf(g);
  const bottom = stack.layers.filter(l => l.role === 'base' || l.role === 'group');
  const byId = new Map(stack.layers.map(l => [l.node, l]));
  const addedNode = added ? g.nodes.find(n => n.id === added) : undefined;
  const addedLayer: StackLayer | undefined = addedNode && {
    node: addedNode.id, role: addedNode.type === 'combine' ? 'blend' : 'modifier', chainPort: chainInput(nodeType(addedNode.type)),
    content: null, mask: null, maskPort: null,
  };
  const chain = [...order.map(id => (id === added ? addedLayer : byId.get(id))).filter((l): l is StackLayer => !!l), ...bottom];
  let edges = g.edges;
  for (let i = 0; i < chain.length; i++) {
    const to = i === 0 ? { node: out.id, port: OUTPUT_PORT } : { node: chain[i - 1].node, port: chain[i - 1].chainPort! };
    edges = setEdge(edges, { node: chain[i].node, port: 'height' }, to);
  }
  // The lowest modifier or blend with nothing under it reads flat ground.
  const last = chain[chain.length - 1];
  if (last && last.chainPort) edges = dropEdgeInto(edges, { node: last.node, port: last.chainPort });
  return sameEdges(edges, g.edges) ? g : { ...g, edges };
}

const edgeSig = (e: GraphEdge) => `${e.from.node}\u0000${e.from.port}\u0000${e.to.node}\u0000${e.to.port}`;
function sameEdges(a: readonly GraphEdge[], b: readonly GraphEdge[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(b.map(edgeSig));
  return a.every(e => s.has(edgeSig(e)));
}

/** The movable layers (modifiers and blends), top first. */
const movable = (stack: LayerStack) => stack.layers.filter(l => l.role === 'modifier' || l.role === 'blend').map(l => l.node);

/** Move a layer one step up (toward the Output) or down. Unchanged at either end. */
export function moveLayer(g: WorldGraph, node: string, dir: 'up' | 'down'): WorldGraph {
  const order = movable(layersOf(g));
  const i = order.indexOf(node);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= order.length) return g;
  [order[i], order[j]] = [order[j], order[i]];
  return rechain(g, order);
}

/** Put a layer at `index` among the movable layers (0 the top). */
export function moveLayerTo(g: WorldGraph, node: string, index: number): WorldGraph {
  const order = movable(layersOf(g));
  const i = order.indexOf(node);
  if (i < 0) return g;
  order.splice(i, 1);
  order.splice(Math.max(0, Math.min(order.length, index)), 0, node);
  return rechain(g, order);
}

/** A free spot on the canvas beside `near` (layout only). */
function placeBeside(g: WorldGraph, near: string | null, dx = NODE_DX * 0.5, dy = 0): { x: number; y: number } {
  const n = near ? g.nodes.find(x => x.id === near) : undefined;
  const x = (n?.x ?? 0) + dx, y = (n?.y ?? 0) + dy;
  let k = 0;
  while (g.nodes.some(m => Math.abs(m.x - x) < 40 && Math.abs(m.y - (y + k * 60)) < 40) && k < 20) k++;
  return { x, y: y + k * 60 };
}

/**
 * Add a node of `type` as a layer directly above `above` (a layer's node; null: at the top). A type with a height
 * input becomes a modifier; one without (a shape) becomes the content of a new blend (a Combine adding it). Returns
 * the graph and the new layer's node (the Combine, for a blend).
 */
export function insertLayer(g: WorldGraph, type: string, above: string | null, params: Record<string, unknown> = {}): { graph: WorldGraph; node: string } | null {
  const t = nodeType(type);
  if (!t || t.type === OUTPUT_TYPE) return null;
  const stack = layersOf(g);
  const order = movable(stack);
  const at = above ? Math.max(0, order.indexOf(above)) : 0;
  const nearNode = above ?? stack.layers[0]?.node ?? null;
  const asModifier = !!chainInput(t) && t.type !== 'combine';
  if (asModifier) {
    const n: GraphNode = { ...makeNode(type, params), ...placeBeside(g, nearNode) };
    const withNode: WorldGraph = { ...g, nodes: [...g.nodes, n] };
    // Into the stack as the lowest movable layer when the stack had none, so it reads the base.
    const next = [...order];
    next.splice(at, 0, n.id);
    const rewired = rechain(withNode, next, n.id);
    return { graph: rewired, node: n.id };
  }
  if (t.inputs.some(p => p.type === 'height')) return null;
  const out = outputNode(g);
  if (!stack.layers.length && out) {
    // Nothing feeds the Output yet: the shape is the base itself.
    const base: GraphNode = { ...makeNode(type, params), ...placeBeside(g, out.id, -NODE_DX) };
    return { graph: { nodes: [...g.nodes, base], edges: setEdge(g.edges, { node: base.id, port: 'height' }, { node: out.id, port: OUTPUT_PORT }) }, node: base.id };
  }
  const content: GraphNode = { ...makeNode(type, params), ...placeBeside(g, nearNode, NODE_DX * 0.5, 120) };
  const combine: GraphNode = { ...makeNode('combine', { op: 'add', strength: 1 }), ...placeBeside(g, nearNode, NODE_DX) };
  let graph: WorldGraph = { ...g, nodes: [...g.nodes, content, combine] };
  graph = { ...graph, edges: [...graph.edges, { id: newId('e'), from: { node: content.id, port: 'height' }, to: { node: combine.id, port: 'b' } }] };
  const next = [...order];
  next.splice(at, 0, combine.id);
  return { graph: rechain(graph, next, combine.id), node: combine.id };
}

/**
 * Take a layer out of the stack: the layer below then feeds the one above. A blend goes with its content, as far as
 * nothing else reads it; a modifier's mask source stays (it may be read elsewhere). A base or group is not removed.
 */
export function removeLayer(g: WorldGraph, node: string): WorldGraph {
  const stack = layersOf(g);
  const layer = stack.layers.find(l => l.node === node);
  if (!layer || (layer.role !== 'modifier' && layer.role !== 'blend')) return g;
  const order = movable(stack).filter(id => id !== node);
  let graph = rechain(g, order);
  // The node itself, and its edges.
  const gone = new Set([node]);
  if (layer.role === 'blend' && layer.content) {
    // The content's own sub-graph, as far as it feeds nothing else.
    let changed = true;
    const candidates = new Set<string>([layer.content, ...upstream(graph, layer.content)]);
    while (changed) {
      changed = false;
      for (const id of candidates) {
        if (gone.has(id)) continue;
        const readers = graph.edges.filter(e => e.from.node === id && !gone.has(e.to.node));
        const isChain = layersOf(graph).layers.some(l => l.node === id);
        if (!readers.length && !isChain) { gone.add(id); changed = true; }
      }
    }
  }
  graph = { nodes: graph.nodes.filter(n => !gone.has(n.id)), edges: graph.edges.filter(e => !gone.has(e.from.node) && !gone.has(e.to.node)) };
  return graph;
}

function upstream(g: WorldGraph, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const n = stack.pop()!;
    for (const e of g.edges) if (e.to.node === n && !out.has(e.from.node)) { out.add(e.from.node); stack.push(e.from.node); }
  }
  return out;
}

const patchParams = (g: WorldGraph, node: string, patch: Record<string, unknown>): WorldGraph => {
  const n = g.nodes.find(x => x.id === node);
  if (!n || Object.entries(patch).every(([k, v]) => n.params[k] === v)) return g;
  return { ...g, nodes: g.nodes.map(x => (x.id === node ? { ...x, params: { ...x.params, ...patch } } : x)) };
};

/** The blend operations a layer offers: a Combine's, or a noise blend's own. Null when it has none. */
export function layerBlendKey(g: WorldGraph, node: string): 'op' | null {
  const n = g.nodes.find(x => x.id === node);
  const t = n ? nodeType(n.type) : undefined;
  return t?.schema.some(s => s.key === 'op') ? 'op' : null;
}

/** Set how a layer blends (a Combine's or a noise blend's operation). */
export function setLayerBlend(g: WorldGraph, node: string, op: string): WorldGraph {
  return layerBlendKey(g, node) ? patchParams(g, node, { op }) : g;
}

/** Whether a layer has an opacity (a Strength) to set. */
export function layerHasOpacity(g: WorldGraph, node: string): boolean {
  const n = g.nodes.find(x => x.id === node);
  return !!(n && nodeType(n.type)?.schema.some(s => s.key === 'strength'));
}

/** Set a layer's opacity (its Strength, 0..1). */
export function setLayerOpacity(g: WorldGraph, node: string, opacity: number): WorldGraph {
  return layerHasOpacity(g, node) ? patchParams(g, node, { strength: Math.min(1, Math.max(0, opacity)) }) : g;
}

/** Turn a layer on or off (off passes the height below through). */
export function setLayerEnabled(g: WorldGraph, node: string, enabled: boolean): WorldGraph {
  const n = g.nodes.find(x => x.id === node);
  if (!n || n.enabled === enabled) return g;
  return { ...g, nodes: g.nodes.map(x => (x.id === node ? { ...x, enabled } : x)) };
}

/** Mask a layer by `from` (a mask output), or unmask it (null). Only a layer with a Mask input. */
export function setLayerMask(g: WorldGraph, node: string, from: PortRef | null): WorldGraph {
  const n = g.nodes.find(x => x.id === node);
  const port = maskInput(n ? nodeType(n.type) : undefined);
  if (!n || !port) return g;
  const to = { node, port };
  const current = edgeInto(g, node, port);
  if (!from) return current ? { ...g, edges: dropEdgeInto(g.edges, to) } : g;
  if (current && current.from.node === from.node && current.from.port === from.port) return g;
  if (from.node === node || upstream(g, from.node).has(node)) return g;
  return { ...g, edges: setEdge(g.edges, from, to) };
}

/** A layer's label: the node's name, its type's label when it has none. */
export function layerLabel(g: WorldGraph, layer: StackLayer): string {
  const n = g.nodes.find(x => x.id === layer.node);
  if (layer.role === 'blend' && layer.content) {
    const c = g.nodes.find(x => x.id === layer.content);
    if (c && n && (n.name === 'Combine' || !n.name)) return c.name;
  }
  return n?.name ?? layer.node;
}
