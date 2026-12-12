import { describe, expect, it } from 'vitest'
import {
  curveValueAt, curvesPatch, movedKey, withKey, withKeys, withoutCurve, withoutKey, type ClipCurve,
} from '../src/features/animation/clipCurveEdit'
import { faceClipAsset, facePosesAssetOf, freePoseName, poseControlsOf, withFacePose } from '../src/features/face/facePoses'
import { facePoses, fieldPoseTable, isFacePose, resolvedPoseFor, resolvePoseControls, poseSampleKey, type PoseAsset } from '../src/utils/poseAssets'

const curve = (name: string, input: number[], output: number[]): ClipCurve => ({ name, input, output, interpolation: 'LINEAR' })

describe('clip face rows: editing curves', () => {
  const base = [curve('happy', [0, 1, 2], [0, 1, 0]), curve('jawOpen', [0.5], [0.4])]

  it('reads a curve as it plays', () => {
    expect(curveValueAt(base[0], 0.5)).toBeCloseTo(0.5)
    expect(curveValueAt(base[0], 5)).toBe(0)
    expect(curveValueAt(base[1], 0)).toBeCloseTo(0.4)
    expect(curveValueAt({ input: [0, 1], output: [0, 1], interpolation: 'STEP' }, 0.9)).toBe(0)
  })

  it('keys a value: a new row, a key between two, a key replaced', () => {
    const added = withKey(base, 'blink', 0.25, 1)
    expect(added.find(c => c.name === 'blink')).toEqual(curve('blink', [0.25], [1]))
    const between = withKey(base, 'happy', 1.5, 0.3)
    expect(between[0].input).toEqual([0, 1, 1.5, 2])
    expect(between[0].output).toEqual([0, 1, 0.3, 0])
    const replaced = withKey(base, 'happy', 1.001, 2)
    expect(replaced[0].output).toEqual([0, 1, 0])   // clamped to 1, same key
    expect(base[0].input).toEqual([0, 1, 2])          // the input is never changed
  })

  it('keys a face pose on every control it holds', () => {
    const next = withKeys(base, { happy: 0.6, browInnerUp: 0.2 }, 1.5)
    expect(curveValueAt(next.find(c => c.name === 'happy')!, 1.5)).toBeCloseTo(0.6)
    expect(next.find(c => c.name === 'browInnerUp')!.input).toEqual([1.5])
  })

  it('moves a key between its neighbours and within the clip', () => {
    const moved = movedKey(base, 'happy', 1, 5, -1, 2)
    expect(moved[0].input[1]).toBeLessThan(2)
    expect(moved[0].output[1]).toBe(0)
    expect(movedKey(base, 'happy', 0, -3, 0.5)[0].input[0]).toBe(0)
  })

  it('removes a key, and its last key removes the row', () => {
    expect(withoutKey(base, 'happy', 1)[0].input).toEqual([0, 2])
    expect(withoutKey(base, 'jawOpen', 0).map(c => c.name)).toEqual(['happy'])
    expect(withoutCurve(base, 'happy').map(c => c.name)).toEqual(['jawOpen'])
    expect(curvesPatch([])).toBeUndefined()
  })
})

describe('face poses', () => {
  const face = { id: 'f1', name: 'Hero Face' }

  it('keeps what is worth keeping: 0..1, a thousandth, no zeros', () => {
    expect(poseControlsOf({ happy: 0.83333, sad: 0, angry: 3, x: NaN })).toEqual({ happy: 0.833, angry: 1 })
  })

  it('saves into the face’s poses asset, adding and then updating by name', () => {
    const first = withFacePose(undefined, face, 'Smirk', { mouthSmileLeft: 0.7 })
    expect(first.asset.name).toBe('Hero Face Poses')
    expect(first.asset.faceId).toBe('f1')
    expect(first.asset.rigId).toBeUndefined()
    expect(first.pose.controls).toEqual({ mouthSmileLeft: 0.7 })
    const again = withFacePose(first.asset, face, 'Smirk', { mouthSmileLeft: 0.4, browDownRight: 0.2 })
    expect(again.asset.poses).toHaveLength(1)
    expect(again.asset.poses[0].id).toBe(first.pose.id)
    expect(again.asset.poses[0].controls).toEqual({ mouthSmileLeft: 0.4, browDownRight: 0.2 })
    expect(facePosesAssetOf([again.asset], 'f1')?.id).toBe(again.asset.id)
    expect(freePoseName(again.asset, 'Smirk')).toBe('Smirk 2')
  })

  it('lists face poses from every asset and resolves a variant over its base', () => {
    const assets: PoseAsset[] = [
      { id: 'a', name: 'Hero Face Poses', faceId: 'f1', poses: [
        { id: 'p1', name: 'Smile', bones: [], controls: { happy: 0.5, cheekSquintLeft: 0.2 } },
        { id: 'p2', name: 'Big smile', bones: [], controls: { happy: 1 }, baseRef: { assetId: 'a', poseId: 'p1' } },
      ] },
      { id: 'b', name: 'Hands', rigId: 'r', poses: [{ id: 'p3', name: 'Grip', bones: [{ name: 'Hand', rotation: [0, 0, 0, 1] }] }] },
    ]
    expect(facePoses(assets).map(p => p.pose.name)).toEqual(['Smile', 'Big smile'])
    expect(isFacePose(assets[1].poses[0])).toBe(false)
    expect(resolvePoseControls(assets, assets[0].poses[1])).toEqual({ happy: 1, cheekSquintLeft: 0.2 })
    const embedded = resolvedPoseFor(assets, { assetId: 'a', poseId: 'p2' })!
    expect(embedded.controls).toEqual({ happy: 1, cheekSquintLeft: 0.2 })
    expect(embedded.referenceControls).toEqual({ happy: 0.5, cheekSquintLeft: 0.2 })
    expect(resolvedPoseFor(assets, { assetId: 'b', poseId: 'p3' })!.controls).toBeUndefined()
    const table = fieldPoseTable([{ poseRef: { assetId: 'a', poseId: 'p2' } }], assets)
    expect(table[poseSampleKey('p2')].controls).toEqual({ happy: 1 })
    expect(table[poseSampleKey('p1')].controls).toEqual({ happy: 0.5, cheekSquintLeft: 0.2 })
  })

  it('makes a clip of face curves alone, on a skeleton when given', () => {
    const tried = faceClipAsset('Hero clip', 'rig1', { happy: 0.8, jawOpen: 0 }, 'id1')
    expect(tried).toMatchObject({ id: 'id1', name: 'Hero clip', rigId: 'rig1', sourceSkin: null })
    expect(tried.clips[0]).toMatchObject({ name: 'Hero clip', samplers: [], channels: [] })
    expect(tried.clips[0].curves).toEqual([{ name: 'happy', input: [0, 1, 2], output: [0, 0.8, 0], interpolation: 'LINEAR' }])
    const plain = faceClipAsset('Plain', undefined, {})
    expect(plain.rigId).toBeUndefined()
    expect(plain.clips[0].curves![0].name).toBe('happy')
  })
})
