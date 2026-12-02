import { describe, it, expect } from 'vitest'
import { MarkerType, type Edge } from '@xyflow/react'
import { LIT_EDGE_CLASS, edgeFocus, focusEdges, isLitEdge } from '../src/components/graphEdgeFocus'

// The graph canvases draw every line faint and unlabelled, and light the lines of the hovered and selected nodes.
// What must hold: a node lights exactly the lines that touch it (a group's ported lines included, since they run
// from the group's own node), a reroute point lights its own line, and every unlit edge is passed through as the
// same object, so xyflow redraws only the lines whose state changed.

const arrow = { type: MarkerType.ArrowClosed, width: 14, height: 14 }
const edge = (id: string, source: string, target: string, extra: Partial<Edge> = {}): Edge =>
  ({ id, source, target, markerEnd: arrow, ...extra })

// Idle <-> Walk, Walk -> Locomotion (a group, ported), Any State (*) -> Hurt, Locomotion -> Idle.
const edges: Edge[] = [
  edge('Idle|Walk', 'Idle', 'Walk', { markerStart: arrow }),
  edge('Walk>Locomotion', 'Walk', 'Locomotion', { targetHandle: 'in:Walk' }),
  edge('*|Hurt', '*', 'Hurt'),
  edge('Locomotion>Idle', 'Locomotion', 'Idle', { sourceHandle: 'out:Idle' }),
]
const paint = { stroke: 'rgb(1 2 3)' }
const litIds = (ids: string[], lineOf?: (id: string) => string | null) =>
  focusEdges(edges, edgeFocus(ids, lineOf), paint).filter(e => e.className?.includes(LIT_EDGE_CLASS)).map(e => e.id)

describe('graph edge focus', () => {
  it('lights every line touching a state, both directions', () => {
    expect(litIds(['Idle'])).toEqual(['Idle|Walk', 'Locomotion>Idle'])
    expect(litIds(['Walk'])).toEqual(['Idle|Walk', 'Walk>Locomotion'])
  })

  it('lights a group by its own node: the lines leaving and entering its ports', () => {
    expect(litIds(['Locomotion'])).toEqual(['Walk>Locomotion', 'Locomotion>Idle'])
  })

  it('lights Any State\'s lines', () => {
    expect(litIds(['*'])).toEqual(['*|Hurt'])
  })

  it('unions the hovered and the selected nodes', () => {
    expect(litIds(['Hurt', 'Walk'])).toEqual(['Idle|Walk', 'Walk>Locomotion', '*|Hurt'])
  })

  it('lets a reroute point stand for its own line', () => {
    const lineOf = (id: string) => (id.startsWith('@@reroute:') ? id.slice(10, id.lastIndexOf('#')) : null)
    expect(litIds(['@@reroute:*|Hurt#0'], lineOf)).toEqual(['*|Hurt'])
    expect(isLitEdge(edges[0], edgeFocus(['@@reroute:*|Hurt#0'], lineOf))).toBe(false)
  })

  it('passes unlit edges through untouched and returns the input when nothing is focused', () => {
    expect(focusEdges(edges, edgeFocus([]), paint)).toBe(edges)
    const out = focusEdges(edges, edgeFocus(['Hurt']), paint)
    expect(out[0]).toBe(edges[0])
    expect(out[1]).toBe(edges[1])
    expect(out[3]).toBe(edges[3])
    expect(out[2]).not.toBe(edges[2])
  })

  it('paints a lit line and its arrowheads in the accent, keeping a selected line\'s own stroke', () => {
    const [lit] = focusEdges([edges[0]], edgeFocus(['Idle']), paint)
    expect(lit.style?.stroke).toBe(paint.stroke)
    expect(lit.markerEnd).toEqual({ ...arrow, color: paint.stroke })
    expect(lit.markerStart).toEqual({ ...arrow, color: paint.stroke })

    const selected = edge('Idle|Walk', 'Idle', 'Walk', { selected: true, style: { stroke: 'blue' }, className: 'x' })
    const [kept] = focusEdges([selected], edgeFocus(['Idle']), paint)
    expect(kept.style?.stroke).toBe('blue')
    expect(kept.markerEnd).toEqual({ ...arrow, color: 'blue' })
    expect(kept.className).toBe(`x ${LIT_EDGE_CLASS}`)
  })

  it('recolours a lit label only when asked', () => {
    const labelled = edge('a|b', 'a', 'b', { label: 'uses', labelStyle: { fontSize: 10, fill: 'grey' } })
    expect(focusEdges([labelled], edgeFocus(['a']), paint)[0].labelStyle).toEqual({ fontSize: 10, fill: 'grey' })
    expect(focusEdges([labelled], edgeFocus(['a']), { ...paint, label: 'white' })[0].labelStyle)
      .toEqual({ fontSize: 10, fill: 'white' })
  })
})
