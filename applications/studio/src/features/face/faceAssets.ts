import { autoFaceProfile, parseFaceProfile, type FaceProfile } from 'cleo'
import type { Node } from 'cleo'
import { MODEL_ID_VAR, LEGACY_MODEL_ID_VAR } from '../../utils/models'

// A model asset's face (engine animation/faceProfile.ts): stored on the asset's root node as `face`, so it travels
// with every placement into scenes, templates and the published game, and the root's FaceController drives the
// morph models under it. Imported characters get one from their morph names; a skeleton can hold a default for the
// characters on it that have none (RigAsset.face). Engine-light, so it is unit-testable.

/** Every morph name the models of an asset's serialized subtree have, each once. */
export function morphNamesOfJson(nodeJson: unknown): string[] {
  const out = new Set<string>()
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return
    const names = n.model?.morphs?.names
    if (Array.isArray(names)) for (const name of names) if (typeof name === 'string') out.add(name)
    for (const c of n.children ?? []) walk(c)
  }
  walk(nodeJson)
  return [...out]
}

/** The face an asset's root carries, or null. */
export function faceOfAsset(asset: { nodeJson?: any } | null | undefined): FaceProfile | null {
  return parseFaceProfile(asset?.nodeJson?.face)
}

/** `asset` with its root carrying `face` (none with null). The same asset when that changes nothing. */
export function assetWithFace<T extends { nodeJson: any }>(asset: T, face: FaceProfile | null): T {
  const had = asset.nodeJson?.face
  if (JSON.stringify(had ?? null) === JSON.stringify(face ?? null)) return asset
  const { face: _old, ...rest } = asset.nodeJson ?? {}
  return { ...asset, nodeJson: face ? { ...rest, face } : rest }
}

/**
 * The face an imported asset starts with: the one it carries, else one from its morph names, else its skeleton's
 * default. Null when none of those gives one (morphs that are not a face, or none).
 */
export function importedFace(asset: { nodeJson: any }, rigFace?: unknown): FaceProfile | null {
  return faceOfAsset(asset) ?? autoFaceProfile(morphNamesOfJson(asset.nodeJson)) ?? parseFaceProfile(rigFace)
}

/**
 * Give every placed copy under `root` the face its model asset carries now (a face is not structural: changing it
 * rebuilds no copy). Returns how many copies changed.
 */
export function applyAssetFaces(root: Node, models: readonly { id: string; nodeJson?: any }[]): number {
  let changed = 0
  const walk = (n: Node) => {
    const id = n.getVariable(MODEL_ID_VAR) ?? n.getVariable(LEGACY_MODEL_ID_VAR)
    if (typeof id === 'string') {
      const asset = models.find(m => m.id === id)
      if (asset) {
        const face = faceOfAsset(asset)
        if (JSON.stringify(n.faceProfile ?? null) !== JSON.stringify(face ?? null)) { n.faceProfile = face; changed++ }
      }
    }
    for (const c of n.children) walk(c)
  }
  walk(root)
  return changed
}
