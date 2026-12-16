import { faceFit, faceFromMorphNames, parseFaceDef, STANDARD_FACE_ID } from 'cleo'
import type { FaceDef, FacePoseBone } from 'cleo'
import { cryptoRandomId } from './ids'
import { lookupPose, resolvePoseBones, type PoseAsset } from './poseAssets'

/**
 * A face as Studio keeps it: one `.face` asset each (engine: src/animation/face/faceDef.ts) — how one kind of head
 * makes the face controls: morphs by name, bone poses, other controls. Nothing embeds a copy: a Face node names one
 * by id (`face.asset`), a placed model links the one its morphs follow (`faceAsset` on its root), a skeleton names
 * its default (`RigAsset.face`), and the application resolves them through the library a published application ships as
 * `config.faces`. Engine-light, so it is unit-testable.
 */
export type FaceAsset = FaceDef

/** The drag payload a face carries from the Assets panel onto a picker. */
export const FACE_DRAG_MIME = 'text/cleo-face'

/** The built-in face every project has (made from a character's morph names): never an asset. */
export { STANDARD_FACE_ID }

/** A new face: empty, or made from a head's morph names. */
export function buildFaceAsset(name = 'Face', morphNames: readonly string[] = [], id?: string): FaceAsset {
  const faceId = id ?? cryptoRandomId()
  const made = morphNames.length ? faceFromMorphNames(morphNames, faceId, name) : null
  return made ?? { version: 2, id: faceId, name, controls: {} }
}

/** The textures a face uses itself: its wrinkle maps (the wrinkled normal map and the region mask). */
export function faceTextureIds(face: Pick<FaceAsset, 'wrinkles'>): string[] {
  const w = face.wrinkles
  return w ? [w.normal, w.mask].filter((id): id is string => !!id) : []
}

/** The faces as texture walkers read a library (`textureIds`, utils/textureStore.ts `referencedTextureIds`). */
export const facesAsTextureUsers = (faces: readonly FaceAsset[]) => faces.map(f => ({ textureIds: faceTextureIds(f) }))

/** A stored face read back through the engine's tolerant parser (null: not one). */
export function readFaceAsset(raw: unknown): FaceAsset | null {
  return parseFaceDef(raw)
}

/**
 * The faces as the application runs them: each pose binding's bones taken from the pose it names (a variant composed
 * onto its base), so an edit to the pose reaches the face; a binding whose pose is gone keeps the bones it had.
 */
export function runtimeFaces(faces: readonly FaceAsset[], poseAssets: readonly PoseAsset[]): FaceDef[] {
  return faces.map(face => {
    let touched = false
    const controls: FaceDef['controls'] = {}
    for (const [name, c] of Object.entries(face.controls)) {
      if (!c.poses?.some(p => p.ref)) { controls[name] = c; continue }
      touched = true
      controls[name] = {
        ...c,
        poses: c.poses.map(p => {
          if (!p.ref) return p
          const pose = lookupPose(poseAssets as PoseAsset[], { assetId: p.ref.asset, poseId: p.ref.pose })
          if (!pose) return p
          const bones: FacePoseBone[] = resolvePoseBones(poseAssets as PoseAsset[], pose).bones.map(b => ({
            bone: b.name,
            ...(b.rotation?.length === 4 ? { rotation: [b.rotation[0], b.rotation[1], b.rotation[2], b.rotation[3]] as [number, number, number, number] } : {}),
            ...(b.translation?.length === 3 ? { translation: [b.translation[0], b.translation[1], b.translation[2]] as [number, number, number] } : {}),
          }))
          return { ...p, bones }
        }),
      }
    }
    return touched ? { ...face, controls } : face
  })
}

/**
 * The face an imported head should follow: an existing one that fits it both ways (it binds at least 90% of the
 * head's face-like morphs, and the head has at least 90% of what it binds: a second head from the same generator),
 * else null (make one).
 */
export function fittingFace(faces: readonly FaceAsset[], morphNames: readonly string[], least = 0.9): FaceAsset | null {
  let best: FaceAsset | null = null, bestScore = 0
  for (const f of faces) {
    const fit = faceFit(f, morphNames)
    if (fit.covered < least || fit.present < least) continue
    const score = fit.covered + fit.present
    if (score > bestScore) { best = f; bestScore = score }
  }
  return best
}

/** Every morph name the models of a serialized subtree have, each once. */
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

/** Every face a serialized subtree names: its models' links (`faceAsset`) and its Face nodes' assets. */
export function faceIdsOfJson(nodeJson: unknown): string[] {
  const out = new Set<string>()
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return
    if (typeof n.faceAsset === 'string' && n.faceAsset) out.add(n.faceAsset)
    if (n.type === 'face' && typeof n.face?.asset === 'string' && n.face.asset) out.add(n.face.asset)
    for (const c of n.children ?? []) walk(c)
  }
  walk(nodeJson)
  return [...out]
}
