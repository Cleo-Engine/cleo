// Face poses: named sets of face control values (`happy: 0.8`, `browDownLeft: 0.4`), kept as poses in the pose
// library (a pose's `controls`). The Face tab saves them from what it is trying; an animator state or a blend
// space holds them like any pose (the face takes their controls as curves), the clip timeline's Face rows key
// them at the playhead, and the Sequencer keys them on a Face node. Engine-free, so the tests run it.

import { buildPoseAsset, newPose, type PoseAsset } from '../../utils/poseAssets'
import type { RigPose } from '../../utils/rigAssets'
import type { FaceAsset } from '../../utils/faces'
import type { AnimationAsset } from '../../utils/animationAssets'
import { cryptoRandomId } from '../../utils/ids'

/** Values worth keeping: finite, clamped to 0..1, rounded to a thousandth; zeros dropped. */
export function poseControlsOf(values: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [name, v] of Object.entries(values)) {
    if (!name || !Number.isFinite(v)) continue
    const w = Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000
    if (w > 0) out[name] = w
  }
  return out
}

/** The poses asset the Face tab keeps `face`'s poses in, or undefined before it has saved one. */
export const facePosesAssetOf = (assets: PoseAsset[], faceId: string): PoseAsset | undefined =>
  assets.find(a => a.faceId === faceId && !a.rigId)

/**
 * `face`'s poses asset with a pose named `name` holding `controls`: an existing pose of that name is
 * overwritten, else one is added; no asset yet makes one (`<face> Poses`). Returns the asset and the pose.
 */
export function withFacePose(asset: PoseAsset | undefined, face: Pick<FaceAsset, 'id' | 'name'>, name: string, controls: Record<string, number>): { asset: PoseAsset; pose: RigPose } {
  const base: PoseAsset = asset ?? { ...buildPoseAsset(`${face.name} Poses`), faceId: face.id }
  const clean = poseControlsOf(controls)
  const existing = base.poses.find(p => p.name === name)
  const pose: RigPose = existing ? { ...existing, controls: clean } : { ...newPose(name, []), controls: clean }
  const poses = existing ? base.poses.map(p => (p.id === existing.id ? pose : p)) : [...base.poses, pose]
  return { asset: { ...base, poses }, pose }
}

/** A pose name not yet taken in `asset`: `wanted`, else `wanted 2`, `wanted 3` ... */
export function freePoseName(asset: PoseAsset | undefined, wanted: string): string {
  const taken = new Set(asset?.poses.map(p => p.name) ?? [])
  const stem = wanted.trim() || 'Expression'
  if (!taken.has(stem)) return stem
  let n = 2
  while (taken.has(`${stem} ${n}`)) n++
  return `${stem} ${n}`
}

/**
 * A new clip of face curves alone, `name` (the asset and its one clip): each control `values` holds rises from 0 to
 * its value at 1 s and back by 2 s; with none, a smile does. On `rigId` when given, so the characters on that
 * skeleton list it (and play it with `face.play`).
 */
export function faceClipAsset(name: string, rigId: string | undefined, values: Record<string, number>, id = cryptoRandomId()): AnimationAsset {
  const held = Object.entries(poseControlsOf(values))
  const curves = (held.length ? held : [['happy', 1] as [string, number]])
    .map(([control, v]) => ({ name: control, input: [0, 1, 2], output: [0, v, 0], interpolation: 'LINEAR' as const }))
  return { id, name, clips: [{ name, samplers: [], channels: [], curves }], ...(rigId ? { rigId } : {}), sourceSkin: null }
}
