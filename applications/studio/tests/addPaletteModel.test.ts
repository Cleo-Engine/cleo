import { describe, expect, it } from 'vitest'
import { ADD_CATEGORIES, ADD_ITEMS, findAddItem, type AddItem } from '../src/features/sceneInspector/addCatalog'
import {
  ADD_CATEGORY_GLYPH, RECENT_SHOWN, activeSectionAt, matchTier, moveHighlight, paletteSections, rememberedCategory,
  type PaletteInput,
} from '../src/features/sceneInspector/addPaletteModel'

// The Add palettes' list (AddNew.tsx): which sections it shows, what a search finds and in what order, which section
// the list is in, and where the arrow keys go.

const input = (patch: Partial<PaletteInput> = {}): PaletteInput => ({
  scope: 'scene', dimension: '3D', allowed: () => true, recent: [], favourites: [], query: '', ...patch,
})
const sectionIds = (p: Partial<PaletteInput>) => paletteSections(input(p)).map(s => s.id)
const firstIds = (p: Partial<PaletteInput>, n = 3) => paletteSections(input(p)).flatMap(s => s.items).slice(0, n).map(i => i.id)

describe('the palette sections', () => {
  it('lists every category of its half, in the catalog order, and the 2D view first in 2D', () => {
    expect(sectionIds({})).toEqual(['gameplay', 'cameras', 'lights', 'audio', 'sprites', 'primitives', 'complex', 'environment', 'effects', 'simulation', 'data'])
    expect(sectionIds({ dimension: '2D' })).toEqual(['sprites', 'gameplay', 'lights', 'audio', 'effects', 'data'])
    expect(sectionIds({ scope: 'ui' })).toEqual(['uiLayout', 'uiCore', 'uiWidgets', 'uiPresets'])
  })

  it('offers nothing when the project leaves every feature out', () => {
    expect(paletteSections(input({ allowed: () => false }))).toEqual([])
  })

  it('leads with Recent and Favourites only once they hold something this palette offers', () => {
    expect(sectionIds({ recent: ['uiButton'], favourites: ['sprite2DOnlyMadeUp'] })[0]).toBe('gameplay')
    const ids = sectionIds({ recent: ['pointLight', 'cube'], favourites: ['perspectiveCamera'] })
    expect(ids.slice(0, 3)).toEqual(['recent', 'favourites', 'gameplay'])
  })

  it('keeps Recent to the last few added, in order, and drops what this view does not offer', () => {
    const many = ADD_ITEMS.filter(i => !i.dimension && !i.category.startsWith('ui')).map(i => i.id)
    const recent = paletteSections(input({ recent: many }))[0]
    expect(recent.id).toBe('recent')
    expect(recent.items.map(i => i.id)).toEqual(many.slice(0, RECENT_SHOWN))

    const landscape = findAddItem('landscape')!
    expect(landscape.dimension).toBe('3D')
    const in2D = paletteSections(input({ dimension: '2D', recent: ['landscape', 'empty'] }))[0]
    expect(in2D.items.map(i => i.id)).toEqual(['empty'])
  })

  it('gives every category a rail glyph', () => {
    for (const c of ADD_CATEGORIES) expect(ADD_CATEGORY_GLYPH[c.value], c.value).toBeTypeOf('function')
  })
})

describe('the palette search', () => {
  it('lists only the categories with a match, without Recent or Favourites', () => {
    const sections = paletteSections(input({ query: 'spot', recent: ['spotlight'], favourites: ['spotlight'] }))
    expect(sections.map(s => s.id)).toEqual(['lights'])
    expect(sections[0].items.map(i => i.id)).toEqual(['spotlight'])
  })

  it('puts the whole name first, then what was added lately, then the better match', () => {
    // "cube": the Cube itself beats a recently added Rounded Cube.
    expect(firstIds({ query: 'cube', recent: ['roundedCube'] }, 1)).toEqual(['cube'])
    // "cu": the recent one leads the label matches, then the names starting with it.
    const cu = firstIds({ query: 'cu', recent: ['roundedCube'] }, 2)
    expect(cu[0]).toBe('roundedCube')
    expect(['cube', 'curvedWall']).toContain(cu[1])
  })

  it('finds a whole category by its name, after every label match', () => {
    const lights = paletteSections(input({ query: 'lights' }))
    expect(lights.find(s => s.id === 'lights')?.items.length).toBe(5)
    const tiers = (item: AddItem) => matchTier(item, 'lights', 'Lights')
    expect(tiers(findAddItem('pointLight')!)).toBe(4)
  })

  it('needs every word typed', () => {
    const item = findAddItem('spiralStairs')!
    expect(matchTier(item, 'spiral st', 'Complex Geometries')).toBe(1)
    expect(matchTier(item, 'stairs spiral', 'Complex Geometries')).toBe(2)
    expect(matchTier(item, 'spiral cube', 'Complex Geometries')).toBeNull()
    expect(matchTier(item, 'complex spiral', 'Complex Geometries')).toBe(4)
  })

  it('finds nothing for nonsense', () => {
    expect(paletteSections(input({ query: 'zzqx' }))).toEqual([])
  })
})

describe('where the list is', () => {
  it('is in the last section whose top has reached the top of the view', () => {
    const tops = [0, 100, 250, 400]
    expect(activeSectionAt(tops, 0, false)).toBe(0)
    expect(activeSectionAt(tops, 98, false)).toBe(0)
    expect(activeSectionAt(tops, 100, false)).toBe(1)
    expect(activeSectionAt(tops, 320, false)).toBe(2)
    expect(activeSectionAt(tops, 320, true)).toBe(3)
    expect(activeSectionAt([], 0, false)).toBe(-1)
  })

  it('opens at the remembered category while it is offered, else the first', () => {
    expect(rememberedCategory('lights', ['gameplay', 'lights'])).toBe('lights')
    expect(rememberedCategory('cameras', ['sprites', 'gameplay'])).toBe('sprites')
    expect(rememberedCategory(null, [])).toBeNull()
  })
})

describe('the arrow keys', () => {
  // Two sections: five items in two columns (rows 0-1, 2-3, 4), then three (5-6, 7).
  const counts = [5, 3]
  it('moves down and up a row, keeping the column, across sections too', () => {
    expect(moveHighlight(counts, 0, 'down', 2)).toBe(2)
    expect(moveHighlight(counts, 3, 'down', 2)).toBe(4)
    expect(moveHighlight(counts, 4, 'down', 2)).toBe(5)
    expect(moveHighlight(counts, 6, 'down', 2)).toBe(7)
    expect(moveHighlight(counts, 7, 'down', 2)).toBe(7)
    expect(moveHighlight(counts, 6, 'up', 2)).toBe(4)
    expect(moveHighlight(counts, 5, 'up', 2)).toBe(4)
    expect(moveHighlight(counts, 1, 'up', 2)).toBe(1)
  })

  it('clamps the column to a shorter row', () => {
    expect(moveHighlight([3, 1], 1, 'down', 2)).toBe(2)
    expect(moveHighlight([3, 1], 2, 'down', 2)).toBe(3)
    expect(moveHighlight([3, 1], 3, 'up', 2)).toBe(2)
    expect(moveHighlight([4, 2], 4, 'up', 3)).toBe(3)
  })

  it('steps through the items with left and right, and stops at the ends', () => {
    expect(moveHighlight(counts, 0, 'left', 2)).toBe(0)
    expect(moveHighlight(counts, 4, 'right', 2)).toBe(5)
    expect(moveHighlight(counts, 7, 'right', 2)).toBe(7)
    expect(moveHighlight([], 0, 'down', 2)).toBe(0)
  })
})
