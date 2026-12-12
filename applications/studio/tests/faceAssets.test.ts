import { describe, it, expect, beforeAll } from 'vitest'
import { setGLContext } from 'cleo/graphics/rhi/webgl2/glContext'
import { WebGL2Device } from 'cleo/graphics/rhi/webgl2/webgl2Device'
import { setDevice } from 'cleo/graphics/rhi/deviceHandle'
import { Node } from 'cleo/core/scene/nodes/node'
import { applyAssetFaces, assetWithFace, faceOfAsset, importedFace, morphNamesOfJson } from '../src/features/face/faceAssets'
import { withBinding, withLife, withoutSlot } from '../src/features/face/faceEdit'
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
