import { describe, it, expect } from 'vitest'
import { mat4 } from 'gl-matrix'
import { parseBvh, type Animation, type Skin } from 'cleo'
import { fitsSkeleton, groupBySkeleton, reindexClips, rigHolding, sameSkeleton } from '../src/utils/animationImportBatch'
import { storeSkin, loadSkin, type StoredSkin } from '../src/utils/animationAssets'

// A batch of animation files (importAnimationFiles): files exported one by one from one character number their nodes
// differently and carry no binds of their own, yet they are the same skeleton. They go in one group, onto the skeleton
// asset the project already has for them, their keys renumbered and never changed.

/** A bone: its name, its parent's name, and its rest offset from the parent. */
type Bone = [name: string, parent: string | null, offset: [number, number, number]]

const MIXAMO: Bone[] = [
  ['mixamorig:Hips', null, [0, 1, 0]],
  ['mixamorig:Spine', 'mixamorig:Hips', [0, 0.1, 0]],
  ['mixamorig:Head', 'mixamorig:Spine', [0, 0.5, 0]],
  ['mixamorig:LeftUpLeg', 'mixamorig:Hips', [0.1, -0.05, 0]],
  ['mixamorig:LeftLeg', 'mixamorig:LeftUpLeg', [0, -0.45, 0]],
]

/**
 * A skin of `bones`, numbered in `order` (an index into `bones` per node), under an "Armature" node, with every
 * bind left at identity as an animation-only file leaves it.
 */
function skinOf(bones: Bone[], order: number[] = bones.map((_, i) => i), extra?: (node: Map<string, number>) => void): Skin {
  const node = new Map<string, number>()
  order.forEach((b, n) => node.set(bones[b][0], n + 1))
  const nodeNames = new Map<number, string>([[0, 'Armature']])
  const nodeParents = new Map<number, number>()
  const nodeTransforms = new Map<number, mat4>([[0, mat4.create()]])
  for (const [name, parent, offset] of bones) {
    const n = node.get(name)!
    nodeNames.set(n, name)
    nodeParents.set(n, parent ? node.get(parent)! : 0)
    nodeTransforms.set(n, mat4.fromTranslation(mat4.create(), offset))
  }
  extra?.(node)
  return {
    joints: order.map((b, n) => ({ nodeIndex: n + 1, inverseBindMatrix: mat4.create(), parentIndex: bones[b][1] ? node.get(bones[b][1]!)! : undefined })),
    skeleton: node.get(bones[0][0]),
    nodeNames, nodeParents, nodeTransforms,
  }
}

/** A clip turning `bone` of `skin`. */
function clipOn(skin: Skin, bone: string, name = 'Walk'): Animation {
  const node = [...skin.nodeNames!].find(([, n]) => n === bone)![0]
  return {
    name,
    samplers: [{ input: [0, 1], output: [0, 0, 0, 1, 0, 0.7071, 0, 0.7071], interpolation: 'LINEAR' }],
    channels: [{ samplerIndex: 0, targetNodeIndex: node, targetPath: 'rotation' }],
  }
}

const load = (stored: StoredSkin) => loadSkin(stored, (a: number[]) => mat4.clone(a as any)) as Skin

describe('the same skeleton', () => {
  it('is the same bones, under the same parents, at the same rest, however its nodes are numbered', () => {
    const a = skinOf(MIXAMO)
    const b = skinOf(MIXAMO, [4, 2, 0, 3, 1])
    expect(sameSkeleton(a, b)).toBe(true)
  })

  it('takes a namespace that differs between exports for the same bone', () => {
    const renamed = MIXAMO.map(([n, p, o]) => [n.replace('mixamorig:', 'mixamorig1:'), p?.replace('mixamorig:', 'mixamorig1:') ?? null, o] as Bone)
    expect(sameSkeleton(skinOf(MIXAMO), skinOf(renamed))).toBe(true)
  })

  it('is not a skeleton with a bone moved, renamed or under another parent', () => {
    const moved = MIXAMO.map(b => (b[0] === 'mixamorig:LeftLeg' ? [b[0], b[1], [0, -0.5, 0]] : b) as Bone)
    const renamed = MIXAMO.map(b => (b[0] === 'mixamorig:Head' ? ['mixamorig:Neck', b[1], b[2]] : b) as Bone)
    const reparented = MIXAMO.map(b => (b[0] === 'mixamorig:Head' ? [b[0], 'mixamorig:Hips', b[2]] : b) as Bone)
    for (const other of [moved, renamed, reparented]) expect(sameSkeleton(skinOf(MIXAMO), skinOf(other))).toBe(false)
  })

  it('holds a smaller skeleton whose bones it has: a character with fingers takes clips of the body', () => {
    const body = skinOf(MIXAMO.slice(0, 3))
    const full = skinOf(MIXAMO)
    expect(fitsSkeleton(body, full)).toBe(true)
    expect(fitsSkeleton(full, body)).toBe(false)
  })

  it('cannot be told without bone names, unless the skeletons are identical', () => {
    const a = skinOf(MIXAMO), b = skinOf(MIXAMO, [4, 2, 0, 3, 1])
    const unnamed = (s: Skin): Skin => ({ ...s, nodeNames: new Map() })
    expect(sameSkeleton(unnamed(a), unnamed(b))).toBe(false)
    expect(sameSkeleton(unnamed(a), unnamed(skinOf(MIXAMO)))).toBe(true)
  })
})

describe('a batch in groups', () => {
  it('puts files of one skeleton together, whatever their numbering, and another skeleton apart', () => {
    const other: Bone[] = [['Root', null, [0, 0, 0]], ['Chest', 'Root', [0, 1, 0]]]
    const files = [
      { name: 'Walk.fbx', skin: skinOf(MIXAMO.slice(0, 3)), clips: [] },
      { name: 'Run.fbx', skin: skinOf(MIXAMO, [4, 2, 0, 3, 1]), clips: [] },
      { name: 'Wave.glb', skin: skinOf(other), clips: [] },
      { name: 'Idle.fbx', skin: skinOf(MIXAMO), clips: [] },
    ]
    const groups = groupBySkeleton(files)
    expect(groups.map(g => g.files)).toEqual([[0, 1, 3], [2]])
    // The group's skeleton is the largest of its files', which holds every one of them.
    expect(groups[0].skin).toBe(files[1].skin)
  })
})

describe('the skeleton asset the clips go onto', () => {
  const rig = (id: string, skin: Skin) => ({ id, skin: storeSkin(skin)! })

  it("is the character's own when it holds them, before any other that does", () => {
    const rigs = [rig('earlier-import', skinOf(MIXAMO)), rig('character', skinOf(MIXAMO, [1, 0, 2, 4, 3]))]
    expect(rigHolding(rigs, skinOf(MIXAMO, [4, 2, 0, 3, 1]), ['character'], load)?.id).toBe('character')
    expect(rigHolding(rigs, skinOf(MIXAMO, [4, 2, 0, 3, 1]), [], load)?.id).toBe('earlier-import')
  })

  it('is none when no skeleton asset holds them', () => {
    const rigs = [rig('robot', skinOf([['Root', null, [0, 0, 0]]]))]
    expect(rigHolding(rigs, skinOf(MIXAMO), [], load)).toBeNull()
  })
})

describe('moving clips onto another numbering', () => {
  it('renumbers each curve onto the same bone there, keys untouched', () => {
    const from = skinOf(MIXAMO, [4, 2, 0, 3, 1])
    const to = skinOf(MIXAMO)
    const clip = clipOn(from, 'mixamorig:LeftLeg')
    const { clips, dropped } = reindexClips([clip], from, to)
    expect(dropped).toBe(0)
    expect(to.nodeNames!.get(clips[0].channels[0].targetNodeIndex)).toBe('mixamorig:LeftLeg')
    expect(clips[0].samplers[0].output).toEqual(clip.samplers[0].output)
    // The clip it came from is left as it was.
    expect(from.nodeNames!.get(clip.channels[0].targetNodeIndex)).toBe('mixamorig:LeftLeg')
  })

  it('drops, and counts, a curve for a node the other skeleton does not have', () => {
    const from = skinOf(MIXAMO)
    const to = skinOf(MIXAMO.slice(0, 3))
    const { clips, dropped } = reindexClips([clipOn(from, 'mixamorig:LeftLeg')], from, to)
    expect(dropped).toBe(1)
    expect(clips[0].channels).toEqual([])
  })
})

describe('motion capture takes of one skeleton', () => {
  // Two takes of one performer's skeleton, the second writing the legs before the spine: its nodes are numbered
  // differently, so the exact fingerprint tells them apart, but they are one skeleton.
  const chain = (name: string, offset: string, child: string, childOffset: string, end: string) => [
    `JOINT ${name}`, '{', `OFFSET ${offset}`, 'CHANNELS 3 Zrotation Xrotation Yrotation',
    `JOINT ${child}`, '{', `OFFSET ${childOffset}`, 'CHANNELS 3 Zrotation Xrotation Yrotation',
    'End Site', '{', `OFFSET ${end}`, '}', '}', '}',
  ]
  const part: Record<string, string[]> = {
    Spine: chain('Spine', '0 0.2 0', 'Head', '0 0.4 0', '0 0.1 0'),
    Leg: chain('LeftUpLeg', '0.1 -0.05 0', 'LeftLeg', '0 -0.45 0', '0 -0.45 0'),
  }
  const bvh = (order: string[], rename = (s: string) => s) => parseBvh(rename([
    'HIERARCHY', 'ROOT Hips', '{', 'OFFSET 0 1 0', 'CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation',
    ...order.flatMap(k => part[k]), '}',
    'MOTION', 'Frames: 2', 'Frame Time: 0.0333',
    '0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0', '0 1 0 0 0 0 10 0 0 0 0 0 0 0 0 0 0 0',
  ].join('\n')), 'Take')

  it('groups them as one skeleton, and moves one onto the other bone for bone', () => {
    const walk = bvh(['Spine', 'Leg']), run = bvh(['Leg', 'Spine'])
    expect(run.skin.nodeNames!.get(1)).not.toBe(walk.skin.nodeNames!.get(1))
    expect(sameSkeleton(walk.skin, run.skin)).toBe(true)
    const { clips, dropped } = reindexClips(run.animations, run.skin, walk.skin)
    expect(dropped).toBe(0)
    for (const [i, ch] of clips[0].channels.entries())
      expect(walk.skin.nodeNames!.get(ch.targetNodeIndex)).toBe(run.skin.nodeNames!.get(run.animations[0].channels[i].targetNodeIndex))
  })

  it('keeps a performer with other bone names apart', () => {
    expect(sameSkeleton(bvh(['Spine', 'Leg']).skin, bvh(['Spine', 'Leg'], s => s.replace(/Spine/g, 'Torso')).skin)).toBe(false)
  })
})
