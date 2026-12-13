import { describe, expect, it } from 'vitest'
import { morphNamesOf } from '../src/features/morphs/morphRows'
import { assetCorrectives, assetWithCorrectives } from '../src/utils/modelClips'
import { faceTextureIds, facesAsTextureUsers, type FaceAsset } from '../src/utils/faces'
import { referencedTextureIds } from '../src/utils/textureStore'
import { edgesOfAsset } from '../src/utils/assetEdges'

// Milestone 7's Studio side: in-between shapes are not rows of their own, a skeleton's corrective shapes are carried
// into every model on it, and a face's wrinkle maps are textures the project keeps (and ships).

describe('in-between shapes', () => {
  it('are left out of the morph rows: they follow their morph', () => {
    const models = [{ morphNames: ['smile', 'smile@40', 'smile@70', 'frown'] }, { morphNames: ['frown', 'lone@50'] }]
    expect(morphNamesOf(models as never)).toEqual(['smile', 'frown', 'lone@50'])
  })
})

describe('corrective shapes on a skeleton', () => {
  const asset = () => ({ id: 'm', nodeJson: { name: 'Root', model: { skin: { joints: [] } }, children: [{ name: 'Body', model: { skin: { joints: [] } } }] } })
  const list = [{ morph: 'elbowBend', bone: 'Forearm', axis: 'x', from: 0, to: 120 }]

  it('are written into every skinned model of a model asset, and taken out again', () => {
    const a = asset()
    const withThem = assetWithCorrectives(a as never, list) as typeof a
    expect(withThem).not.toBe(a)
    expect((withThem.nodeJson.model.skin as { correctives?: unknown }).correctives).toEqual(list)
    expect((withThem.nodeJson.children[0].model.skin as { correctives?: unknown }).correctives).toEqual(list)
    expect(assetCorrectives(withThem as never)).toEqual(list)
    expect(assetWithCorrectives(withThem as never, list)).toBe(withThem)       // unchanged: the same asset
    const without = assetWithCorrectives(withThem as never, null) as typeof a
    expect(assetCorrectives(without as never)).toBeNull()
  })
})

describe('a face’s wrinkle maps', () => {
  const face: FaceAsset = { version: 2, id: 'f', name: 'F', controls: {}, wrinkles: { normal: 'wrinkleTex', mask: 'maskTex', base: 'headNormal', regions: [['browInnerUp']] } }

  it('are textures the face uses: kept by the texture walkers, and edges in the asset graph', () => {
    expect(faceTextureIds(face)).toEqual(['wrinkleTex', 'maskTex'])
    expect(faceTextureIds({ wrinkles: undefined })).toEqual([])
    expect([...referencedTextureIds(facesAsTextureUsers([face]))].sort()).toEqual(['maskTex', 'wrinkleTex'])
    const edges = edgesOfAsset('face', face).filter(e => e.to.kind === 'texture').map(e => e.to.id).sort()
    expect(edges).toEqual(['maskTex', 'wrinkleTex'])
  })
})
