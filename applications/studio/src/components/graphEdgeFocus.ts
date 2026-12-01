import { useCallback, useMemo, useState } from 'react'
import type { Edge, EdgeMarkerType, Node } from '@xyflow/react'

// Which lines of a graph canvas are lit. Every line is drawn faint and unlabelled (graphEdges.css), so a dense
// machine reads as its states; the lines touching the hovered node and the selected ones light up in the accent and
// show their labels. Used by MachineGraph (every state machine Studio edits) and the asset reference graph.

/** The class a lit line's edge carries (its `<g class="react-flow__edge …">`); graphEdges.css styles it. */
export const LIT_EDGE_CLASS = 'cleo-edge--lit'

export interface EdgeFocus {
  /** Nodes whose every line is lit: the hovered one and the selected ones. */
  nodes: ReadonlySet<string>
  /** Lines lit on their own, by edge id (a hovered or selected reroute point stands for its line). */
  lines: ReadonlySet<string>
}

/** How a lit line is painted. */
export interface LitPaint {
  stroke: string
  /** Label text colour, when the canvas's own is too quiet to read once lit. */
  label?: string
}

/** Sorts node ids into the focus: an id `lineOf` claims stands for that line, the rest for their nodes. */
export function edgeFocus(ids: Iterable<string>, lineOf?: (id: string) => string | null): EdgeFocus {
  const nodes = new Set<string>()
  const lines = new Set<string>()
  for (const id of ids) {
    const line = lineOf?.(id) ?? null
    if (line !== null) lines.add(line)
    else nodes.add(id)
  }
  return { nodes, lines }
}

export const isLitEdge = (edge: Edge, focus: EdgeFocus): boolean =>
  focus.nodes.has(edge.source) || focus.nodes.has(edge.target) || focus.lines.has(edge.id)

const recolour = (marker: EdgeMarkerType | undefined, color: string): EdgeMarkerType | undefined =>
  marker && typeof marker === 'object' ? { ...marker, color } : marker

/**
 * The edges as drawn: a lit one is a copy carrying LIT_EDGE_CLASS, the accent stroke and matching arrowheads (a
 * selected line keeps its own stroke); every other edge is passed through as the same object, so xyflow redraws
 * only the lines whose state changed.
 */
export function focusEdges<E extends Edge>(edges: E[], focus: EdgeFocus, paint: LitPaint): E[] {
  if (focus.nodes.size === 0 && focus.lines.size === 0) return edges
  return edges.map(e => {
    if (!isLitEdge(e, focus)) return e
    const stroke = e.selected && typeof e.style?.stroke === 'string' ? e.style.stroke : paint.stroke
    return {
      ...e,
      className: e.className ? `${e.className} ${LIT_EDGE_CLASS}` : LIT_EDGE_CLASS,
      style: { ...e.style, stroke },
      markerEnd: recolour(e.markerEnd, stroke),
      markerStart: recolour(e.markerStart, stroke),
      ...(paint.label ? { labelStyle: { ...e.labelStyle, fill: paint.label } } : {}),
    }
  })
}

const SEP = '\u0000'

/**
 * The focus of a canvas: the node under the pointer plus every selected node (`nodes` is the canvas's node state).
 * Spread `onNodeMouseEnter`/`onNodeMouseLeave` onto `<ReactFlow>`; `hovering` is true while a node is under the
 * pointer, when the canvas dims the unlit lines further. `lineOf` must be stable (module scope or memoised).
 */
export function useEdgeFocus(nodes: readonly Node[], lineOf?: (id: string) => string | null) {
  const [hovered, setHovered] = useState<string | null>(null)
  // A string, so the focus holds still while a drag rewrites node positions every frame.
  const selected = useMemo(() => nodes.filter(n => n.selected).map(n => n.id).join(SEP), [nodes])
  // A node deleted under the pointer never reports leaving it.
  const hovering = hovered !== null && nodes.some(n => n.id === hovered)
  const focus = useMemo(
    () => edgeFocus([...(hovering ? [hovered!] : []), ...(selected ? selected.split(SEP) : [])], lineOf),
    [hovered, hovering, selected, lineOf],
  )
  const onNodeMouseEnter = useCallback((_: unknown, node: Node) => setHovered(node.id), [])
  const onNodeMouseLeave = useCallback((_: unknown, node: Node) => setHovered(h => (h === node.id ? null : h)), [])
  return { focus, hovering, onNodeMouseEnter, onNodeMouseLeave }
}
