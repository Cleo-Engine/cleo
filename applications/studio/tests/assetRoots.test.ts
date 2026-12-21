import { describe, expect, it } from 'vitest'
import {
  copyRefusal, createRefusal, deleteRefusal, externalRootOf, externalRootsOf, landingFolderFor, moveRefusal, renameRefusal,
} from '../src/utils/assetRoots'

// The Assets explorer's roots: the application's own under '/', and beside it one per asset source and Creator. What
// came from elsewhere moves into the application; nothing goes the other way.

const ROOTS = ['/Poly Haven', '/Creator']

describe('externalRootsOf', () => {
  it('names a root per source the index has a folder for, sources first, Creator last', () => {
    const folders = ['/Props', '/Creator', '/Creator/FX', '/Poly Haven', '/Poly Haven/Models', '/Sketchfab']
    expect(externalRootsOf(folders, ['Poly Haven', 'Sketchfab', 'Absent'])).toEqual(['/Poly Haven', '/Sketchfab', '/Creator'])
  })

  it('keeps a source apart with its addon off, from the name its downloads recorded', () => {
    // The same list the explorer builds: registered sources (none here) plus provenance names.
    expect(externalRootsOf(['/Poly Haven'], ['Poly Haven'])).toEqual(['/Poly Haven'])
    expect(externalRootsOf(['/Poly Haven'], [])).toEqual([])
  })

  it('has no roots in a project with neither folder', () => {
    expect(externalRootsOf(['/Props'], ['Poly Haven'])).toEqual([])
  })
})

describe('the one-way rule', () => {
  it('knows which root a path is in', () => {
    expect(externalRootOf('/Poly Haven/Models/Stool.model', ROOTS)).toBe('/Poly Haven')
    expect(externalRootOf('/Creator', ROOTS)).toBe('/Creator')
    expect(externalRootOf('/Creatures/Wolf.model', ROOTS)).toBeNull()
    expect(externalRootOf('/', ROOTS)).toBeNull()
  })

  it('moves out of a root into the game, never into one, and never a root itself', () => {
    expect(moveRefusal('/Poly Haven/Models/Stool.model', '/Props', ROOTS)).toBeNull()
    expect(moveRefusal('/Creator/FX/Fire.vfx', '/', ROOTS)).toBeNull()
    expect(moveRefusal('/Props/Rock.mat', '/Poly Haven/Models', ROOTS)).toMatch(/into Poly Haven/)
    expect(moveRefusal('/Props/Rock.mat', '/Creator', ROOTS)).toMatch(/into Creator/)
    expect(moveRefusal('/Poly Haven/Models/Stool.model', '/Creator/FX', ROOTS)).toMatch(/into Creator/)
    expect(moveRefusal('/Creator/FX/Fire.vfx', '/Creator/Other', ROOTS)).toMatch(/into Creator/)
    expect(moveRefusal('/Poly Haven', '/Props', ROOTS)).toMatch(/stays where it is/)
    expect(moveRefusal('/', '/Props', ROOTS)).toMatch(/stays where it is/)
  })

  it('copies out of a root, never into one, and makes no folder in one', () => {
    expect(copyRefusal('/Props', ROOTS)).toBeNull()
    expect(copyRefusal('/Creator/FX', ROOTS)).toMatch(/copied into Creator/)
    expect(createRefusal('/', ROOTS)).toBeNull()
    expect(createRefusal('/Poly Haven', ROOTS)).toMatch(/Poly Haven/)
  })

  it('renames and deletes downloads, never a root, never what Cleo Creator keeps (moved out or not)', () => {
    expect(renameRefusal('/Poly Haven/Models/Stool.model', ROOTS)).toBeNull()
    expect(renameRefusal('/Poly Haven', ROOTS)).toMatch(/keeps its name/)
    expect(renameRefusal('/Creator/FX/Fire.vfx', ROOTS)).toMatch(/Cleo Creator/)
    expect(renameRefusal('/Props/Fire.vfx', ROOTS, true)).toMatch(/Cleo Creator/)
    expect(renameRefusal('/Props/Rock.mat', ROOTS)).toBeNull()

    const none = () => false
    expect(deleteRefusal(['/Poly Haven/Models/Stool.model'], ROOTS, none)).toBeNull()
    expect(deleteRefusal(['/Poly Haven'], ROOTS, none)).toMatch(/stays/)
    expect(deleteRefusal(['/Creator/FX/Fire.vfx'], ROOTS, none)).toMatch(/Cleo Creator/)
    // An application folder holding a Creator asset someone moved into it.
    expect(deleteRefusal(['/Props'], ROOTS, p => p === '/Props')).toMatch(/Cleo Creator/)
  })

  it('lands new assets in the game while a root is browsed', () => {
    expect(landingFolderFor('/Props', ROOTS)).toBe('/Props')
    expect(landingFolderFor('/Poly Haven/Models', ROOTS)).toBe('/')
    expect(landingFolderFor('/Creator', ROOTS)).toBe('/')
  })
})
