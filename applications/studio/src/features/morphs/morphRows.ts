import { AnimatedModel, ModelNode, isInBetweenName } from 'cleo'
import type { Node } from 'cleo'

// The models with morphs under a node, and the morph names they share: what the Model tab's Morphs section and
// the node inspector's Morphs slot list. A character's head, teeth and lashes are often separate models with the
// same morph names; a row stands for the name on all of them. Engine-light, so it is unit-testable.

/** Every model at or under `root` whose mesh has morphs (editor-owned helpers left out). */
export function morphModelsOf(root: Node | null | undefined): ModelNode[] {
  const out: ModelNode[] = []
  const walk = (n: Node) => {
    if (n.isEditorOwned) return
    if (n instanceof ModelNode && n.model instanceof AnimatedModel && n.model.morphTargets) out.push(n)
    for (const c of n.children) walk(c)
  }
  if (root) walk(root)
  return out
}

/**
 * The morph names of `models`, each once, in first-seen order. A morph's in-between shapes (`smile@50` beside
 * `smile`) are left out: they follow their morph's weight.
 */
export function morphNamesOf(models: readonly ModelNode[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const m of models) for (const n of m.morphNames) if (!seen.has(n)) { seen.add(n); out.push(n) }
  return out.filter(n => !isInBetweenName(n, seen))
}

/** `names` matching `query`: every word of it, case ignored, anywhere in the name (`mouth left` finds mouthSmileLeft). */
export function filterMorphNames(names: readonly string[], query: string): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...names]
  return names.filter(n => { const l = n.toLowerCase(); return words.every(w => l.includes(w)) })
}

/** The morph defaults of every model with `name`, set to `weight` (0 drops it), as new objects. */
export function withMorphDefault(models: readonly ModelNode[], name: string, weight: number): void {
  for (const m of models) {
    if (!(m.model instanceof AnimatedModel) || !m.morphNames.includes(name)) continue
    const next = { ...m.model.morphDefaults }
    if (weight === 0) delete next[name]
    else next[name] = weight
    m.model.morphDefaults = next
  }
}

/** Each model's morph defaults, to restore (undo). */
export function morphDefaultsOf(models: readonly ModelNode[]): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>()
  for (const m of models) if (m.model instanceof AnimatedModel) out.set(m.id, { ...m.model.morphDefaults })
  return out
}

/**
 * The morph defaults a model asset's serialized subtree holds, by name, joined across its models (each model of
 * a character means the same face by a name). For pushing an edit to placed copies, which a morph-default change
 * does not rebuild (assetHash NON_STRUCTURAL_KEYS).
 */
export function assetMorphDefaults(nodeJson: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return
    const d = n.model?.morphDefaults
    if (d && typeof d === 'object') for (const [k, v] of Object.entries(d)) if (typeof v === 'number') out[k] = v
    for (const c of n.children ?? []) walk(c)
  }
  walk(nodeJson)
  return out
}

/** `defaults` kept to the morphs a mesh has. */
export function defaultsFor(defaults: Record<string, number>, names: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const n of names) if (defaults[n] !== undefined && defaults[n] !== 0) out[n] = defaults[n]
  return out
}

/** Each morph name's first model, for reading a row's value without a search per row. */
export function morphOwners(models: readonly ModelNode[]): Map<string, ModelNode> {
  const out = new Map<string, ModelNode>()
  for (const m of models) for (const n of m.morphNames) if (!out.has(n)) out.set(n, m)
  return out
}

const stamps = new WeakMap<object, number>()
let nextStamp = 0
const stampOf = (o: object): number => {
  let s = stamps.get(o)
  if (s === undefined) stamps.set(o, s = ++nextStamp)
  return s
}

/**
 * What the Morphs rows show, as a string that changes when any of it does: the models (a rebuild or an undo
 * makes new ones), their meshes, their defaults (replaced, never mutated: withMorphDefault) and their held values.
 * A scene change that leaves it alone (a part moved) need not re-render the rows: a head can have 600 of them,
 * and re-rendering them on every step of a gizmo drag took seconds.
 */
export function morphRowsSignature(models: readonly ModelNode[]): string {
  let out = ''
  for (const m of models) {
    out += `${stampOf(m)}:${stampOf(m.model)}`
    if (m.model instanceof AnimatedModel) out += `:${stampOf(m.model.morphDefaults)}`
    for (const [name, weight] of m.morphOverrides) out += `|${name}=${weight}`
    out += ';'
  }
  return out
}
