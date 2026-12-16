import { describe, it, expect, beforeAll } from 'vitest'
import { setGLContext } from 'cleo/graphics/rhi/webgl2/glContext'
import { WebGL2Device } from 'cleo/graphics/rhi/webgl2/webgl2Device'
import { setDevice } from 'cleo/graphics/rhi/deviceHandle'
import { Node } from 'cleo/core/scene/nodes/node'
import { FaceNode } from 'cleo/core/scene/nodes/faceNode'
import { FACE_CHANNELS } from 'cleo'
import {
  applyFaceLinks, assetWithFaceLink, curvesAsControls, faceHolderFor, faceLinkOf, importedFaceLink, isFaceBearing,
  migrateOldFaces, placedFaceOf,
} from '../src/features/face/faceAssets'
import { boundControlsInOrder, mirrorControl, otherSide, patchControl, patchFace, withControl, withCustom } from '../src/features/face/faceEdit'
import { faceBoneChoices, skeletonsUnder } from '../src/features/face/faceBones'
import { buildFaceAsset, faceIdsOfJson, fittingFace, morphNamesOfJson, runtimeFaces, type FaceAsset } from '../src/utils/faces'
import { flattenModelJson } from '../src/utils/modelClips'
import { MODEL_ID_VAR } from '../src/utils/models'
import type { PoseAsset } from '../src/utils/poseAssets'

// Faces in Studio: shared face assets that models and skeletons link, an import that reuses a face fitting a new
// head (or makes one) and turns its morph curves into control curves, the Face node a placement gets, the edits the
// Face tab makes, and what a published application runs.

beforeAll(() => {
  const gl = new Proxy({}, { get: () => () => undefined })
  setGLContext(gl as any)
  setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext))
})

const prefixed = FACE_CHANNELS.map((c, i) => `AK_${String(i + 1).padStart(2, '0')}_${c[0].toUpperCase()}${c.slice(1)}`)
const asset = (names: string[][], extra: Record<string, unknown> = {}) => ({
  id: 'head', name: 'Head', nodeJson: { type: 'node', name: 'Head', ...extra, children: names.map((n, i) => ({ type: 'model', name: `Part${i}`, model: { morphs: { names: n } }, children: [] })) },
})

describe('face assets', () => {
  it('makes a face from a head\'s morph names, and finds every name a subtree has once', () => {
    expect(morphNamesOfJson(asset([['jawOpen', 'eyeBlinkLeft'], ['eyeBlinkLeft']]).nodeJson)).toEqual(['jawOpen', 'eyeBlinkLeft'])
    const face = buildFaceAsset('Head Face', prefixed)
    expect(face.version).toBe(2)
    expect(face.controls.jawOpen).toEqual({ morphs: [['AK_25_JawOpen', 1]] })
    expect(face.controls.happy.controls?.length).toBe(6)
    expect(buildFaceAsset('Empty').controls).toEqual({})
  })

  it('shares a face with a head that fits it both ways, and no other', () => {
    const face = buildFaceAsset('Gen Face', prefixed)
    expect(fittingFace([face], [...prefixed, 'Hat'])).toBe(face)
    expect(fittingFace([face], FACE_CHANNELS as unknown as string[])).toBeNull()      // the same face, other names
    expect(fittingFace([face], prefixed.slice(0, 30))).toBeNull()                     // a head with half of it
  })

  it('takes each pose binding\'s bones from its pose, a variant composed onto its base', () => {
    const poses: PoseAsset[] = [{ id: 'p', name: 'Jaw', poses: [
      { id: 'open', name: 'Open', bones: [{ name: 'Jaw', rotation: [0.1, 0, 0, 0.995] }] },
      { id: 'wide', name: 'Wide', bones: [{ name: 'Jaw', translation: [0, -0.01, 0] }], baseRef: { assetId: 'p', poseId: 'open' } },
    ] }]
    const face: FaceAsset = { version: 2, id: 'f', name: 'F', controls: {
      jawOpen: { poses: [{ bones: [], weight: 1, ref: { asset: 'p', pose: 'wide' } }] },
      gone: { poses: [{ bones: [{ bone: 'Old' }], weight: 1, ref: { asset: 'x', pose: 'y' } }] },
      happy: { morphs: [['smile', 1]] },
    } }
    const [run] = runtimeFaces([face], poses)
    const jaw = run.controls.jawOpen.poses![0].bones[0]
    expect(jaw.bone).toBe('Jaw')
    jaw.rotation!.forEach((v, i) => expect(v).toBeCloseTo([0.1, 0, 0, 0.995][i], 2))
    expect(jaw.translation).toEqual([0, -0.01, 0])
    expect(run.controls.gone.poses![0].bones).toEqual([{ bone: 'Old' }])
    expect(run.controls.happy).toBe(face.controls.happy)
    expect(runtimeFaces([buildFaceAsset('Plain', ['jawOpen'])], poses)[0].controls.jawOpen).toEqual({ morphs: [['jawOpen', 1]] })
  })

  it('lists the faces a subtree names: model links and Face nodes', () => {
    expect(faceIdsOfJson({ faceAsset: 'a', children: [{ type: 'face', face: { asset: 'b' }, children: [] }, { type: 'face', face: {}, children: [] }] })).toEqual(['a', 'b'])
  })
})

describe('links', () => {
  it('links a model to a face, kept through flattening, with its skeleton\'s face as the fallback', () => {
    const a = asset([['jawOpen']])
    expect(faceLinkOf(a)).toBeNull()
    const linked = assetWithFaceLink(a, 'f1')
    expect(faceLinkOf(linked)).toBe('f1')
    expect(assetWithFaceLink(linked, 'f1')).toBe(linked)
    expect(faceLinkOf(assetWithFaceLink(linked, null))).toBeNull()
    expect(flattenModelJson({ ...linked.nodeJson, children: [linked.nodeJson.children[0]] }).faceAsset).toBe('f1')
    const rigs = [{ id: 'r', face: 'rf' }, { id: 'old', face: { version: 1, slots: {} } }]
    expect(placedFaceOf({ ...a, rigId: 'r' }, rigs)).toBe('rf')
    expect(placedFaceOf({ ...linked, rigId: 'r' }, rigs)).toBe('f1')
    expect(placedFaceOf({ ...a, rigId: 'old' }, rigs)).toBeNull()
  })

  it('puts each placed copy\'s link on it, and takes it off when the asset has none', () => {
    const scene = new Node('Scene')
    const copy = new Node('Head')
    copy.setVariable(MODEL_ID_VAR, 'head', 'string')
    scene.addChild(copy)
    const linked = assetWithFaceLink(asset([['jawOpen']]), 'f1')
    expect(applyFaceLinks(scene, [linked], [])).toBe(1)
    expect(copy.faceAsset).toBe('f1')
    expect(applyFaceLinks(scene, [linked], [])).toBe(0)
    expect(applyFaceLinks(scene, [assetWithFaceLink(linked, null)], [])).toBe(1)
    expect(copy.faceAsset).toBeNull()
  })
})

describe('import', () => {
  it('reuses a face that fits, else makes one, else links none', () => {
    const shared = buildFaceAsset('Gen Face', prefixed)
    expect(importedFaceLink(asset([prefixed]), [shared])).toEqual({ link: shared.id })
    const made = importedFaceLink(asset([FACE_CHANNELS as unknown as string[]]), [shared])
    expect(made.created?.name).toBe('Head Face')
    expect(made.link).toBe(made.created?.id)
    expect(importedFaceLink(asset([['knee.L', '0_1']]), [shared])).toEqual({ link: null })
    expect(importedFaceLink(assetWithFaceLink(asset([prefixed]), 'mine'), [shared])).toEqual({ link: 'mine' })
  })

  it('renames morph curves to the control one morph makes alone, and leaves the rest', () => {
    const face = buildFaceAsset('F', ['AK_25_JawOpen', 'Smile_L'])
    face.controls.grin = { morphs: [['Smile_L', 1]] }
    face.controls.smirk = { morphs: [['Smile_L', 1]] }
    const clips = [{ name: 'Talk', curves: [{ name: 'AK_25_JawOpen' }, { name: 'Smile_L' }, { name: 'Hat_Flap' }] }, { name: 'Idle' }]
    const out = curvesAsControls(clips, face)
    expect(out[0].curves!.map(c => c.name)).toEqual(['jawOpen', 'Smile_L', 'Hat_Flap'])  // Smile_L: two controls make it
    expect(out[1]).toBe(clips[1])
    expect(curvesAsControls(clips, null)).toBe(clips)
  })

  it('moves a face from before faces were assets onto a face asset and a link', () => {
    const models = [{ id: 'm', name: 'Head', nodeJson: { type: 'node', face: { version: 1, slots: { happy: { morphs: [['smile', 0.8]] } }, life: { blink: false }, gaze: 'bones' } } },
      { id: 'n', name: 'Rock', nodeJson: { type: 'node' } }]
    const rigs = [{ id: 'r', name: 'Body', face: { version: 1, slots: { blink: { morphs: [['eyesShut', 1]] } } } }, { id: 's', name: 'Other', face: 'kept' }]
    const moved = migrateOldFaces(models, rigs)!
    expect(moved.created.length).toBe(2)
    const [headFace, rigFace] = moved.created
    expect(headFace.controls.happy).toEqual({ morphs: [['smile', 0.8]] })
    expect(headFace.life).toEqual({ blink: false })
    expect(headFace.look).toEqual({ gaze: 'bones' })
    expect(moved.models[0].nodeJson).toEqual({ type: 'node', faceAsset: headFace.id })
    expect(moved.models[1]).toBe(models[1])
    expect(moved.rigs[0].face).toBe(rigFace.id)
    expect(moved.rigs[1]).toBe(rigs[1])
    expect(migrateOldFaces([models[1]], [rigs[1]])).toBeNull()
  })
})

describe('placing', () => {
  it('knows a model that brings a face', () => {
    expect(isFaceBearing(asset([['jawOpen']]), [])).toBe(true)
    expect(isFaceBearing(asset([['knee.L']]), [])).toBe(false)
    expect(isFaceBearing({ ...asset([['knee.L']]), rigId: 'r' }, [{ id: 'r', face: 'f' }])).toBe(true)
  })

  it('puts the Face node at the character\'s root, unless a Face node already drives the model', () => {
    const scene = new Node('Scene')
    const placed = new Node('Head'); scene.addChild(placed)
    expect(faceHolderFor(placed, scene, null)).toBe(placed)
    const character = new Node('Hero', 'character'); scene.addChild(character)
    const inCharacter = new Node('Head'); character.addChild(inCharacter)
    expect(faceHolderFor(inCharacter, character, null)).toBe(character)
    const template = new Node('Npc'); scene.addChild(template)
    const group = new Node('Parts'); template.addChild(group)
    const part = new Node('Head'); group.addChild(part)
    expect(faceHolderFor(part, group, template)).toBe(template)
    template.addChild(new FaceNode('Face'))
    const beard = new Node('Beard'); group.addChild(beard)
    expect(faceHolderFor(beard, group, template)).toBeNull()
  })
})

describe('face edits', () => {
  const base: FaceAsset = { version: 2, id: 'f', name: 'F', controls: { happy: { morphs: [['smile', 1]] } } }
  it('binds, patches and unbinds controls, each a new face', () => {
    const bound = withControl(base, 'mouthSmileLeft', { morphs: [['Smile_L', 1]] })
    expect(base.controls).not.toHaveProperty('mouthSmileLeft')
    const patched = patchControl(bound, 'mouthSmileLeft', { overrides: { blink: 'block' }, morphs: [] })
    expect(patched.controls.mouthSmileLeft).toEqual({ overrides: { blink: 'block' } })
    expect(withControl(patched, 'mouthSmileLeft', null).controls).not.toHaveProperty('mouthSmileLeft')
  })

  it('sets look, life and speech field by field, storing nothing for the defaults', () => {
    const looked = patchFace(base, 'look', { gaze: 'morphs', follow: 0.5 })
    expect(looked.look).toEqual({ gaze: 'morphs', follow: 0.5 })
    expect(patchFace(patchFace(looked, 'look', { gaze: undefined }), 'look', { follow: undefined })).not.toHaveProperty('look')
    expect(patchFace(base, 'life', { blink: false }).life).toEqual({ blink: false })
  })

  it('keeps its own controls apart from the built-in names, and lists controls in the groups\' order', () => {
    expect(withCustom(base, [{ name: 'snarl', region: 'nose' }, { name: 'happy', region: 'mouth' }]).custom).toEqual([{ name: 'snarl', region: 'nose' }])
    expect(withCustom(withCustom(base, [{ name: 'snarl', region: 'nose' }]), [])).not.toHaveProperty('custom')
    expect(boundControlsInOrder(['snarl', 'jawOpen', 'blink', 'happy', 'abc'])).toEqual(['happy', 'blink', 'jawOpen', 'abc', 'snarl'])
  })

  it('mirrors a binding onto the other side, names swapped, poses left alone', () => {
    expect(otherSide('mouthSmileLeft')).toBe('mouthSmileRight')
    expect(otherSide('Smile_L')).toBe('Smile_R')
    expect(otherSide('brow.r')).toBe('brow.l')
    expect(otherSide('L_Lid')).toBe('R_Lid')
    expect(otherSide('jawOpen')).toBeNull()
    const face = withControl(base, 'mouthSmileLeft', { morphs: [['Smile_L', 1], ['Cheek', 0.3]], poses: [{ bones: [{ bone: 'Lip_L' }], weight: 1 }] })
    const mirrored = mirrorControl(face, 'mouthSmileLeft', 'mouthSmileRight')!
    expect(mirrored.controls.mouthSmileRight).toEqual({ morphs: [['Smile_R', 1], ['Cheek', 0.3]] })
    expect(mirrorControl(base, 'mouthSmileLeft', 'mouthSmileRight')).toBeNull()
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
  })
})
