import { CameraNode, FaceNode, faceBonesOf, faceFit, controlOfMorph, Vec, type FaceDef, type Node, type Scene, type ModelNode } from 'cleo'
import { framePreviewCamera, previewBounds } from '../demoScene/createAnimationEditorScene'
import { morphNamesOfJson } from '../../utils/faces'
import { faceLinkOf, rigFaceOf } from './faceAssets'

// The Face tab's preview: a character the face is tried on, under an editor-owned holder, with an editor-owned Face
// node set to the face, framed on its head. Engine-light helpers; the tab's hook (hooks/useFaceEditor.ts) builds the
// scene and swaps the character.

/**
 * The models a face can be tried on, best first: those that follow it, those whose skeleton's default it is, then
 * any other with face-like morphs or a skeleton with a head bone (a face may be built for a head before it is
 * linked).
 */
export function facePreviewCandidates<M extends { id: string; name: string; nodeJson: any; rigId?: string }>(
  faceId: string, models: readonly M[], rigs: readonly { id: string; face?: unknown }[], face?: Pick<FaceDef, 'controls'> | null,
): M[] {
  const rank = (m: M): [number, number] => {
    if (faceLinkOf(m) === faceId) return [0, 0]
    if (!faceLinkOf(m) && rigFaceOf(rigs.find(r => r.id === m.rigId)) === faceId) return [1, 0]
    const names = morphNamesOfJson(m.nodeJson)
    if (!names.some(n => controlOfMorph(n))) return [3, 0]
    // Of the rest, those with more of what the face binds first: the head a new face was made from leads.
    return [2, face ? -faceFit(face, names).present : 0]
  }
  return models.map(m => ({ m, r: rank(m) })).filter(x => x.r[0] < 3)
    .sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.m.name.localeCompare(b.m.name)).map(x => x.m)
}

/** The preview holder's Face node, made (set to `faceId`) when it has none. */
export function previewFaceNode(holder: Node, faceId: string): FaceNode {
  let face = holder.children.find(c => c.nodeType === 'face') as FaceNode | undefined
  if (!face) { face = new FaceNode('Face'); holder.addChild(face) }
  face.asset = faceId
  return face
}

/**
 * Where the face is on a preview character, world space: its head bone (the bone's place carried into the drawn
 * mesh's frame, which an export in other units than its skeleton scales), else the top of the character.
 */
export function faceFocus(holder: Node): { center: number[]; radius: number } | null {
  let found: { center: number[]; radius: number } | null = null
  const walk = (n: Node) => {
    if (found) return
    const m = n as ModelNode
    const skin = m.model && (m.model as { skin?: { joints: { nodeIndex: number }[]; nodeNames?: Map<number, string>; morphOnly?: boolean } }).skin
    if (skin?.nodeNames && !skin.morphOnly && m.animator) {
      const joints = new Set(skin.joints.map(j => j.nodeIndex))
      const bones = faceBonesOf([...skin.nodeNames].filter(([i]) => joints.has(i)))
      if (bones.head !== undefined) {
        const joint = skin.joints.findIndex(j => j.nodeIndex === bones.head)
        const local = m.animator.getJointModelMatrix(joint)
        const bounds = previewBounds(holder)
        if (local && bounds) {
          const world = Vec.mat4.multiply(Vec.mat4.create(), m.worldTransform, local)
          const p = Vec.mat4.getTranslation(Vec.vec3.create(), world)
          // A sixth of the character's size around the head: a head is about an eighth of a standing figure.
          found = { center: [p[0], p[1] + bounds.radius * 0.06, p[2]], radius: bounds.radius * 0.16 }
          return
        }
      }
    }
    for (const c of n.children) walk(c)
  }
  walk(holder)
  if (found) return found
  const b = previewBounds(holder)
  return b ? { center: [b.center[0], b.center[1] + b.radius * 0.7, b.center[2]], radius: b.radius * 0.35 } : null
}

/**
 * Point the preview camera at the face, from in front and a little to its left: a face looks along its model's +Z,
 * and a camera at yaw 180 looks along -Z. False when there is nothing to frame.
 */
export function frameFace(scene: Scene, holder: Node): boolean {
  const cam = scene.getNodesByName('__editor__Camera').find((n): n is CameraNode => n instanceof CameraNode)
  const focus = faceFocus(holder)
  if (!cam || !focus) return false
  framePreviewCamera(cam, focus.center, focus.radius, { pitch: 4, yaw: 200 })
  return true
}
