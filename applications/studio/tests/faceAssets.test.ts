import { describe, it, expect, beforeAll } from 'vitest'
import { setGLContext } from 'cleo/graphics/rhi/webgl2/glContext'
import { WebGL2Device } from 'cleo/graphics/rhi/webgl2/webgl2Device'
import { setDevice } from 'cleo/graphics/rhi/deviceHandle'
import { Node } from 'cleo/core/scene/nodes/node'
import { applyAssetFaces, assetWithFace, faceOfAsset, importedFace, morphNamesOfJson } from '../src/features/face/faceAssets'
import { boundSlotsInOrder, withBinding, withFaceBone, withGaze, withHeadFollow, withLife, withoutSlot } from '../src/features/face/faceEdit'
import { faceBoneChoices, skeletonsUnder } from '../src/features/face/faceBones'
import { captureFaceHeld, restoreFaceHeld } from '../src/utils/placedAnimation'
import { flattenModelJson } from '../src/utils/modelClips'
import { MODEL_ID_VAR } from '../src/utils/models'

// A model asset's face lives on its root (`face`): imported from the morph names (else the skeleton's default),
// kept through the one-part flattening, and pushed onto every placed copy, since changing it rebuilds none.

beforeAll(() => {
  const gl = new Proxy({}, { get: () => () => undefined })
  setGLContext(gl as any)
  setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext))
})

const asset = (names: string[][]) => ({
  id: 'head', nodeJson: { type: 'node', name: 'Head', children: names.map((n, i) => ({ type: 'model', name: `Part${i}`, model: { morphs: { names: n } }, children: [] })) },
})

describe('model asset faces', () => {
  it('lists the morph names of every part once', () => {
    expect(morphNamesOfJson(asset([['jawOpen', 'eyeBlinkLeft'], ['eyeBlinkLeft', 'eyeBlinkRight']]).nodeJson))
      .toEqual(['jawOpen', 'eyeBlinkLeft', 'eyeBlinkRight'])
  })

  it('gives an import its morph names\' face, else the skeleton\'s, else none', () => {
    const face = importedFace(asset([['eyeBlinkLeft', 'eyeBlinkRight']]))!
    expect(face.slots.blink.morphs.length).toBe(2)
    const rigFace = { version: 1, slots: { happy: { morphs: [['0_3', 1]] } } }
    expect(importedFace(asset([['0_1', '0_3']]), rigFace)!.slots.happy.morphs).toEqual([['0_3', 1]])
    expect(importedFace(asset([['0_1']]))).toBeNull()
  })

  it('stores the face on the root, keeps it through flattening, and hands back the same asset on a no-op', () => {
    const a = asset([['jawOpen']])
    const face = importedFace(a)!
    const faced = assetWithFace(a, face)
    expect(faceOfAsset(faced)!.slots.jawOpen).toBeTruthy()
    expect(assetWithFace(faced, face)).toBe(faced)
    expect(assetWithFace(faced, null).nodeJson.face).toBeUndefined()
    const one = { ...faced.nodeJson, children: [faced.nodeJson.children[0]] }
    expect(flattenModelJson(one).face).toEqual(face)
  })

  it('puts the asset\'s face on its placed copies, and takes it off when the asset has none', () => {
    const scene = new Node('Scene')
    const copy = new Node('Head')
    copy.setVariable(MODEL_ID_VAR, 'head', 'string')
    scene.addChild(copy)
    const faced = assetWithFace(asset([['jawOpen']]), importedFace(asset([['jawOpen']])))
    expect(applyAssetFaces(scene, [faced])).toBe(1)
    expect(copy.faceProfile!.slots.jawOpen).toBeTruthy()
    expect(applyAssetFaces(scene, [faced])).toBe(0)
    expect(applyAssetFaces(scene, [assetWithFace(faced, null)])).toBe(1)
    expect(copy.faceProfile).toBeNull()
  })
})

describe('face edits', () => {
  const face = { version: 1 as const, slots: { happy: { morphs: [['smile', 1]] as [string, number][] } } }
  it('binds, unbinds and switches life, each a new profile', () => {
    const bound = withBinding(face, 'blink', [['eyesClosed', 1]])
    expect(bound.slots.blink.morphs).toEqual([['eyesClosed', 1]])
    expect(face.slots).not.toHaveProperty('blink')
    expect(withoutSlot(bound, 'happy').slots).not.toHaveProperty('happy')
    const off = withLife(face, 'blink', false)
    expect(off.life).toEqual({ blink: false })
    expect(withLife(off, 'blink', true)).not.toHaveProperty('life')
  })
})

describe('face look edits', () => {
  const face = { version: 1 as const, slots: { blink: { morphs: [['eyesClosed', 1]] as [string, number][] }, happy: { morphs: [['smile', 1]] as [string, number][] }, custom: { morphs: [] } } }
  it('sets and clears the gaze, the head follow and the bones, storing nothing for the defaults', () => {
    expect(withGaze(face, 'morphs').gaze).toBe('morphs')
    expect(withGaze(withGaze(face, 'morphs'), undefined)).not.toHaveProperty('gaze')
    expect(withHeadFollow(face, 2).headFollow).toBe(1)
    expect(withHeadFollow(withHeadFollow(face, 0.5), undefined)).not.toHaveProperty('headFollow')
    const named = withFaceBone(withFaceBone(face, 'head', 'Skull'), 'eyeLeft', 'Ball_L')
    expect(named.bones).toEqual({ head: 'Skull', eyeLeft: 'Ball_L' })
    expect(withFaceBone(withFaceBone(named, 'head', undefined), 'eyeLeft', undefined)).not.toHaveProperty('bones')
  })

  it('lists the bound slots in the groups\' order, then any other', () => {
    expect(boundSlotsInOrder(face)).toEqual(['happy', 'blink', 'custom'])
  })
})

describe('face bones', () => {
  const skin = (names: string[], morphOnly = false) => ({
    joints: names.map((_, i) => ({ nodeIndex: i })),
    nodeNames: new Map(names.map((n, i) => [i, n] as [number, string])),
    ...(morphOnly ? { morphOnly: true } : {}),
  })

  it('lists the bones of the skinned models under a root once, and the head and eyes their names give', () => {
    const body = skin(['Hips', 'Neck', 'Head', 'Eye_L', 'Eye_R', 'Eyelid_L'])
    const root = { children: [{ model: { skin: body }, children: [] }, { model: { skin: body }, children: [] }, { model: { skin: skin(['Joint'], true) }, children: [] }] }
    const skeletons = skeletonsUnder(root)
    expect(skeletons).toEqual([body])
    const found = faceBoneChoices(skeletons)
    expect(found.names).toEqual(['Hips', 'Neck', 'Head', 'Eye_L', 'Eye_R', 'Eyelid_L'])
    expect([found.head, found.eyeLeft, found.eyeRight]).toEqual(['Head', 'Eye_L', 'Eye_R'])
    expect(faceBoneChoices(skeletons, { eyeLeft: 'Eyelid_L' }).eyeLeft).toBe('Eyelid_L')
    expect(faceBoneChoices([skin(['Joint'], true)]).names).toEqual([])
  })
})

describe('a placement\'s held face slots', () => {
  it('are carried onto its rebuilt copy, unless the rebuild holds some', () => {
    const faced = { version: 1, slots: { happy: { morphs: [['smile', 1]] } } } as any
    const old = new Node('Copy'); old.faceProfile = faced; old.face!.hold('happy', 0.5)
    const held = captureFaceHeld(old)
    expect(held).toEqual([['happy', 0.5]])
    const rebuilt = new Node('Copy'); rebuilt.faceProfile = faced
    restoreFaceHeld(rebuilt, held)
    expect(rebuilt.face!.held.get('happy')).toBe(0.5)
    expect(captureFaceHeld(new Node('Bare'))).toEqual([])
  })
})
