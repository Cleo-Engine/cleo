// Where the Shader Graph's nodes sit. Only positions are stored (MaterialAsset.shaderGraph), keyed by the stable
// node keys extract.ts gives; a node without one is placed here, left of whatever reads it, the way Blender's
// trees read right to left into the output.
import type { ShaderGraph, SgNode } from './types'

export interface XY { x: number; y: number }

/** What a material's graph keeps besides its code: node positions, and inputs placed but not yet wired. */
export interface GraphLayout {
  positions: Record<string, XY>
  pinned: string[]
}

export const emptyLayout = (): GraphLayout => ({ positions: {}, pinned: [] })

export const NODE_W = 200
const COLUMN = NODE_W + 70
const ROW_GAP = 24
const HEADER_H = 30
const ROW_H = 24

/** Roughly how tall a node draws: enough to keep auto-placed nodes from overlapping. */
export function nodeHeight(n: SgNode): number {
  const code = n.kind === 'code' || n.kind === 'expr' ? Math.min(6, (n.code ?? '').split('\n').length) * 14 + 8 : 0
  const valueRow = n.kind === 'param' ? ROW_H + 8 : 0
  return HEADER_H + (n.inputs.length + n.outputs.length) * ROW_H + code + valueRow + 8
}

/** How many links separate each node from the output (unreached nodes count as one step away). */
function depths(graph: ShaderGraph): Map<string, number> {
  const readers = new Map<string, string[]>()
  for (const e of graph.edges) {
    const list = readers.get(e.from.node) ?? []
    list.push(e.to.node)
    readers.set(e.from.node, list)
  }
  const memo = new Map<string, number>()
  const visiting = new Set<string>()
  const depth = (key: string): number => {
    if (key === 'out') return 0
    const known = memo.get(key)
    if (known !== undefined) return known
    if (visiting.has(key)) return 1
    visiting.add(key)
    const rs = readers.get(key) ?? []
    const d = rs.length ? Math.max(...rs.map(r => depth(r) + 1)) : 1
    visiting.delete(key)
    memo.set(key, d)
    return d
  }
  for (const n of graph.nodes) depth(n.key)
  memo.set('out', 0)
  return memo
}

/** A full layout: columns by distance from the output, each column stacked in source order. */
export function tidyLayout(graph: ShaderGraph, origin: XY = { x: 0, y: 0 }): Record<string, XY> {
  const d = depths(graph)
  const columns = new Map<number, SgNode[]>()
  for (const n of graph.nodes) {
    const c = d.get(n.key) ?? 1
    const list = columns.get(c) ?? []
    list.push(n)
    columns.set(c, list)
  }
  const out: Record<string, XY> = {}
  for (const [c, list] of columns) {
    // Parameters and inputs first (they have no statement), then in the order the code computes them.
    list.sort((a, b) => (a.stmt - b.stmt) || (a.span[0] - b.span[0]))
    const total = list.reduce((s, n) => s + nodeHeight(n) + ROW_GAP, -ROW_GAP)
    let y = origin.y - total / 2
    for (const n of list) {
      out[n.key] = { x: origin.x - c * COLUMN, y: Math.round(y) }
      y += nodeHeight(n) + ROW_GAP
    }
  }
  return out
}

/**
 * Positions for every node of `graph`: the stored ones kept, the missing ones placed left of a reader that has a
 * position (or, failing that, in a tidy layout's spot). Returns the same object when nothing was missing.
 */
export function placeMissing(graph: ShaderGraph, positions: Record<string, XY>): Record<string, XY> {
  const missing = graph.nodes.filter(n => !positions[n.key])
  if (!missing.length) return positions
  const placed: Record<string, XY> = { ...positions }
  const placedCount = graph.nodes.length - missing.length
  if (placedCount === 0) return { ...tidyLayout(graph), ...positions }
  // Mostly new (a new scaffold, a mode switch): lay the whole graph out afresh around the output.
  if (missing.length > graph.nodes.length / 2) return tidyLayout(graph, placed['out'] ?? { x: 0, y: 0 })

  const tidy = tidyLayout(graph, placed['out'] ?? { x: 0, y: 0 })
  const heights = new Map(graph.nodes.map(n => [n.key, nodeHeight(n)]))
  /** The placed node a box at `p`, `h` tall, would overlap, if any. */
  const overlap = (p: XY, h: number): XY & { h: number } | null => {
    for (const [key, q] of Object.entries(placed)) {
      const qh = heights.get(key)
      if (qh === undefined) continue
      if (Math.abs(q.x - p.x) < NODE_W + 20 && p.y < q.y + qh + ROW_GAP && q.y < p.y + h + ROW_GAP) return { ...q, h: qh }
    }
    return null
  }
  // Readers before what they read: place in reverse dependency order so a chain unrolls leftwards.
  const d = depths(graph)
  missing.sort((a, b) => (d.get(a.key) ?? 1) - (d.get(b.key) ?? 1))
  for (const n of missing) {
    const reader = graph.edges.find(e => e.from.node === n.key && placed[e.to.node])
    let p: XY = reader
      ? { x: placed[reader.to.node].x - COLUMN, y: placed[reader.to.node].y }
      : tidy[n.key] ?? { x: 0, y: 0 }
    // Down past whatever is in the way, until the node fits.
    const h = nodeHeight(n)
    for (let i = 0, o = overlap(p, h); i < 60 && o; i++, o = overlap(p, h)) p = { x: p.x, y: o.y + o.h + ROW_GAP }
    placed[n.key] = p
  }
  return placed
}

/** The layout with every key moved by an edit (a hoisted value, a renamed local) carried to its new key. */
export function renameKeys(positions: Record<string, XY>, renames: { from: string; to: string }[]): Record<string, XY> {
  if (!renames.length) return positions
  const out: Record<string, XY> = {}
  for (const [key, p] of Object.entries(positions)) {
    let k = key
    for (const r of renames) if (k === r.from || k.startsWith(r.from + '/')) k = r.to + k.slice(r.from.length)
    out[k] = p
  }
  return out
}
