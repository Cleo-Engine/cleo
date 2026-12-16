import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { buildRigAsset, sourceSkinFor, withPosture } from '../src/utils/rigAssets'
import { sharedAnimationData } from '../src/features/publish/sharedAnimations'
import { buildPoseAsset, posesForRig } from '../src/utils/poseAssets'
import type { StoredSkin } from '../src/utils/animationAssets'

// The published application retargets shared clips using `asset.sourceSkin` (player/animations.ts). Once an
// animation carries a `rigId` instead of its own embedded copy of that skeleton, publish MUST resolve the
// rig back into `sourceSkin` at pack time — otherwise the player falls through to playing the clips
// unretargeted: silently wrong animation, nothing logged, and no unit test downstream can see it.
//
// This file pins both halves: the resolution itself, and the fact that the publish path performs it.

const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

const skin = (name: string): StoredSkin => ({
  name,
  skeleton: 0,
  joints: [{ nodeIndex: 0, inverseBindMatrix: ident(), parentIndex: undefined }],
  nodeNames: [[0, 'Hips']],
  nodeTransforms: [[0, ident()]],
})

/** What `buildMultiSceneGameData` does to each shipped animation. */
const shipped = (animations: any[], rigs: any[]) =>
  animations.map(a => ({ ...a, sourceSkin: sourceSkinFor(a, rigs) }))

describe('publishing an animation', () => {
  const rig = buildRigAsset('mannequin', skin('Armature'), undefined, 'rig-1')

  it('resolves a rigId into a real sourceSkin', () => {
    const anim = { id: 'idle', name: 'Idle', clips: [], sourceSkin: null, rigId: 'rig-1' }
    const [out] = shipped([anim], [rig])
    expect(out.sourceSkin).toEqual(rig.skin)
    expect(out.sourceSkin).not.toBeNull()
  })

  it('keeps the id and clips untouched', () => {
    const anim = { id: 'idle', name: 'Idle', clips: [{ name: 'Idle' }], sourceSkin: null, rigId: 'rig-1' }
    const [out] = shipped([anim], [rig])
    expect(out.id).toBe('idle')
    expect(out.clips).toEqual([{ name: 'Idle' }])
  })

  // A project that predates rigs ships exactly as it always did.
  it('passes a legacy embedded sourceSkin through unchanged', () => {
    const legacy = skin('Legacy')
    const anim = { id: 'walk', name: 'Walk', clips: [], sourceSkin: legacy }
    expect(shipped([anim], [rig])[0].sourceSkin).toBe(legacy)
  })

  it('prefers the rig when an asset carries both', () => {
    const anim = { id: 'run', name: 'Run', clips: [], sourceSkin: skin('stale'), rigId: 'rig-1' }
    expect(shipped([anim], [rig])[0].sourceSkin).toEqual(rig.skin)
  })

  // Degrades to the pre-rig behaviour rather than throwing: the clips still ship and still play, just
  // without a retarget — which is what a missing skeleton has always meant.
  it('ships null when neither a rig nor an embedded skin is available', () => {
    const anim = { id: 'jump', name: 'Jump', clips: [], sourceSkin: null, rigId: 'deleted' }
    expect(shipped([anim], [rig])[0].sourceSkin).toBeNull()
  })

  it('ships nothing extra when the project has no rigs at all', () => {
    const legacy = skin('Legacy')
    const anim = { id: 'idle', name: 'Idle', clips: [], sourceSkin: legacy }
    expect(shipped([anim], [])[0].sourceSkin).toBe(legacy)
  })
})

// The runtime contract this rests on. If the player ever stops reading `sourceSkin`, or publish stops
// filling it, the flattening above is either wrong or pointless — and the failure is invisible at runtime.
describe('the publish/player contract', () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, '..', ...p), 'utf-8').replace(/\r\n/g, '\n')

  // The shared-clip rules live in sharedAnimations.ts (the NetSync host packs applications with them too); publish
  // must still go through them.
  it('publish still flattens the rig into sourceSkin', () => {
    const shared = read('src', 'features', 'publish', 'sharedAnimations.ts')
    expect(shared).toContain('sourceSkinFor')
    expect(shared).toMatch(/sourceSkin:\s*sourceSkinFor/)
    expect(read('src', 'features', 'publish', 'buildMultiSceneGameData.ts')).toContain('sharedAnimationData(src.libs)')
  })

  it('the player still retargets off sourceSkin', () => {
    const player = read('src', 'player', 'animations.ts')
    expect(player).toContain('asset.sourceSkin')
  })

  // Shipping rigs as their own table would be a runtime format change; the flattening exists to avoid it.
  it('does not ship a rig table', () => {
    expect(read('src', 'player', 'animations.ts')).not.toContain('rigId')
  })

  /**
   * The flattening is only reachable if the caller actually HANDS publish the rig library.
   *
   * This is the gap the first version of this file had: it asserted `sourceSkinFor` in isolation, so the
   * publish call site could omit `rigs` entirely — falling back to a null `sourceSkin` and shipping
   * unretargeted animation — with every test still green.
   */
  it('the publish call site passes the rig library', () => {
    const menu = read('src', 'features', 'MenuBar.tsx')
    const call = menu.slice(menu.indexOf('buildMultiSceneGameData({'))
    const start = call.indexOf('libs: {')
    const libs = call.slice(start, call.indexOf(String.fromCharCode(10), start))
    expect(libs).toContain('rigs')
    expect(libs).toContain('animations')
  })
})

// The clip list moved from the model to the rig, but the player still looks clips up per MODEL
// (`byModel[modelIdOf(node)]`). Publish therefore expands rig -> models at pack time, which is what keeps
// the pack format and the player unchanged.
describe('publishing a rig-owned clip list', () => {
  /** What `buildMultiSceneGameData` does to build `modelAnimations`. */
  const expand = (models: any[], rigs: any[]) => {
    const rigClips = new Map(rigs.map(r => [r.id, r.animationIds ?? []]))
    const out: Record<string, string[]> = {}
    for (const m of models) {
      const ids = [...(m.rigId ? rigClips.get(m.rigId) ?? [] : []), ...(m.animationIds ?? [])]
      const unique = [...new Set(ids)]
      if (unique.length) out[m.id] = unique
    }
    return out
  }

  it('gives every model on a rig that rig\'s clips', () => {
    const rigs = [{ id: 'r1', animationIds: ['idle', 'run'] }]
    const models = [{ id: 'player', rigId: 'r1' }, { id: 'zombie', rigId: 'r1' }]
    expect(expand(models, rigs)).toEqual({ player: ['idle', 'run'], zombie: ['idle', 'run'] })
  })

  // A project that has not run the v4 migration still ships.
  it('unions a pre-migration list still on the model', () => {
    const rigs = [{ id: 'r1', animationIds: ['idle'] }]
    expect(expand([{ id: 'm', rigId: 'r1', animationIds: ['legacy'] }], rigs))
      .toEqual({ m: ['idle', 'legacy'] })
  })

  it('does not duplicate an id present on both', () => {
    const rigs = [{ id: 'r1', animationIds: ['idle'] }]
    expect(expand([{ id: 'm', rigId: 'r1', animationIds: ['idle'] }], rigs)).toEqual({ m: ['idle'] })
  })

  it('omits a model with no clips at all', () => {
    expect(expand([{ id: 'm' }], [])).toEqual({})
  })

  it('the publish path actually expands from the rig', () => {
    const shared = readFileSync(
      join(__dirname, '..', 'src', 'features', 'publish', 'sharedAnimations.ts'), 'utf-8',
    ).replace(/\r\n/g, '\n')
    expect(shared).toContain('rigClips')
    expect(shared).toContain('libs.rigs')
  })
})

// The corrections the author made in the rig editor must reach the exported application. Without them a published
// build retargets with the automatic match the user explicitly fixed — visibly different from Studio,
// with nothing logged. There is no unit test downstream of this that could notice.
describe('publishing retarget corrections', () => {
  const src = (file = 'buildMultiSceneGameData.ts') => readFileSync(
    join(__dirname, '..', 'src', 'features', 'publish', file), 'utf-8',
  ).replace(/\r\n/g, '\n')

  it('publish flattens rig.retargets into a (model, animation) table', () => {
    expect(src('sharedAnimations.ts')).toContain('rig.retargets')
    expect(src()).toContain('out.retargets')
  })

  it('the player applies them between the automatic match and the retarget', () => {
    const player = readFileSync(
      join(__dirname, '..', 'src', 'player', 'animations.ts'), 'utf-8',
    ).replace(/\r\n/g, '\n')
    expect(player).toContain('applyManualMapping')
    expect(player).toContain('data.retargets')
    // Resolved by NAME on the player side too — node indices are not stable across exports.
    expect(player).toContain('nodeNamed')
  })

  // Additive and optional: a build with no corrections must not grow the field at all.
  it('omits the table entirely when nothing was corrected', () => {
    expect(src('sharedAnimations.ts')).toContain('...(Object.keys(retargets).length ? { retargets } : {})')
    expect(src()).toContain('if (retargets) out.retargets = retargets')
    const rig = buildRigAsset('mannequin', skin('Armature'), undefined, 'rig-1')
    const shared = sharedAnimationData({ rigs: [rig], models: [], animations: [] } as any)
    expect('retargets' in shared).toBe(false)
    expect('postures' in shared).toBe(false)
  })
})

// A skeleton's posture for another skeleton's clips (RigAsset.retargetPostures) is added after the retarget, in
// Studio by animationResolve.ts and in the published application by player/animations.ts, from what publish flattens.
describe('publishing postures', () => {
  const target = withPosture({ ...buildRigAsset('hero', skin('Hero'), undefined, 'rig-2'), animationIds: ['walk'] }, 'rig-1', { assetId: 'pa', poseId: 'up', weight: 0.6 })
  const poseAssets = [{ ...buildPoseAsset('Postures', 'rig-2', [{ id: 'up', name: 'Upright', bones: [{ name: 'Hips', rotation: [0.1, 0, 0, 0.995] }] }]), id: 'pa' }]
  const libs = {
    rigs: [buildRigAsset('source', skin('Source'), undefined, 'rig-1'), target],
    models: [{ id: 'model-1', name: 'Hero', rigId: 'rig-2' }],
    animations: [{ id: 'walk', name: 'Walk', clips: [], sourceSkin: null, rigId: 'rig-1' }],
    poseAssets,
  } as any

  it('flattens each posture to the (model, animation) pairs it applies to, the pose resolved', () => {
    expect(sharedAnimationData(libs).postures).toEqual({ 'model-1': { walk: { bones: [{ name: 'Hips', rotation: [0.1, 0, 0, 0.995] }], weight: 0.6 } } })
  })

  it('reaches the game file, and the player adds it after the retarget', () => {
    expect(readFileSync(join(__dirname, '..', 'src', 'features', 'publish', 'buildMultiSceneGameData.ts'), 'utf-8')).toContain('out.postures = postures')
    const player = readFileSync(join(__dirname, '..', 'src', 'player', 'animations.ts'), 'utf-8')
    expect(player).toContain('data.postures')
    expect(player).toContain('applyPoseOffset')
  })
})

// A clip's `poseOffset` edit names a shared pose by id, and `applyClipEdits` resolves it against the
// SOURCE RIG — which publish does not ship. So the rig's poses have to be flattened onto each animation
// exactly the way its skeleton already is. Miss it and every posed clip plays in the exported application with
// its offset silently absent: the clip still plays, it is simply not the clip the artist approved.
describe('publishing shared poses', () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, '..', ...p), 'utf-8').replace(/\r\n/g, '\n')

  const poses = [{ id: 'torch', name: 'Torch grip', bones: [{ name: 'RightArm', rotation: [0, 0, 0, 1] }] }]

  /** What `buildMultiSceneGameData` does to each shipped animation, poses included. */
  const shippedWithPoses = (animations: any[], rigs: any[], poseAssets: any[] = []) =>
    animations.map(a => {
      const rig = a.rigId ? rigs.find(r => r.id === a.rigId) : undefined
      const withSkin = { ...a, sourceSkin: sourceSkinFor(a, rigs) }
      const shipped = posesForRig(rig, poseAssets)
      return shipped.length ? { ...withSkin, poses: shipped } : withSkin
    })

  it('attaches the source rig\'s poses to the animation', () => {
    const rig = { ...buildRigAsset('mannequin', skin('Armature'), undefined, 'rig-1'), poses }
    const anim = { id: 'idle', name: 'Idle', clips: [], sourceSkin: null, rigId: 'rig-1' }
    expect(shippedWithPoses([anim], [rig])[0].poses).toEqual(poses)
  })

  // Additive and optional, like `retargets`: a project with no poses must not grow the field.
  it('omits the field entirely when the rig has none', () => {
    const rig = buildRigAsset('mannequin', skin('Armature'), undefined, 'rig-1')
    const anim = { id: 'idle', name: 'Idle', clips: [], sourceSkin: null, rigId: 'rig-1' }
    expect('poses' in shippedWithPoses([anim], [rig])[0]).toBe(false)
  })

  it('omits it for a legacy asset with no rig', () => {
    const rig = { ...buildRigAsset('mannequin', skin('Armature'), undefined, 'rig-1'), poses }
    const anim = { id: 'walk', name: 'Walk', clips: [], sourceSkin: skin('Legacy') }
    expect('poses' in shippedWithPoses([anim], [rig])[0]).toBe(false)
  })

  // Pose ASSETS resolve the same ids as the rig's own list, so they ship the same way.
  it('ships the poses of pose assets on the rig too', () => {
    const rig = buildRigAsset('mannequin', skin('Armature'), undefined, 'rig-1')
    const anim = { id: 'idle', name: 'Idle', clips: [], sourceSkin: null, rigId: 'rig-1' }
    const asset = buildPoseAsset('Hands', 'rig-1', poses)
    expect(shippedWithPoses([anim], [rig], [asset])[0].poses).toEqual(poses)
  })

  it('publish really does it, and the player really reads it', () => {
    expect(read('src', 'features', 'publish', 'sharedAnimations.ts')).toContain('posesForRig(rig, libs.poseAssets')
    expect(read('src', 'player', 'animations.ts')).toContain('asset.poses')
  })
})
