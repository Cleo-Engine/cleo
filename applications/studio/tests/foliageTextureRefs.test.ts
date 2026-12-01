import { describe, expect, it } from 'vitest'
import { collectFoliageLayerTextureIds, collectFoliageRuleTextureIds } from '../src/utils/terrainMaterials'

// A tree's octahedral impostor is two textures: its views and their normals. A scene's references (what the asset
// graph, the bundle and a publish read) must name both, from the rules as saved and from the live layers alike;
// missing the normals, the Valley's scene listed every tree's impostor normals as unused.

describe('the textures a foliage plant draws with', () => {
  it('a saved rule or layer names its impostor and the impostor\'s normals', () => {
    const ids = new Set<string>()
    collectFoliageRuleTextureIds([{
      name: 'Spruce', billboard: { textureId: 'spruce__impostor', textures: { normal: 'spruce__impostorNormal' } },
    }], ids)
    expect([...ids].sort()).toEqual(['spruce__impostor', 'spruce__impostorNormal'])
  })

  it('a live layer names them too', () => {
    const ids = new Set<string>()
    collectFoliageLayerTextureIds([{ billboardTextureId: 'oak__impostor', billboardNormalTextureId: 'oak__impostorNormal', levels: [] }], ids)
    expect([...ids].sort()).toEqual(['oak__impostor', 'oak__impostorNormal'])
  })
})
