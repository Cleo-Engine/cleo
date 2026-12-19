import type { Animation, AnimationChannel, Skin } from 'cleo'
import { storeSkin, type StoredSkin } from './animationAssets'
import { skeletonFingerprint } from './rigAssets'

// A batch of animation files imported in one go (EngineContext `importAnimationFiles`): which of them were exported
// from the same skeleton, which skeleton asset the project already has for them, and moving their clips onto it.
//
// WHY. A clip is stored against the skeleton it was authored on (its `.anim` names a rig). That rig used to be found by
// `skeletonFingerprint` alone, which is exact: node indices and inverse-bind matrices. Ten Mixamo files exported one
// by one from the same character differ in both (each export numbers its nodes as it goes, and an animation-only file
// has no binds of its own), so each made a skeleton asset of its own, and even a clip from the character's own
// skeleton made another. Here a skeleton is the SAME as another when its bones are: by name, each under the same
// parent, each at the same rest. Then the clips' keys mean exactly the same thing on either, and moving them is a
// renumbering, not a retarget.
//
// Engine types only (no engine calls): unit-testable without a GL context.

/** One parsed file of a batch: its skeleton and the clips it holds. */
export interface ParsedAnimationFile {
  name: string
  skin: Skin
  clips: Animation[]
}

/**
 * Files whose skeletons are the same, by index into the batch. `skin` is the largest of them: every other one's bones
 * are among its bones, at the same rest, so each file's clips can be moved onto it ({@link reindexClips}).
 */
export interface SkeletonGroup {
  files: number[]
  skin: Skin
}

/** A bone name without its namespace (`mixamorig1:LeftArm` -> `LeftArm`): exports of one rig vary the prefix. */
const bare = (name: string) => name.slice(name.lastIndexOf(':') + 1)

/**
 * How a skin's nodes are found by name: exact, or without the namespace when that is unique in the skin. Joints are
 * preferred over other nodes of the same name (an FBX's `$AssimpFbx$` pivots are named after their bone).
 */
function nameIndex(skin: Skin) {
  const exact = new Map<string, number>()
  const loose = new Map<string, number | null>()
  const joints = new Set(skin.joints.map(j => j.nodeIndex))
  const entries = [...(skin.nodeNames ?? new Map<number, string>()).entries()]
    .sort((a, b) => Number(joints.has(b[0])) - Number(joints.has(a[0])))
  for (const [node, name] of entries) {
    if (!name) continue
    if (!exact.has(name)) exact.set(name, node)
    const key = bare(name)
    // Joints come first: a pivot named after its bone never takes the bone's place, and two joints that differ only
    // in their namespace are told apart by the exact name alone.
    if (!loose.has(key)) loose.set(key, node)
    else if (loose.get(key) !== node && joints.has(node)) loose.set(key, null)
  }
  return {
    /** The node named `name` here, or undefined. */
    find(name: string | undefined | null): number | undefined {
      if (!name) return undefined
      const hit = exact.get(name)
      if (hit !== undefined) return hit
      const l = loose.get(bare(name))
      return l === null ? undefined : l
    },
  }
}

const nameOf = (skin: Skin, node: number | undefined) => (node === undefined ? null : skin.nodeNames?.get(node) ?? null)
const parentOf = (skin: Skin, node: number) => skin.nodeParents?.get(node)

/** A node's rest transform (its local matrix), as 16 numbers, or null when the skin does not carry it. */
function restOf(skin: Skin, node: number): ArrayLike<number> | null {
  return (skin.nodeTransforms?.get(node) as ArrayLike<number> | undefined) ?? null
}

/** How far apart two translations may be and still be the same rest: a hair of the skeleton's own size. */
function translationTolerance(skin: Skin): number {
  let size = 0
  for (const m of skin.nodeTransforms?.values() ?? []) size = Math.max(size, Math.abs(m[12]), Math.abs(m[13]), Math.abs(m[14]))
  return Math.max(1e-5, size * 1e-4)
}

/** Whether two local rest matrices are the same: rotation and scale to 1e-3, translation to `tolerance`. */
function sameRest(a: ArrayLike<number>, b: ArrayLike<number>, tolerance: number): boolean {
  for (let i = 0; i < 16; i++) {
    const limit = i === 12 || i === 13 || i === 14 ? tolerance : 1e-3
    if (Math.abs(a[i] - b[i]) > limit) return false
  }
  return true
}

const fingerprintOf = (skin: Skin) => skeletonFingerprint(storeSkin(skin))

/** Whether a skin carries what bones are compared by: their names and their rest transforms. */
const comparable = (skin: Skin) => !!skin.nodeNames?.size && !!skin.nodeTransforms?.size

/**
 * Whether every bone of `inner` is a bone of `outer`: the same name (or the same without its namespace), under the
 * same parent, at the same rest. Also the nodes between a bone and the bone above it (an FBX's pivots, which carry
 * keys of their own). `outer` may have more bones. Two skeletons that each fit the other are the same skeleton.
 *
 * Compared by name and rest when both skins carry them. Without them, only an identical skeleton fits (the same
 * fingerprint, as `findEquivalentRig` matches): there is nothing else to compare by, and a guess would move keys onto
 * the wrong bones. The fingerprint is not enough when they are there, though: an animation-only file's binds are all
 * identity, so two different skeletons of one shape fingerprint alike.
 */
export function fitsSkeleton(inner: Skin, outer: Skin): boolean {
  if (!inner.joints.length) return false
  if (!comparable(inner) || !comparable(outer)) {
    const fp = fingerprintOf(inner)
    return !!fp && fp === fingerprintOf(outer)
  }
  const index = nameIndex(outer)
  const tolerance = Math.max(translationTolerance(inner), translationTolerance(outer))
  const joints = new Set(inner.joints.map(j => j.nodeIndex))
  // A node and its counterpart: the same name, the same rest and, where `parent` is asked, a parent that is the
  // counterpart of its own.
  const matches = (node: number, parent: boolean): boolean => {
    const there = index.find(nameOf(inner, node))
    if (there === undefined) return false
    const a = restOf(inner, node), b = restOf(outer, there)
    if (!a || !b || !sameRest(a, b, tolerance)) return false
    if (!parent) return true
    const up = parentOf(inner, node)
    const upThere = index.find(nameOf(inner, up))
    return upThere !== undefined && upThere === parentOf(outer, there)
  }
  for (const j of inner.joints) {
    // The nodes from this bone up to the bone above it: an FBX puts pivots between the two, with keys of their own.
    const chain: number[] = [j.nodeIndex]
    let up = parentOf(inner, j.nodeIndex)
    while (up !== undefined && !joints.has(up)) { chain.push(up); up = parentOf(inner, up) }
    if (up === undefined) {
      // A root bone: what is above it is the armature, not the skeleton, and exports vary it. The bone alone.
      if (!matches(j.nodeIndex, false)) return false
      continue
    }
    for (const node of chain) if (!nameOf(inner, node) || !matches(node, true)) return false
  }
  return true
}

/** Whether two skeletons are the same skeleton: each fits the other. */
export function sameSkeleton(a: Skin, b: Skin): boolean {
  return fitsSkeleton(a, b) && fitsSkeleton(b, a)
}

/**
 * The batch's files in groups of the same skeleton, in the order they came. A file joins the first group whose skeleton
 * holds its bones, or whose bones its skeleton holds (then its skeleton becomes the group's: the larger of the two).
 */
export function groupBySkeleton(files: readonly ParsedAnimationFile[]): SkeletonGroup[] {
  const groups: SkeletonGroup[] = []
  files.forEach((file, i) => {
    for (const g of groups) {
      if (fitsSkeleton(file.skin, g.skin)) { g.files.push(i); return }
      if (fitsSkeleton(g.skin, file.skin) && g.files.every(f => fitsSkeleton(files[f].skin, file.skin))) {
        g.files.push(i)
        g.skin = file.skin
        return
      }
    }
    groups.push({ files: [i], skin: file.skin })
  })
  return groups
}

/**
 * The skeleton asset that already holds `skin`'s bones ({@link fitsSkeleton}), or null: the rigs named in `prefer`
 * first, in that order (the character's own skeleton), then the rest. `load` turns a stored skeleton into a live one.
 */
export function rigHolding<R extends { id: string; skin: StoredSkin }>(
  rigs: readonly R[], skin: Skin, prefer: readonly (string | undefined)[], load: (stored: StoredSkin) => Skin | null,
): R | null {
  const first = prefer.map(id => rigs.find(r => r.id === id)).filter((r): r is R => !!r)
  const order = [...new Set([...first, ...rigs])]
  for (const rig of order) {
    const live = load(rig.skin)
    if (live && fitsSkeleton(skin, live)) return rig
  }
  return null
}

/**
 * `clips` moved from `from`'s node indices onto `to`'s, by bone name. The keys are copied as they are: the skeletons
 * hold the same bones at the same rest ({@link fitsSkeleton}), so a local rotation means the same on either. A curve for
 * a node `to` has no counterpart for is dropped, and counted. Clips are new objects; samplers are shared.
 */
export function reindexClips(clips: readonly Animation[], from: Skin, to: Skin): { clips: Animation[]; dropped: number } {
  if (from === to) return { clips: clips.slice(), dropped: 0 }
  const index = nameIndex(to)
  // Without names, only an identical skeleton was let through (fitsSkeleton): its numbers are the same.
  const sameNumbers = !from.nodeNames?.size || !to.nodeNames?.size
  let dropped = 0
  const out = clips.map(clip => {
    const channels: AnimationChannel[] = []
    for (const ch of clip.channels) {
      const node = sameNumbers ? ch.targetNodeIndex : index.find(nameOf(from, ch.targetNodeIndex))
      if (node === undefined) { dropped++; continue }
      channels.push({ ...ch, targetNodeIndex: node })
    }
    return { ...clip, channels }
  })
  return { clips: out, dropped }
}
