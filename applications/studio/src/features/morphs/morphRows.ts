import { AnimatedModel, ModelNode } from 'cleo'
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

/** The morph names of `models`, each once, in first-seen order. */
export function morphNamesOf(models: readonly ModelNode[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const m of models) for (const n of m.morphNames) if (!seen.has(n)) { seen.add(n); out.push(n) }
  return out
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
