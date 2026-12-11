// The model tab's PART selection, as plain data: which meshes of the model, and which material sub-meshes of a
// multi-material mesh, are selected, hovered and hidden, and what that means for the node selection, the outline and
// a save. No engine or React here: partIndex.ts reads a model into a PartIndex, partStore.ts holds the selection per
// tab, and everything below is pure so tests/modelPartSelection.test.ts can drive it.
//
// A PART is a mesh node of the model (`{ nodeId }`), which takes the meshes under it along, or one sub-mesh (index
// range) of a mesh drawn in several (`{ nodeId, submesh }`). A click picks the finest part under the pointer.

/** One part: a mesh node, or one material sub-mesh of it. */
export interface PartRef {
  nodeId: string
  /** A sub-mesh (material index range) of a mesh drawn in several; absent = the whole mesh and those under it. */
  submesh?: number
}

/** What is selected, and which of it the inspector shows (outlined brightest). */
export interface PartSelection {
  parts: PartRef[]
  primary: PartRef | null
}

export const NO_PARTS: PartSelection = { parts: [], primary: null }

/** One material sub-mesh of a mesh, as the Parts panel lists it. */
export interface PartSub {
  index: number
  triangles: number
  /** What it is drawn with: its material asset's id, or a key for the material itself when it is not linked. */
  materialKey: string
  /** Its material asset, when linked. */
  materialId?: string
  /** The material's name, or "Sub-mesh n". */
  name: string
  hidden: boolean
}

/** One mesh of the model. */
export interface PartMesh {
  nodeId: string
  name: string
  /** Meshes above it in the model (for indentation). */
  depth: number
  /** The nearest mesh above it, whose whole selection takes this one along. */
  parentMeshId: string | null
  /** Its own triangles. */
  triangles: number
  /** One per sub-mesh; a mesh drawn in one range has one entry and no `submeshes`. */
  materialKeys: string[]
  /** Its sub-meshes, when it is drawn in two or more; empty otherwise. */
  submeshes: PartSub[]
  /** Hidden by the editor (Node.editorHidden). */
  hidden: boolean
}

/** A model's meshes in tree order, as the Parts panel lists them. */
export type PartIndex = readonly PartMesh[]

export const partKey = (p: PartRef): string => `${p.nodeId}#${p.submesh ?? '*'}`

export const samePart = (a: PartRef | null | undefined, b: PartRef | null | undefined): boolean =>
  !!a && !!b && a.nodeId === b.nodeId && a.submesh === b.submesh

const meshOf = (index: PartIndex, nodeId: string) => index.find(m => m.nodeId === nodeId)

/** The whole mesh a part is of. */
export const wholeMeshOf = (p: PartRef): PartRef => ({ nodeId: p.nodeId })

/** The meshes above `nodeId` in the model, nearest first. */
function ancestorsOf(index: PartIndex, nodeId: string): string[] {
  const out: string[] = []
  for (let m = meshOf(index, nodeId)?.parentMeshId ?? null; m; m = meshOf(index, m)?.parentMeshId ?? null) {
    if (out.includes(m)) break
    out.push(m)
  }
  return out
}

/**
 * The selection after a click on `picked` (null: empty space). Plain replaces; Ctrl toggles it in or out; Shift adds
 * it. A modifier click on empty space keeps the selection.
 */
export function clickPart(sel: PartSelection, picked: PartRef | null, mode: 'replace' | 'toggle' | 'add'): PartSelection {
  if (!picked) return mode === 'replace' ? NO_PARTS : sel
  if (mode === 'replace') return { parts: [picked], primary: picked }
  const has = sel.parts.some(p => samePart(p, picked))
  if (has && mode === 'toggle') {
    const parts = sel.parts.filter(p => !samePart(p, picked))
    return { parts, primary: samePart(sel.primary, picked) ? (parts[parts.length - 1] ?? null) : sel.primary }
  }
  return { parts: has ? sel.parts : [...sel.parts, picked], primary: picked }
}

/**
 * Box select (Ctrl+drag in the view): `picked` added to the selection, each once, leaving out what a selected whole
 * mesh already takes. The last one added becomes the primary; nothing new keeps the selection as it is.
 */
export function addParts(index: PartIndex, sel: PartSelection, picked: readonly PartRef[]): PartSelection {
  const added: PartRef[] = []
  for (const p of picked) {
    const taken = { parts: [...sel.parts, ...added], primary: null }
    if (!isCovered(index, taken, p)) added.push(p)
  }
  if (!added.length) return sel
  return { parts: [...sel.parts, ...added], primary: added[added.length - 1] }
}

/** The rows of the Parts panel, in order: each mesh, then its sub-meshes. */
export function partRows(index: PartIndex): PartRef[] {
  const rows: PartRef[] = []
  for (const m of index) {
    rows.push({ nodeId: m.nodeId })
    for (const s of m.submeshes) rows.push({ nodeId: m.nodeId, submesh: s.index })
  }
  return rows
}

/**
 * Shift-click in the Parts panel: every row from `anchor` to `picked`, added to the selection with Ctrl held, in
 * place of it without. No anchor: `picked` alone.
 */
export function rangeSelect(index: PartIndex, sel: PartSelection, anchor: PartRef | null, picked: PartRef, additive: boolean): PartSelection {
  const rows = partRows(index)
  const a = anchor ? rows.findIndex(r => samePart(r, anchor)) : -1
  const b = rows.findIndex(r => samePart(r, picked))
  if (a < 0 || b < 0) return { parts: [picked], primary: picked }
  const span = rows.slice(Math.min(a, b), Math.max(a, b) + 1)
  const parts = additive ? [...sel.parts, ...span.filter(r => !sel.parts.some(p => samePart(p, r)))] : span
  return { parts, primary: picked }
}

/** Every mesh at the top of the model (those under them come along). */
export function allParts(index: PartIndex): PartSelection {
  const parts = index.filter(m => !m.parentMeshId).map(m => ({ nodeId: m.nodeId }))
  return { parts, primary: parts[parts.length - 1] ?? null }
}

/** Whether `part` is selected: itself, or as part of a whole mesh selected (its own or one above it). */
export function isCovered(index: PartIndex, sel: PartSelection, part: PartRef): boolean {
  const wholes = new Set(sel.parts.filter(p => p.submesh === undefined).map(p => p.nodeId))
  if (wholes.has(part.nodeId)) return true
  if (ancestorsOf(index, part.nodeId).some(id => wholes.has(id))) return true
  return part.submesh !== undefined && sel.parts.some(p => samePart(p, part))
}

/** Everything not selected now. A mesh partly selected gives its other sub-meshes. */
export function invertParts(index: PartIndex, sel: PartSelection): PartSelection {
  const parts: PartRef[] = []
  for (const m of index) {
    const whole = { nodeId: m.nodeId }
    if (isCovered(index, sel, whole)) continue
    const subs = sel.parts.filter(p => p.nodeId === m.nodeId && p.submesh !== undefined)
    // A mesh with a selected mesh somewhere under it cannot be taken whole: that would take the selected one too.
    const holdsSelected = index.some(o => o.nodeId !== m.nodeId && ancestorsOf(index, o.nodeId).includes(m.nodeId)
      && sel.parts.some(p => p.nodeId === o.nodeId))
    if (subs.length) {
      for (const s of m.submeshes) if (!subs.some(p => p.submesh === s.index)) parts.push({ nodeId: m.nodeId, submesh: s.index })
    } else if (holdsSelected) {
      for (const s of m.submeshes) parts.push({ nodeId: m.nodeId, submesh: s.index })
    } else if (!ancestorsOf(index, m.nodeId).some(id => parts.some(p => p.nodeId === id && p.submesh === undefined))) {
      parts.push(whole)
    }
  }
  return { parts, primary: parts[parts.length - 1] ?? null }
}

/** The material a part is drawn with (its key), or null for a mesh drawn with several. */
export function materialKeyOf(index: PartIndex, part: PartRef): string | null {
  const m = meshOf(index, part.nodeId)
  if (!m) return null
  if (part.submesh !== undefined) return m.materialKeys[part.submesh] ?? null
  return m.materialKeys.length && m.materialKeys.every(k => k === m.materialKeys[0]) ? m.materialKeys[0] : null
}

/** Every part drawn with the material `key`: whole meshes when all of a mesh is, else its sub-meshes. */
export function partsWithMaterial(index: PartIndex, key: string): PartRef[] {
  const out: PartRef[] = []
  for (const m of index) {
    const hits = m.materialKeys.map((k, i) => (k === key ? i : -1)).filter(i => i >= 0)
    if (!hits.length) continue
    if (hits.length === m.materialKeys.length) out.push({ nodeId: m.nodeId })
    else for (const i of hits) out.push({ nodeId: m.nodeId, submesh: i })
  }
  return out
}

/**
 * Drop what no longer exists (a mesh rebuilt or removed, a sub-mesh past its mesh's count), and read a sub-mesh of a
 * mesh drawn in one range as the whole mesh.
 */
export function pruneParts(index: PartIndex, sel: PartSelection): PartSelection {
  const fix = (p: PartRef): PartRef | null => {
    const m = meshOf(index, p.nodeId)
    if (!m) return null
    if (p.submesh === undefined) return p
    if (!m.submeshes.length) return { nodeId: p.nodeId }
    return p.submesh < m.submeshes.length ? p : null
  }
  const parts: PartRef[] = []
  for (const p of sel.parts) {
    const f = fix(p)
    if (f && !parts.some(q => samePart(q, f))) parts.push(f)
  }
  const primary = sel.primary ? fix(sel.primary) : null
  return { parts, primary: primary && parts.some(p => samePart(p, primary)) ? primary : (parts[parts.length - 1] ?? null) }
}

/**
 * The node selection a part selection stands for: what the inspector shows and the gizmo moves. Nothing selected is
 * the model itself (`rootId`). A whole mesh is its node, moved by the gizmo. A sub-mesh cannot move apart from its
 * mesh: its mesh is the selected node (the inspector edits that sub-mesh's material through it), and the gizmo is
 * off while any sub-mesh is selected.
 */
export function nodeSelectionFor(sel: PartSelection, rootId: string): { ids: string[]; primary: string; gizmo: boolean } {
  if (!sel.parts.length || !sel.primary) return { ids: [rootId], primary: rootId, gizmo: true }
  const ids = [...new Set(sel.parts.map(p => p.nodeId))]
  const primary = sel.primary.nodeId
  return { ids: ids.includes(primary) ? ids : [...ids, primary], primary, gizmo: sel.parts.every(p => p.submesh === undefined) }
}

/** A selected part as Renderer.setSelectedParts takes it (engine SelectedPart). */
export interface OutlinePart { nodeId: string; submeshes?: number[] }

const outlinePart = (p: PartRef): OutlinePart => (p.submesh === undefined ? { nodeId: p.nodeId } : { nodeId: p.nodeId, submeshes: [p.submesh] })

/** What the outline draws for the selection: each part, the primary brightest. */
export function rendererParts(sel: PartSelection): { parts: OutlinePart[]; primary: OutlinePart | null } {
  return { parts: sel.parts.map(outlinePart), primary: sel.primary ? outlinePart(sel.primary) : null }
}

/** The hovered part to outline: none when it is selected already (its outline says enough). */
export function hoverToShow(index: PartIndex, hover: PartRef | null, sel: PartSelection): OutlinePart | null {
  if (!hover || !meshOf(index, hover.nodeId)) return null
  return isCovered(index, sel, hover) ? null : outlinePart(hover)
}

/**
 * A node selection made elsewhere (the history's restore, Ctrl+A in the menu bar, the agent), as parts: each of the
 * model's meshes among `ids` whole; anything else (the model's root, a LOD preview, Studio's own nodes) is the model
 * itself, which is no parts at all.
 */
export function resolveExternalSelect(index: PartIndex, ids: readonly string[], primary: string | null): PartSelection {
  const parts = ids.filter(id => !!meshOf(index, id)).map(id => ({ nodeId: id }))
  if (primary && meshOf(index, primary) && !parts.some(p => p.nodeId === primary)) parts.push({ nodeId: primary })
  if (!parts.length) return NO_PARTS
  const main = parts.find(p => p.nodeId === primary) ?? parts[parts.length - 1]
  return { parts, primary: main }
}

/** How long after a selection was cleared from outside it may still come back (reselectAfterRebuild). */
export const RESELECT_WINDOW_MS = 2000

/**
 * The selection to restore when the node `nodeId` is selected from outside right after Studio cleared it: an undo
 * rebuilds a node and re-selects it through null (HistoryContext's restore), which would otherwise turn a selected
 * sub-mesh into its whole mesh. Null when the stash is stale or about another node.
 */
export function reselectAfterRebuild(stash: { sel: PartSelection; at: number } | null, nodeId: string | null, now: number): PartSelection | null {
  if (!stash || !nodeId || now - stash.at > RESELECT_WINDOW_MS) return null
  if (!stash.sel.primary || stash.sel.primary.nodeId !== nodeId) return null
  return stash.sel
}

// ---- saving parts as new models ------------------------------------------------------------------------------------

/** One node of a save: the whole node (`submeshes` null) or those sub-meshes of it. */
export interface PlanEntry { nodeId: string; submeshes: number[] | null }

/**
 * What a save takes, node by node in the model's order: a whole mesh once (a mesh under it comes along, so it is not
 * listed again), the sub-meshes of a mesh together, and every sub-mesh of a mesh as the whole mesh.
 */
export function savePlan(index: PartIndex, sel: PartSelection): PlanEntry[] {
  const wholes = new Set(sel.parts.filter(p => p.submesh === undefined).map(p => p.nodeId))
  const out: PlanEntry[] = []
  for (const m of index) {
    if (ancestorsOf(index, m.nodeId).some(id => wholes.has(id))) continue
    if (wholes.has(m.nodeId)) { out.push({ nodeId: m.nodeId, submeshes: null }); continue }
    const subs = [...new Set(sel.parts.filter(p => p.nodeId === m.nodeId && p.submesh !== undefined).map(p => p.submesh!))]
      .filter(i => i < Math.max(1, m.submeshes.length)).sort((a, b) => a - b)
    if (!subs.length) continue
    out.push({ nodeId: m.nodeId, submeshes: !m.submeshes.length || subs.length === m.submeshes.length ? null : subs })
  }
  return out
}

/** "One model per part": each part of the save on its own. */
export function perPartPlan(index: PartIndex, sel: PartSelection): PlanEntry[][] {
  const out: PlanEntry[][] = []
  for (const entry of savePlan(index, sel)) {
    // A whole mesh chosen whole is one model; sub-meshes chosen one by one are a model each.
    if (entry.submeshes === null) out.push([entry])
    else for (const i of entry.submeshes) out.push([{ nodeId: entry.nodeId, submeshes: [i] }])
  }
  return out
}

/** Why taking `plan` out of the model is refused (something must be left), or null. */
export function extractRefusal(index: PartIndex, plan: readonly PlanEntry[]): string | null {
  if (!plan.length) return 'Select a part first'
  const whole = new Set(plan.filter(e => e.submeshes === null).map(e => e.nodeId))
  const left = index.some(m => {
    if (whole.has(m.nodeId) || ancestorsOf(index, m.nodeId).some(id => whole.has(id))) return false
    const taken = plan.find(e => e.nodeId === m.nodeId)?.submeshes?.length ?? 0
    return taken < Math.max(1, m.submeshes.length)
  })
  return left ? null : 'That is every part of this model: leave at least one in it'
}

/** How many parts a save takes, and their triangles (a whole mesh with the meshes under it). */
export function partsSummary(index: PartIndex, plan: readonly PlanEntry[]): { parts: number; triangles: number } {
  let triangles = 0
  for (const e of plan) {
    const m = meshOf(index, e.nodeId)
    if (!m) continue
    if (e.submeshes) { for (const i of e.submeshes) triangles += m.submeshes[i]?.triangles ?? 0; continue }
    triangles += m.triangles
    for (const o of index) if (ancestorsOf(index, o.nodeId).includes(m.nodeId)) triangles += o.triangles
  }
  return { parts: plan.reduce((n, e) => n + (e.submeshes?.length ?? 1), 0), triangles }
}

/** A part's name as the Parts panel shows it: its material's for a sub-mesh, the mesh's own for a mesh. */
export function partLabel(index: PartIndex, part: PartRef): string {
  const m = meshOf(index, part.nodeId)
  if (!m) return 'Part'
  if (part.submesh !== undefined) return m.submeshes[part.submesh]?.name ?? `Sub-mesh ${part.submesh + 1}`
  return m.name || 'Mesh'
}

/** The name a new model made of `plan` is offered: `<model> – <part>`, or the first two parts, or the first and a count. */
export function defaultPartName(modelName: string, index: PartIndex, plan: readonly PlanEntry[]): string {
  const labels = plan.flatMap(e => (e.submeshes ?? [undefined]).map(i => partLabel(index, { nodeId: e.nodeId, submesh: i })))
  const unique = [...new Set(labels)]
  const what = unique.length <= 2 ? unique.join(' + ') : `${unique[0]} + ${unique.length - 1} more`
  return `${modelName} – ${what || 'Part'}`
}

// ---- hiding ----------------------------------------------------------------------------------------------------------

/** Whether a part is hidden: its mesh, or that sub-mesh of it. */
export function isPartHidden(index: PartIndex, part: PartRef): boolean {
  const m = meshOf(index, part.nodeId)
  if (!m) return false
  if (m.hidden) return true
  return part.submesh !== undefined ? !!m.submeshes[part.submesh]?.hidden : false
}

/** H: show the selection when all of it is hidden, else hide it. */
export function hideToggle(index: PartIndex, sel: PartSelection): 'hide' | 'show' {
  return sel.parts.length && sel.parts.every(p => isPartHidden(index, p)) ? 'show' : 'hide'
}

/**
 * Shift+H: what to hide so that only the selection is drawn. Per mesh: one selected whole (or under one) keeps
 * everything; one partly selected hides its other sub-meshes; the rest hide whole. A mesh hidden whole leaves the
 * meshes under it to answer for themselves (Node.editorHidden is not inherited).
 */
export function isolatePlan(index: PartIndex, sel: PartSelection): { meshes: string[]; submeshes: Map<string, number[]> } {
  const meshes: string[] = []
  const submeshes = new Map<string, number[]>()
  for (const m of index) {
    if (isCovered(index, sel, { nodeId: m.nodeId })) continue
    const subs = sel.parts.filter(p => p.nodeId === m.nodeId && p.submesh !== undefined).map(p => p.submesh!)
    if (subs.length) submeshes.set(m.nodeId, m.submeshes.map(s => s.index).filter(i => !subs.includes(i)))
    else meshes.push(m.nodeId)
  }
  return { meshes, submeshes }
}
