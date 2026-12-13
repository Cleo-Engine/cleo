import { describe, it, expect, beforeAll } from 'vitest'
import { setGLContext } from 'cleo/graphics/rhi/webgl2/glContext'
import { WebGL2Device } from 'cleo/graphics/rhi/webgl2/webgl2Device'
import { setDevice } from 'cleo/graphics/rhi/deviceHandle'
import { Geometry } from 'cleo/core/geometry'
import { Material } from 'cleo/graphics/material'
import { AnimatedModel, morphOnlyJoints, morphOnlySkin } from 'cleo/animation/animatedModel'
import { morphTargetsFromDense } from 'cleo/animation/morphTargets'
import { ModelNode } from 'cleo/core/scene/nodes/modelNode'
import { Node } from 'cleo/core/scene/nodes/node'
import { assetMorphDefaults, defaultsFor, filterMorphNames, morphDefaultsOf, morphModelsOf, morphNamesOf, morphOwners, morphRowsSignature, withMorphDefault } from '../src/features/morphs/morphRows'

// The rows of Studio's Morphs section and slot: every model of a character that has morphs, their names once
// each (a head and its teeth share jawOpen), a search, and defaults set by name on every model that has it.

beforeAll(() => {
  let n = 0
  const constants: Record<string, number> = {
    UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
  }
  const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture'])
  const gl = new Proxy({}, {
    get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
  })
  setGLContext(gl as any)
  setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext))
})

function part(name: string, morphs: string[]): ModelNode {
  const g = new Geometry([0, 0, 0, 1, 0, 0, 0, 1, 0], [], [0, 0, 1, 0, 0, 1], undefined, undefined, [0, 1, 2], true)
  const j = morphOnlyJoints(3)
  const model = new AnimatedModel(g, Material.PBR({}), morphOnlySkin(), j.jointIndices, j.jointWeights, [])
  if (morphs.length) model.morphTargets = morphTargetsFromDense(morphs, morphs.map(() => new Float32Array([0, 1, 0, 0, 0, 0, 0, 0, 0])), null, 3)
  return new ModelNode(name, model)
}

describe('morph rows', () => {
  it('lists every model with morphs under a character, and their names once each', () => {
    const root = new Node('Character')
    const head = part('Head', ['jawOpen', 'mouthSmileLeft', 'mouthSmileRight'])
    const teeth = part('Teeth', ['jawOpen'])
    const body = part('Body', [])
    root.addChild(head); root.addChild(body); body.addChild(teeth)
    const models = morphModelsOf(root)
    expect(models.map(m => m.name)).toEqual(['Head', 'Teeth'])
    expect(morphNamesOf(models)).toEqual(['jawOpen', 'mouthSmileLeft', 'mouthSmileRight'])
  })

  it('searches by every word, case ignored', () => {
    const names = ['jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'eyeBlinkLeft']
    expect(filterMorphNames(names, 'smile left')).toEqual(['mouthSmileLeft'])
    expect(filterMorphNames(names, 'LEFT')).toEqual(['mouthSmileLeft', 'eyeBlinkLeft'])
    expect(filterMorphNames(names, '  ')).toEqual(names)
  })

  it('sets a default on every model that has the morph, and drops it at 0', () => {
    const head = part('Head', ['jawOpen', 'smile']), teeth = part('Teeth', ['jawOpen'])
    const models = [head, teeth]
    const before = morphDefaultsOf(models)
    withMorphDefault(models, 'jawOpen', 0.3)
    expect((head.model as AnimatedModel).morphDefaults).toEqual({ jawOpen: 0.3 })
    expect((teeth.model as AnimatedModel).morphDefaults).toEqual({ jawOpen: 0.3 })
    withMorphDefault(models, 'smile', 0.5)
    expect((teeth.model as AnimatedModel).morphDefaults).toEqual({ jawOpen: 0.3 })     // teeth have no smile
    withMorphDefault(models, 'jawOpen', 0)
    expect((head.model as AnimatedModel).morphDefaults).toEqual({ smile: 0.5 })
    expect(before.get(head.id)).toEqual({})
  })

  it('a preview is shown but never saved', () => {
    const head = part('Head', ['jawOpen'])
    head.previewMorph('jawOpen', 0.8)
    expect(head.getMorph('jawOpen')).toBe(0.8)
    expect((head as any)._serializePayload().morphOverrides).toBeUndefined()
    head.clearMorphPreview()
    expect(head.getMorph('jawOpen')).toBe(0)
  })

  it('reads a saved asset’s defaults across its models, and keeps them to the morphs a mesh has', () => {
    const json = { model: { morphDefaults: { smile: 0.5 } }, children: [{ model: { morphDefaults: { jawOpen: 0.2 } }, children: [] }] }
    const all = assetMorphDefaults(json)
    expect(all).toEqual({ smile: 0.5, jawOpen: 0.2 })
    expect(defaultsFor(all, ['jawOpen', 'blink'])).toEqual({ jawOpen: 0.2 })
  })

  it('finds each name\'s first model, for reading a row without a search per row', () => {
    const head = part('Head', ['jawOpen', 'smile']), teeth = part('Teeth', ['jawOpen', 'tongueOut'])
    const owners = morphOwners([head, teeth])
    expect(owners.get('jawOpen')).toBe(head)
    expect(owners.get('tongueOut')).toBe(teeth)
    expect(owners.has('blink')).toBe(false)
  })

  // A gizmo drag emits a scene change every frame; the rows re-render only when this changes.
  it('changes its signature with what the rows show, not with a part moving', () => {
    const head = part('Head', ['jawOpen', 'smile']), teeth = part('Teeth', ['jawOpen'])
    const models = [head, teeth]
    const at = morphRowsSignature(models)
    head.setPosition([1, 2, 3])
    expect(morphRowsSignature(models)).toBe(at)

    withMorphDefault(models, 'smile', 0.5)            // a default: a new defaults object
    const defaulted = morphRowsSignature(models)
    expect(defaulted).not.toBe(at)

    teeth.setMorph('jawOpen', 0.25)                    // a held value
    const held = morphRowsSignature(models)
    expect(held).not.toBe(defaulted)
    teeth.setMorph('jawOpen', 0.75)
    expect(morphRowsSignature(models)).not.toBe(held)

    expect(morphRowsSignature([head, part('Teeth', ['jawOpen'])])).not.toBe(morphRowsSignature(models)) // a rebuilt model
  })
})
