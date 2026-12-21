// Cutting a new clip out of a stored one: the Clip Player's Extract clip.
//
// Both halves work in the SOURCE rig's space, the space the asset stores its clips in, so the cut is a clip like
// any imported one: stored beside it, on the same skeleton, retargeted when it plays. The clip is taken as it
// plays (its legacy edit stack applied), which is what the user sees and picks a range on.

import {
  applyClipEdits, extractClip, findLoop,
  type Animation, type ClipEdit, type ExtractClipOptions, type LoopFit, type Skin,
} from 'cleo'
import type { AnimationAsset, StoredClip } from './animationAssets'
import { sourceSkinOf } from './animationResolve'

/** The clip as it plays, in source-rig space, with the skeleton it is in. Null without a skeleton to cut on. */
function playedClip(asset: AnimationAsset, clip: StoredClip): { clip: Animation; skin: Skin } | null {
  const skin = sourceSkinOf(asset)
  if (!skin) return null
  const played = applyClipEdits(clip as unknown as Animation, (clip as { edits?: ClipEdit[] }).edits, { skin })
  return { clip: played, skin }
}

/**
 * Plain arrays and no engine-only fields: what an `.anim` stores. `single` rounds the keys to single precision, all
 * a pose is played at: the project folder then writes each run of keys in 4 bytes a number rather than 8 (it keeps
 * the narrowest width that holds the values exactly), which halves a long cut on disk.
 */
export function toStoredClip(clip: Animation, single = false): StoredClip {
  const nums = (v: ArrayLike<number>) => (single ? Array.from(v, Math.fround) : Array.from(v))
  return {
    name: clip.name,
    samplers: clip.samplers.map(s => ({ input: nums(s.input), output: nums(s.output), interpolation: s.interpolation })),
    channels: clip.channels.map(c => ({ samplerIndex: c.samplerIndex, targetNodeIndex: c.targetNodeIndex, targetPath: c.targetPath })),
    ...(clip.rootMotion ? { rootMotion: true } : {}),
    ...(clip.events?.length ? { events: clip.events.map(e => ({ time: e.time, name: e.name })) } : {}),
    ...(clip.footLocks ? { footLocks: Object.fromEntries(Object.entries(clip.footLocks).map(([k, v]) => [k, v.map(s => [s[0], s[1]] as [number, number])])) } : {}),
    ...(clip.curves?.length ? { curves: clip.curves.map(c => ({ name: c.name, input: Array.from(c.input), output: Array.from(c.output), interpolation: c.interpolation })) } : {}),
  }
}

/**
 * The range of `clip` (in `asset`) as a new stored clip, or null when the asset has no skeleton to cut it on. A
 * travelling clip cut in place no longer drives the character, so its root-motion flag goes with the travel.
 */
export function cutStoredClip(asset: AnimationAsset, clip: StoredClip, opts: ExtractClipOptions): StoredClip | null {
  const played = playedClip(asset, clip)
  if (!played) return null
  return toStoredClip(extractClip(played.clip, played.skin, opts), true)
}

/** Where `[start, end]` of the clip closes into a seamless loop, near `end`; null when it cannot be measured. */
export function loopOfStoredClip(asset: AnimationAsset, clip: StoredClip, start: number, end: number): LoopFit | null {
  const played = playedClip(asset, clip)
  return played ? findLoop(played.clip, played.skin, start, end) : null
}

/** `name`, or `name 2`, `name 3`… the first not in `taken`. Clips are addressed by name on their skeleton. */
export function freeClipName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  const base = name.trim() || 'Clip'
  if (!used.has(base)) return base
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`
}
