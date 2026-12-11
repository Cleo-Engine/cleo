import { describe, expect, it } from 'vitest'
import {
  NO_PARTS, addParts, allParts, clickPart, defaultPartName, extractRefusal, hideToggle, hoverToShow, invertParts, isCovered, isolatePlan,
  materialKeyOf, nodeSelectionFor, partLabel, partRows, partsSummary, partsWithMaterial, perPartPlan, pruneParts, rangeSelect,
  rendererParts, reselectAfterRebuild, resolveExternalSelect, savePlan, type PartIndex, type PartMesh,
} from '../src/features/models/partSelection'

// The model tab's part selection, as data: what a click, a Shift-click or Ctrl+A selects, what the node selection and
// the outline make of it, what a save or an extract takes, and what Shift+H hides.

const mesh = (nodeId: string, opts: Partial<PartMesh> & { subs?: [string, number][] } = {}): PartMesh => {
  const subs = opts.subs ?? []
  return {
    nodeId, name: opts.name ?? nodeId, depth: opts.depth ?? 0, parentMeshId: opts.parentMeshId ?? null,
    triangles: opts.triangles ?? (subs.length ? subs.reduce((n, [, t]) => n + t, 0) : 10),
    materialKeys: subs.length ? subs.map(([k]) => k) : (opts.materialKeys ?? ['plain']),
    submeshes: subs.map(([k, t], i) => ({ index: i, triangles: t, materialKey: k, name: `${k} ${i}`, hidden: false })),
    hidden: opts.hidden ?? false,
  }
}

/** A car: a body drawn in paint, glass and chrome; wheels under it (one material each); a lone seat. */
const car = (): PartIndex => [
  mesh('body', { subs: [['paint', 100], ['glass', 20], ['chrome', 5]] }),
  mesh('wheelL', { depth: 1, parentMeshId: 'body', materialKeys: ['rubber'], triangles: 40 }),
  mesh('wheelR', { depth: 1, parentMeshId: 'body', materialKeys: ['rubber'], triangles: 40 }),
  mesh('seat', { materialKeys: ['glass'], triangles: 30 }),
]

describe('clicking parts', () => {
  const glass = { nodeId: 'body', submesh: 1 }
  const seat = { nodeId: 'seat' }

  it('replaces, toggles and adds, keeping the clicked one as the primary', () => {
    const one = clickPart(NO_PARTS, glass, 'replace')
    expect(one).toEqual({ parts: [glass], primary: glass })
    const two = clickPart(one, seat, 'toggle')
    expect(two).toEqual({ parts: [glass, seat], primary: seat })
    expect(clickPart(two, seat, 'toggle')).toEqual({ parts: [glass], primary: glass })
    expect(clickPart(two, glass, 'add')).toEqual({ parts: [glass, seat], primary: glass })
  })

  it('clears on empty space, but keeps the selection when a modifier was held', () => {
    const one = clickPart(NO_PARTS, glass, 'replace')
    expect(clickPart(one, null, 'replace')).toEqual(NO_PARTS)
    expect(clickPart(one, null, 'toggle')).toBe(one)
    expect(clickPart(one, null, 'add')).toBe(one)
  })

  it('selects the rows between the anchor and the click, adding to the selection with Ctrl', () => {
    const index = car()
    expect(partRows(index).map(r => `${r.nodeId}#${r.submesh ?? '*'}`))
      .toEqual(['body#*', 'body#0', 'body#1', 'body#2', 'wheelL#*', 'wheelR#*', 'seat#*'])
    const range = rangeSelect(index, NO_PARTS, { nodeId: 'body', submesh: 2 }, { nodeId: 'wheelR' }, false)
    expect(range.parts).toEqual([{ nodeId: 'body', submesh: 2 }, { nodeId: 'wheelL' }, { nodeId: 'wheelR' }])
    expect(range.primary).toEqual({ nodeId: 'wheelR' })
    const more = rangeSelect(index, { parts: [seat], primary: seat }, { nodeId: 'wheelL' }, { nodeId: 'wheelR' }, true)
    expect(more.parts).toEqual([seat, { nodeId: 'wheelL' }, { nodeId: 'wheelR' }])
    expect(rangeSelect(index, NO_PARTS, null, seat, false)).toEqual({ parts: [seat], primary: seat })
  })

  it('adds what a box takes, once, skipping what a selected whole mesh already holds', () => {
    const index = car()
    const sel = { parts: [{ nodeId: 'body' }], primary: { nodeId: 'body' } }
    const boxed = addParts(index, sel, [{ nodeId: 'body', submesh: 1 }, { nodeId: 'wheelL' }, seat, seat])
    expect(boxed).toEqual({ parts: [{ nodeId: 'body' }, seat], primary: seat })
    // Nothing new: the selection stays as it was.
    expect(addParts(index, boxed, [{ nodeId: 'wheelR' }])).toBe(boxed)
    expect(addParts(index, NO_PARTS, [glass, { nodeId: 'body', submesh: 2 }]))
      .toEqual({ parts: [glass, { nodeId: 'body', submesh: 2 }], primary: { nodeId: 'body', submesh: 2 } })
  })

  it('selects every top mesh with Ctrl+A, and inverts per mesh', () => {
    const index = car()
    expect(allParts(index).parts).toEqual([{ nodeId: 'body' }, { nodeId: 'seat' }])
    const inverted = invertParts(index, { parts: [glass, { nodeId: 'wheelL' }], primary: glass })
    expect(inverted.parts).toEqual([{ nodeId: 'body', submesh: 0 }, { nodeId: 'body', submesh: 2 }, { nodeId: 'wheelR' }, seat])
    expect(invertParts(index, allParts(index)).parts).toEqual([])
  })
})

describe('materials', () => {
  it('names the material of a part, and nothing for a mesh drawn in several', () => {
    const index = car()
    expect(materialKeyOf(index, { nodeId: 'body', submesh: 1 })).toBe('glass')
    expect(materialKeyOf(index, { nodeId: 'seat' })).toBe('glass')
    expect(materialKeyOf(index, { nodeId: 'body' })).toBeNull()
  })

  it('selects every part drawn with a material: sub-meshes, or whole meshes drawn in it alone', () => {
    expect(partsWithMaterial(car(), 'glass')).toEqual([{ nodeId: 'body', submesh: 1 }, { nodeId: 'seat' }])
    expect(partsWithMaterial(car(), 'rubber')).toEqual([{ nodeId: 'wheelL' }, { nodeId: 'wheelR' }])
  })
})

describe('the node selection and the outline', () => {
  it('is the model with no parts; whole meshes move; a sub-mesh selects its mesh with the gizmo off', () => {
    expect(nodeSelectionFor(NO_PARTS, 'root')).toEqual({ ids: ['root'], primary: 'root', gizmo: true })
    const wheels = { parts: [{ nodeId: 'wheelL' }, { nodeId: 'wheelR' }], primary: { nodeId: 'wheelR' } }
    expect(nodeSelectionFor(wheels, 'root')).toEqual({ ids: ['wheelL', 'wheelR'], primary: 'wheelR', gizmo: true })
    const mixed = { parts: [{ nodeId: 'seat' }, { nodeId: 'body', submesh: 1 }], primary: { nodeId: 'body', submesh: 1 } }
    expect(nodeSelectionFor(mixed, 'root')).toEqual({ ids: ['seat', 'body'], primary: 'body', gizmo: false })
  })

  it('outlines a sub-mesh alone, and never the hovered part once it is selected', () => {
    const sel = { parts: [{ nodeId: 'body', submesh: 1 }, { nodeId: 'seat' }], primary: { nodeId: 'body', submesh: 1 } }
    expect(rendererParts(sel)).toEqual({
      parts: [{ nodeId: 'body', submeshes: [1] }, { nodeId: 'seat' }], primary: { nodeId: 'body', submeshes: [1] },
    })
    const index = car()
    expect(hoverToShow(index, { nodeId: 'seat' }, sel)).toBeNull()
    expect(hoverToShow(index, { nodeId: 'body', submesh: 0 }, sel)).toEqual({ nodeId: 'body', submeshes: [0] })
    // A wheel is part of the body when the body is selected whole.
    expect(isCovered(index, { parts: [{ nodeId: 'body' }], primary: null }, { nodeId: 'wheelL' })).toBe(true)
    expect(hoverToShow(index, { nodeId: 'gone' }, sel)).toBeNull()
  })

  it('reads a node selection made elsewhere as whole meshes, and nothing else', () => {
    const index = car()
    expect(resolveExternalSelect(index, ['wheelL', 'camera', 'seat'], 'seat'))
      .toEqual({ parts: [{ nodeId: 'wheelL' }, { nodeId: 'seat' }], primary: { nodeId: 'seat' } })
    expect(resolveExternalSelect(index, ['root'], 'root')).toEqual(NO_PARTS)
    expect(resolveExternalSelect(index, [], null)).toEqual(NO_PARTS)
  })

  it('brings back a sub-mesh an undo re-selected through null, only for its node and only soon', () => {
    const sel = { parts: [{ nodeId: 'body', submesh: 2 }], primary: { nodeId: 'body', submesh: 2 } }
    expect(reselectAfterRebuild({ sel, at: 1000 }, 'body', 1500)).toBe(sel)
    expect(reselectAfterRebuild({ sel, at: 1000 }, 'seat', 1500)).toBeNull()
    expect(reselectAfterRebuild({ sel, at: 1000 }, 'body', 9000)).toBeNull()
    expect(reselectAfterRebuild(null, 'body', 1500)).toBeNull()
  })

  it('drops parts that went, and reads a sub-mesh of a one-range mesh as the mesh', () => {
    const index = car()
    const pruned = pruneParts(index, {
      parts: [{ nodeId: 'gone' }, { nodeId: 'seat', submesh: 0 }, { nodeId: 'body', submesh: 7 }, { nodeId: 'body', submesh: 0 }],
      primary: { nodeId: 'gone' },
    })
    expect(pruned).toEqual({ parts: [{ nodeId: 'seat' }, { nodeId: 'body', submesh: 0 }], primary: { nodeId: 'body', submesh: 0 } })
  })
})

describe('saving parts as models', () => {
  it('takes each node once: sub-meshes together, a whole mesh with what is under it', () => {
    const index = car()
    const sel = {
      parts: [{ nodeId: 'body', submesh: 2 }, { nodeId: 'body', submesh: 1 }, { nodeId: 'seat' }, { nodeId: 'wheelL' }],
      primary: null,
    }
    expect(savePlan(index, sel)).toEqual([
      { nodeId: 'body', submeshes: [1, 2] }, { nodeId: 'wheelL', submeshes: null }, { nodeId: 'seat', submeshes: null },
    ])
    // The body whole takes its wheels along: they are not listed again.
    expect(savePlan(index, { parts: [{ nodeId: 'wheelL' }, { nodeId: 'body' }], primary: null }))
      .toEqual([{ nodeId: 'body', submeshes: null }])
    // Every sub-mesh of a mesh is the mesh.
    const all = [0, 1, 2].map(i => ({ nodeId: 'body', submesh: i }))
    expect(savePlan(index, { parts: all, primary: null })).toEqual([{ nodeId: 'body', submeshes: null }])
  })

  it('splits a save into one model per part', () => {
    const index = car()
    const sel = { parts: [{ nodeId: 'body', submesh: 0 }, { nodeId: 'body', submesh: 2 }, { nodeId: 'seat' }], primary: null }
    expect(perPartPlan(index, sel)).toEqual([
      [{ nodeId: 'body', submeshes: [0] }], [{ nodeId: 'body', submeshes: [2] }], [{ nodeId: 'seat', submeshes: null }],
    ])
  })

  it('refuses to extract everything, or nothing', () => {
    const index = car()
    expect(extractRefusal(index, [])).toMatch(/Select a part/)
    expect(extractRefusal(index, savePlan(index, allParts(index)))).toMatch(/leave at least one/)
    expect(extractRefusal(index, savePlan(index, { parts: [{ nodeId: 'body' }], primary: null }))).toBeNull()
    const onlyMesh: PartIndex = [mesh('solo', { subs: [['a', 1], ['b', 1]] })]
    expect(extractRefusal(onlyMesh, [{ nodeId: 'solo', submeshes: [0] }])).toBeNull()
    expect(extractRefusal(onlyMesh, [{ nodeId: 'solo', submeshes: null }])).toMatch(/leave at least one/)
  })

  it('counts the parts and triangles a save takes, and names it after them', () => {
    const index = car()
    expect(partsSummary(index, [{ nodeId: 'body', submeshes: [1, 2] }])).toEqual({ parts: 2, triangles: 25 })
    expect(partsSummary(index, [{ nodeId: 'body', submeshes: null }])).toEqual({ parts: 1, triangles: 125 + 80 })
    expect(partLabel(index, { nodeId: 'body', submesh: 1 })).toBe('glass 1')
    expect(defaultPartName('Car', index, [{ nodeId: 'seat', submeshes: null }])).toBe('Car – seat')
    expect(defaultPartName('Car', index, [{ nodeId: 'body', submeshes: [1] }, { nodeId: 'seat', submeshes: null }])).toBe('Car – glass 1 + seat')
    expect(defaultPartName('Car', index, [{ nodeId: 'body', submeshes: [0, 1, 2] }])).toBe('Car – paint 0 + 2 more')
  })
})

describe('hiding parts', () => {
  it('shows the selection with H when all of it is hidden, else hides it', () => {
    const index = car()
    const sel = { parts: [{ nodeId: 'seat' }], primary: null }
    expect(hideToggle(index, sel)).toBe('hide')
    const hidden = index.map(m => m.nodeId === 'seat' ? { ...m, hidden: true } : m)
    expect(hideToggle(hidden, sel)).toBe('show')
    expect(hideToggle(index, NO_PARTS)).toBe('hide')
  })

  it('isolates a selection: the rest of a mesh partly selected by range, other meshes whole', () => {
    const plan = isolatePlan(car(), { parts: [{ nodeId: 'body', submesh: 1 }], primary: null })
    expect(plan.meshes).toEqual(['wheelL', 'wheelR', 'seat'])
    expect([...plan.submeshes]).toEqual([['body', [0, 2]]])
    const whole = isolatePlan(car(), { parts: [{ nodeId: 'body' }], primary: null })
    expect(whole.meshes).toEqual(['seat'])
    expect(whole.submeshes.size).toBe(0)
  })
})
