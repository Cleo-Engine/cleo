import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ICON_CATEGORY_HEX, ICON_CATEGORY_TEXT, ICON_FOLDER_HEX, hexToRgb01, readableLightColor, rgb01ToHex, type IconCategory,
} from '@cleo/app-kit/ui/iconCategories'
import { ASSET_CATEGORY, iconFor, iconForPath } from '../src/features/assets/assetKinds'
import { ADD_ITEM_CATEGORY, NODE_CATEGORY, addItemCategory, nodeCategoryOf } from '../src/features/sceneInspector/nodeCategories'
import { ADD_ITEMS } from '../src/features/sceneInspector/addCatalog'
import { KIND_LABEL, type AssetKind } from '../src/utils/vfs'

// Node icons and asset icons share one palette by category: a Sound node and the sound it plays are the same pink, a
// sky and a landscape material the same blue (the user's ask, 2026-12-10). The colour lives twice, as a --cat-* token
// for chrome and as a hex for what cannot read one (data-URI asset icons, viewport badges): these keep them one.

const root = join(__dirname, '..', '..')
const theme = readFileSync(join(root, 'app-kit', 'src', 'styles', 'theme.css'), 'utf8')
const preset = readFileSync(join(root, 'app-kit', 'tailwind.preset.js'), 'utf8')

/** A theme token's channels, as the `#rrggbb` they spell. */
function tokenHex(name: string): string {
  const m = theme.match(new RegExp(`--${name}:\\s*(\\d+)\\s+(\\d+)\\s+(\\d+);`))
  expect(m, name).toBeTruthy()
  return rgb01ToHex([+m![1] / 255, +m![2] / 255, +m![3] / 255])
}

const CATEGORIES = Object.keys(ICON_CATEGORY_HEX) as IconCategory[]
/** The token and Tailwind key a category is spelled with (`twoD` is `2d`). */
const tokenOf = (c: IconCategory) => (ICON_CATEGORY_TEXT[c].replace(/^text-/, ''))

const svgOf = (uri: string) => decodeURIComponent(uri.slice('data:image/svg+xml;utf8,'.length))

describe('one palette, two spellings', () => {
  it('has a theme token and a Tailwind colour for every category, the same colour as its hex', () => {
    for (const c of CATEGORIES) {
      expect(tokenHex(tokenOf(c)), c).toBe(ICON_CATEGORY_HEX[c])
      expect(preset, c).toContain(`rgbVar('--${tokenOf(c)}')`)
    }
    // The scene tree's UI rows have always been this cyan: the UI category is that colour, not a second one.
    expect(tokenHex('node-ui')).toBe(ICON_CATEGORY_HEX.ui)
    // A folder is the theme's highlight.
    expect(tokenHex('highlight')).toBe(ICON_FOLDER_HEX)
  })
})

describe('asset icons', () => {
  const kinds = Object.keys(KIND_LABEL) as AssetKind[]

  it('draws every kind in its category colour, and nothing else', () => {
    for (const kind of kinds) {
      const svg = svgOf(iconFor(kind))
      expect(svg, kind).toContain(`stroke="${ICON_CATEGORY_HEX[ASSET_CATEGORY[kind]]}"`)
      // Every colour in it is that one: no second hue left over from the per-kind palette.
      const hexes = new Set(svg.match(/#[0-9a-f]{6}/gi)!.map(h => h.toLowerCase()))
      expect([...hexes], kind).toEqual([ICON_CATEGORY_HEX[ASSET_CATEGORY[kind]]])
    }
    expect(svgOf(iconForPath('material', '/Rock.mati'))).toContain(`stroke="${ICON_CATEGORY_HEX.geometry}"`)
  })

  it('makes audio pink and the environment blue, as the nodes are', () => {
    for (const kind of ['audioSource', 'soundSample', 'music', 'dialogue', 'surface'] as AssetKind[]) expect(ASSET_CATEGORY[kind]).toBe('audio')
    for (const kind of ['landscapeGeometry', 'terrainMaterial'] as AssetKind[]) expect(ASSET_CATEGORY[kind]).toBe('environment')
    expect(ASSET_CATEGORY.particleSystem).toBe(nodeCategoryOf('particleSystem'))
    expect(ASSET_CATEGORY.sequence).toBe(nodeCategoryOf('sequence'))
    expect(ASSET_CATEGORY.music).toBe(nodeCategoryOf('music'))
    expect(ASSET_CATEGORY.dialogue).toBe(nodeCategoryOf('dialogue'))
    expect(ASSET_CATEGORY.model).toBe(nodeCategoryOf('model'))
    // A scan is the colour of the node that shows it.
    expect(ASSET_CATEGORY.pointCloud).toBe(nodeCategoryOf('pointCloud'))
    expect(ASSET_CATEGORY.splats).toBe(nodeCategoryOf('splats'))
  })
})

describe('node icons', () => {
  it('puts the audio nodes in pink, the environment in blue, a light in its own colour', () => {
    for (const t of ['sound', 'reverbZone', 'listener', 'footsteps', 'music', 'dialogue']) expect(nodeCategoryOf(t), t).toBe('audio')
    for (const t of ['skyLight', 'lightProbe', 'giVolume', 'volumetricFog', 'skybox', 'skyAtmosphere', 'volumetricClouds',
      'landscape', 'wind', 'weather', 'waterVolume', 'exposureVolume', 'occlusionVolume', 'fluidVolume']) {
      expect(nodeCategoryOf(t), t).toBe('environment')
    }
    expect(nodeCategoryOf('light')).toBe('light')
    for (const t of Object.keys(NODE_CATEGORY)) if (t.startsWith('ui')) expect(NODE_CATEGORY[t as keyof typeof NODE_CATEGORY], t).toBe('ui')
  })

  it('colours an Add palette item by the node it adds, whatever group it sits in', () => {
    const ids = new Set(ADD_ITEMS.map(i => i.id))
    for (const id of Object.keys(ADD_ITEM_CATEGORY)) expect(ids.has(id), id).toBe(true)
    const item = (id: string) => ADD_ITEMS.find(i => i.id === id)!
    expect(addItemCategory(item('skyLight'))).toBe('environment')   // listed with the lights
    expect(addItemCategory(item('wind'))).toBe('environment')       // listed with the simulations
    expect(addItemCategory(item('sequence'))).toBe('cinematics')    // listed with gameplay
    expect(addItemCategory(item('navMesh'))).toBe(nodeCategoryOf('navMesh'))
    expect(addItemCategory(item('trigger'))).toBe(nodeCategoryOf('trigger'))
    expect(addItemCategory(item('camera2D'))).toBe(nodeCategoryOf('camera2D'))
    expect(addItemCategory(item('landscape'))).toBe(nodeCategoryOf('landscape'))
  })
})

describe('a light shows its own colour', () => {
  it('keeps the hue, at full strength and a touch toward white', () => {
    const [r, g, b] = readableLightColor([1, 0.2, 0.1])
    expect(r).toBeCloseTo(1)
    expect(g).toBeGreaterThan(b)
    expect(b).toBeGreaterThan(0.1)
    // A dim light reads as brightly as a strong one of the same hue.
    const dim = readableLightColor([0.1, 0.02, 0.01]), strong = readableLightColor([1, 0.2, 0.1])
    dim.forEach((v, i) => expect(v).toBeCloseTo(strong[i], 6))
  })

  it('falls back to the lights\' warm white for a black light', () => {
    expect(readableLightColor([0, 0, 0])).toEqual(hexToRgb01(ICON_CATEGORY_HEX.light))
  })
})
