import { Glyph } from '../sceneInspector/iconBase'

// Glyphs the atlas views share: the tileset tab's toolbar and the tile palette.

/** Empty tiles covered over: a dashed square struck through. */
export const HideEmptyIcon = () => <Glyph><path d='M5 5h3M11 5h2M16 5h3v3M19 11v2M19 16v3h-3M13 19h-2M8 19H5v-3M5 13v-2M5 8V5' /><path d='M4 20 20 4' /></Glyph>
/** Regions drawn on the atlas: a rectangle with its sizing grip. */
export const RegionEditIcon = () => <Glyph><rect x='4' y='4' width='13' height='11' rx='1' /><rect x='15' y='13' width='5' height='5' rx='1' fill='currentColor' stroke='none' /></Glyph>
