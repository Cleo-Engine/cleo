import { controlOfMorph } from 'cleo'
import type { Node } from 'cleo'
import { MODEL_ID_VAR, LEGACY_MODEL_ID_VAR } from '../../utils/models'
import { buildFaceAsset, fittingFace, morphNamesOfJson, type FaceAsset } from '../../utils/faces'

// What links models and skeletons to faces (utils/faces.ts), and how an import gets one. A MODEL asset names the
// face its morphs follow (`faceAsset` on its root's JSON), so every NPC head made with the same morph names shares
// one face; a SKELETON names a default (`RigAsset.face`) for the models on it that name none. A placed copy carries
// the link on its root (`Node.faceAsset`), which a Face node set to Automatic uses. Engine-light, so it is
// unit-testable.

/** The face a model asset's morphs follow, or null. */
export function faceLinkOf(asset: { nodeJson?: any } | null | undefined): string | null {
  const id = asset?.nodeJson?.faceAsset
  return typeof id === 'string' && id ? id : null
}

/** `asset` linked to the face `id` (none with null). The same asset when that changes nothing. */
export function assetWithFaceLink<T extends { nodeJson: any }>(asset: T, id: string | null): T {
  if (faceLinkOf(asset) === (id || null)) return asset
  const { faceAsset: _old, ...rest } = asset.nodeJson ?? {}
  return { ...asset, nodeJson: id ? { ...rest, faceAsset: id } : rest }
}

/** The face a skeleton names as its default, or null (an older skeleton's embedded face is not a link). */
export function rigFaceOf(rig: { face?: unknown } | null | undefined): string | null {
  return typeof rig?.face === 'string' && rig.face ? rig.face : null
}

/** The face a placed copy of `asset` follows: its own link, else its skeleton's default. */
export function placedFaceOf(asset: { nodeJson?: any; rigId?: string } | null | undefined, rigs: readonly { id: string; face?: unknown }[]): string | null {
  return faceLinkOf(asset) ?? rigFaceOf(rigs.find(r => r.id === asset?.rigId))
}

/**
 * Give every placed copy under `root` the face link its model asset (or skeleton) names now: a link is not
 * structural, so changing it rebuilds no copy. Returns how many copies changed.
 */
export function applyFaceLinks(root: Node, models: readonly { id: string; nodeJson?: any; rigId?: string }[], rigs: readonly { id: string; face?: unknown }[]): number {
  let changed = 0
  const walk = (n: Node) => {
    const id = n.getVariable(MODEL_ID_VAR) ?? n.getVariable(LEGACY_MODEL_ID_VAR)
    if (typeof id === 'string') {
      const asset = models.find(m => m.id === id)
      if (asset) {
        const link = placedFaceOf(asset, rigs)
        if (n.faceAsset !== link) { n.faceAsset = link; changed++ }
      }
    }
    for (const c of n.children) walk(c)
  }
  walk(root)
  return changed
}

/**
 * The face an imported model should follow: the one it already names; else an existing face that fits its morph
 * names (a second head from the same generator); else a new face made from them (`created`, to add to the
 * project). Null link when its morphs are not a face's (it then follows its skeleton's default, if any).
 */
export function importedFaceLink(asset: { nodeJson: any; name?: string }, faces: readonly FaceAsset[]): { link: string | null; created?: FaceAsset } {
  const own = faceLinkOf(asset)
  if (own) return { link: own }
  const names = morphNamesOfJson(asset.nodeJson)
  if (!names.some(n => controlOfMorph(n))) return { link: null }
  const fit = fittingFace(faces, names)
  if (fit) return { link: fit.id }
  const created = buildFaceAsset(`${asset.name ?? 'Model'} Face`, names)
  return Object.keys(created.controls).length ? { link: created.id, created } : { link: null }
}

/**
 * Clip curves named after a morph that the face makes from one control alone (`AK_25_JawOpen` for `jawOpen`),
 * renamed to the control: what makes an imported clip play on every face, not only on heads with these morph
 * names. Other curves are kept as they are. The same clips when none changes.
 */
export function curvesAsControls<T extends { curves?: { name: string }[] }>(clips: T[], face: FaceAsset | null | undefined): T[] {
  if (!face) return clips
  const control = new Map<string, string>()
  for (const [name, c] of Object.entries(face.controls)) {
    if (c.morphs?.length !== 1 || c.poses?.length || c.controls?.length || c.response) continue
    const [morph, w] = c.morphs[0]
    if (w !== 1 || morph === name) continue
    // Two controls move it: which one the curve meant is not known, so it stays a morph curve.
    control.set(morph, control.has(morph) ? '' : name)
  }
  let any = false
  const out = clips.map(clip => {
    if (!clip.curves?.some(c => control.get(c.name))) return clip
    any = true
    return { ...clip, curves: clip.curves.map(c => (control.get(c.name) ? { ...c, name: control.get(c.name)! } : c)) }
  })
  return any ? out : clips
}

/**
 * A face from the face a model or skeleton carried before faces were assets (`{ version: 1, slots }` on the model's
 * root or the skeleton): its slots as controls, its look and life kept. Null for anything else.
 */
export function faceFromOldProfile(old: unknown, name: string): FaceAsset | null {
  const o = old as { version?: unknown; slots?: Record<string, { morphs?: unknown }>; life?: any; gaze?: unknown; headFollow?: unknown; bones?: any } | null
  if (!o || typeof o !== 'object' || o.version !== 1 || !o.slots || typeof o.slots !== 'object') return null
  const face = buildFaceAsset(name)
  for (const [slot, b] of Object.entries(o.slots)) {
    const morphs = Array.isArray(b?.morphs) ? (b.morphs as unknown[]).filter((m): m is [string, number] => Array.isArray(m) && typeof m[0] === 'string' && typeof m[1] === 'number') : []
    if (morphs.length) face.controls[slot] = { morphs: morphs.map(([n, w]) => [n, w]) }
  }
  const look: NonNullable<FaceAsset['look']> = {}
  if (o.gaze === 'bones' || o.gaze === 'morphs') look.gaze = o.gaze
  if (typeof o.headFollow === 'number') look.follow = o.headFollow
  if (o.bones && typeof o.bones === 'object') look.bones = { ...o.bones }
  if (Object.keys(look).length) face.look = look
  if (o.life && typeof o.life === 'object') {
    const life = { ...(o.life.blink === false ? { blink: false } : {}), ...(o.life.eyes === false ? { eyes: false } : {}) }
    if (Object.keys(life).length) face.life = life
  }
  return face
}

/**
 * Models and skeletons that carry a face from before faces were assets, moved onto face assets and links. Null
 * when nothing carries one.
 */
export function migrateOldFaces<M extends { id: string; name: string; nodeJson: any }, R extends { id: string; name: string; face?: unknown }>(models: readonly M[], rigs: readonly R[]): { models: M[]; rigs: R[]; created: FaceAsset[] } | null {
  const created: FaceAsset[] = []
  let touched = false
  const nextModels = models.map(m => {
    const face = faceFromOldProfile(m.nodeJson?.face, `${m.name} Face`)
    if (!face) return m
    touched = true
    created.push(face)
    const { face: _old, ...rest } = m.nodeJson
    return { ...m, nodeJson: { ...rest, faceAsset: face.id } }
  })
  const nextRigs = rigs.map(r => {
    const face = faceFromOldProfile(r.face, `${r.name} Face`)
    if (!face) return r
    touched = true
    created.push(face)
    return { ...r, face: face.id }
  })
  return touched ? { models: nextModels, rigs: nextRigs, created } : null
}

/** Whether a model asset brings a face: it links one, its skeleton names one, or its morph names make one. */
export function isFaceBearing(asset: { nodeJson?: any; rigId?: string }, rigs: readonly { id: string; face?: unknown }[]): boolean {
  if (placedFaceOf(asset, rigs)) return true
  return morphNamesOfJson(asset.nodeJson).some(n => controlOfMorph(n))
}

/**
 * Where a Face node goes for a face-bearing model just placed as `placed` under `parent`: the character's root (the
 * template being edited, or a Character node it was put in), else the placed model itself. Null when a Face node
 * already drives it (one under it or under any of its ancestors).
 */
export function faceHolderFor(placed: Node, parent: Node, templateRoot: Node | null): Node | null {
  for (let n: Node | null = placed; n; n = n.parent) if (n.children.some(c => c.nodeType === 'face')) return null
  if (templateRoot) for (let n: Node | null = parent; n; n = n.parent) if (n === templateRoot) return templateRoot
  return parent.nodeType === 'character' ? parent : placed
}

/**
 * A preview character's face (a clip, skeleton or blend space tab's): a Face node under the preview's holder, owned
 * by the editor with it, so face curves and the face's look show on the preview as they will in the application.
 */
export function addPreviewFace(holder: Node, make: () => Node): void {
  if (!holder.children.some(c => c.nodeType === 'face')) holder.addChild(make())
}
