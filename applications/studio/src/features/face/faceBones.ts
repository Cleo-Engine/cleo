import { faceBonesOf, type FaceLookDef } from 'cleo'

// The bones a face's look turns (engine animation/face/faceAuto.ts faceBonesOf), for the Face tab: what a
// skeleton's bones are called, and which of them the face takes for its head and eyes. Engine-light.

/** A skeleton, as far as its bone names go (a model's skin, or a rig asset's loaded one). */
export interface NamedSkeleton {
  joints: readonly { nodeIndex: number }[]
  nodeNames?: ReadonlyMap<number, string>
  morphOnly?: boolean
}

export interface FaceBoneChoices {
  /** The skeletons' bone names, each once, in skeleton order. */
  names: string[]
  /** The bones the face takes: the face's named ones, else those the names give. */
  head?: string
  eyeLeft?: string
  eyeRight?: string
}

/** The bones of `skeletons` (a morph-only stand-in has none) and the head and eyes a face with `named` takes. */
export function faceBoneChoices(skeletons: readonly NamedSkeleton[], named?: FaceLookDef['bones']): FaceBoneChoices {
  const names: string[] = []
  const seen = new Set<string>()
  const out: FaceBoneChoices = { names }
  for (const skin of skeletons) {
    if (skin.morphOnly || !skin.nodeNames) continue
    const pairs: [number, string][] = []
    for (const j of skin.joints) {
      const name = skin.nodeNames.get(j.nodeIndex)
      if (!name) continue
      pairs.push([j.nodeIndex, name])
      if (!seen.has(name)) { seen.add(name); names.push(name) }
    }
    const found = faceBonesOf(pairs, named)
    const nameOf = (node: number | undefined) => (node === undefined ? undefined : skin.nodeNames!.get(node))
    out.head ??= nameOf(found.head)
    out.eyeLeft ??= nameOf(found.eyeLeft)
    out.eyeRight ??= nameOf(found.eyeRight)
  }
  return out
}

/**
 * The skeletons of the skinned models at and under `root`; Studio's own helpers left out, unless `root` is one (a
 * preview character, all of it Studio's).
 */
export function skeletonsUnder(root: { children: readonly any[]; model?: any; isEditorOwned?: boolean } | null | undefined): NamedSkeleton[] {
  const out: NamedSkeleton[] = []
  const owned = !!root?.isEditorOwned
  const walk = (n: any) => {
    if (n?.isEditorOwned && !owned) return
    const skin = n?.model?.skin
    if (skin?.joints?.length && skin.nodeNames && !skin.morphOnly && !out.includes(skin)) out.push(skin)
    for (const c of n?.children ?? []) walk(c)
  }
  walk(root)
  return out
}
