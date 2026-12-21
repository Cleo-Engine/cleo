import { describe, expect, it } from 'vitest'
import { studioKeys } from '@cleo/app-kit/creatorLibrary/studioModels'
import { animationPrefix, libKey, modelKey, modelPrefix } from '../src/utils/storageKeys'
import { projectPrefix } from '../src/utils/projectScope'

// The Creator reads a Studio project's models through app-kit's studioModels.ts, which writes down Studio's storage
// keys a second time: they must stay the keys Studio itself writes, or the Creator reads nothing (or another project).

describe("the Creator's reader of Studio models", () => {
  it('uses the keys Studio stores a project\'s models, libraries and image bytes under', () => {
    expect(studioKeys.modelPrefix('p1')).toBe(modelPrefix('p1'))
    expect(studioKeys.model('p1', 'm1')).toBe(modelKey('m1', 'p1'))
    expect(studioKeys.animationPrefix('p1')).toBe(animationPrefix('p1'))
    for (const lib of ['textures', 'materials', 'rigs', 'animations'] as const) expect(studioKeys.library('p1', lib)).toBe(libKey(lib, 'p1'))
    expect(studioKeys.project('p1')).toBe(projectPrefix('p1'))
    expect(studioKeys.image('p1', 'img')).toBe(`${projectPrefix('p1')}img`)
  })
})
