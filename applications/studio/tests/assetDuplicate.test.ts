import { describe, it, expect } from 'vitest'
import { copyBaseName, planDuplicate } from '../src/features/assets/duplicatePlan'
import type { VfsEntry, VfsIndex } from '../src/utils/vfs'

const entry = (path: string, kind: VfsEntry['kind'], assetId: string): VfsEntry => ({ path, kind, assetId })

const VFS: VfsIndex = {
  version: 1,
  folders: ['/Props', '/Props/Rocks', '/Poly Haven', '/Poly Haven/Models', '/Poly Haven/Models/Stool'],
  entries: [
    entry('/Props/Rock.mat', 'material', 'm1'),
    entry('/Props/Rock (2).mat', 'material', 'm2'),
    entry('/Props/Rock · Crate.mati', 'material', 'i1'),
    entry('/Props/Crate.model', 'model', 'c1'),
    entry('/Props/Rocks/Boulder.model', 'model', 'b1'),
    entry('/Props/Rocks/Source/boulder.png', 'image', 'tex1'),
    entry('/Poly Haven/Models/Stool/Stool.model', 'model', 's1'),
    entry('/Level.scene', 'scene', 'sc1'),
  ],
}
const OPTS = { roots: ['/Poly Haven'], landing: '/Props' }

describe('the asset explorer Duplicate', () => {
  it('copies an asset beside itself under the first free number', () => {
    const plan = planDuplicate(VFS, ['/Props/Crate.model'], OPTS)
    expect(plan.folders).toEqual([])
    expect(plan.copies).toEqual([{ source: VFS.entries[3], path: '/Props/Crate (2).model' }])
  })

  it('counts a copy of a copy on from the original name', () => {
    expect(copyBaseName('Rock (2)')).toBe('Rock')
    expect(copyBaseName('Rock (2) final')).toBe('Rock (2) final')
    expect(copyBaseName(' (2)')).toBe(' (2)')
    // "Rock" and "Rock (2)" exist, so a copy of either is "Rock (3)".
    expect(planDuplicate(VFS, ['/Props/Rock (2).mat'], OPTS).copies.map(c => c.path)).toEqual(['/Props/Rock (3).mat'])
    expect(planDuplicate(VFS, ['/Props/Rock.mat'], OPTS).copies.map(c => c.path)).toEqual(['/Props/Rock (3).mat'])
  })

  it('keeps a material instance an instance', () => {
    expect(planDuplicate(VFS, ['/Props/Rock · Crate.mati'], OPTS).copies[0].path).toBe('/Props/Rock · Crate (2).mati')
  })

  it('names several copies apart within one duplicate', () => {
    const plan = planDuplicate(VFS, ['/Props/Rock.mat', '/Props/Rock (2).mat', '/Level.scene'], OPTS)
    expect(plan.copies.map(c => c.path)).toEqual(['/Props/Rock (3).mat', '/Props/Rock (4).mat', '/Level (2).scene'])
  })

  it('copies a folder whole, once, even with something inside it also selected', () => {
    const plan = planDuplicate(VFS, ['/Props/Rocks', '/Props/Rocks/Boulder.model'], OPTS)
    expect(plan.folders).toEqual(['/Props/Rocks (2)'])
    expect(plan.copies).toEqual([
      { source: VFS.entries[4], path: '/Props/Rocks (2)/Boulder.model' },
      { source: VFS.entries[5], path: '/Props/Rocks (2)/Source/boulder.png' },
    ])
    const outer = planDuplicate(VFS, ['/Props'], OPTS)
    expect(outer.folders).toEqual(['/Props (2)', '/Props (2)/Rocks'])
    expect(outer.copies.map(c => c.path)).toContain('/Props (2)/Rocks/Boulder.model')
  })

  it('makes nothing inside an asset source: the copy lands in the game', () => {
    expect(planDuplicate(VFS, ['/Poly Haven/Models/Stool/Stool.model'], OPTS).copies[0].path).toBe('/Props/Stool.model')
    // Browsing inside the source itself: the application's root.
    const inside = { ...OPTS, landing: '/Poly Haven/Models' }
    expect(planDuplicate(VFS, ['/Poly Haven/Models/Stool'], inside).folders).toEqual(['/Stool'])
  })

  it("copies a texture once, not its image too, which would come back as a third, hash-named texture", () => {
    const vfs: VfsIndex = {
      version: 1,
      folders: ['/Chair', '/Chair/Oak', '/Chair/Oak/Textures', '/Chair/Oak/Textures/Source', '/Chair/Sfx', '/Chair/Sfx/Source', '/Chair/Empty'],
      entries: [
        entry('/Chair/Oak/Oak.mat', 'material', 'oak'),
        entry('/Chair/Oak/Textures/oak_diff.tex', 'texture', 'oak_diff.png'),
        entry('/Chair/Oak/Textures/Source/oak_diff.png', 'image', 'oak_diff.png'),
        entry('/Chair/Sfx/creak.sound', 'soundSample', 'creak.wav'),
        entry('/Chair/Sfx/Source/creak.wav', 'audioSource', 'creak.wav'),
      ],
    }
    const plan = planDuplicate(vfs, ['/Chair'], { roots: [], landing: '/' })
    expect(plan.copies.map(c => c.path).sort()).toEqual([
      '/Chair (2)/Oak/Oak.mat', '/Chair (2)/Oak/Textures/oak_diff.tex', '/Chair (2)/Sfx/creak.sound',
    ])
    // No Source folders the skipped files alone would have filled; an empty folder is still copied.
    expect(plan.folders.sort()).toEqual(['/Chair (2)', '/Chair (2)/Empty', '/Chair (2)/Oak', '/Chair (2)/Oak/Textures', '/Chair (2)/Sfx'])
    // Selected on its own, an image is still copied.
    expect(planDuplicate(vfs, ['/Chair/Oak/Textures/Source/oak_diff.png'], { roots: [], landing: '/' }).copies.map(c => c.path))
      .toEqual(['/Chair/Oak/Textures/Source/oak_diff (2).png'])
    // Selected with its texture, it is not.
    expect(planDuplicate(vfs, ['/Chair/Oak/Textures/oak_diff.tex', '/Chair/Oak/Textures/Source/oak_diff.png'], { roots: [], landing: '/' })
      .copies.map(c => c.source.kind)).toEqual(['texture'])
  })

  it('never copies a root or something that is not there', () => {
    expect(planDuplicate(VFS, ['/', '/Poly Haven', '/Nope.mat'], OPTS)).toEqual({ folders: [], copies: [] })
  })
})
