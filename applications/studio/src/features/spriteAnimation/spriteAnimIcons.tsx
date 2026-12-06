import { Glyph } from '../sceneInspector/iconBase'

// Glyphs of the sprite animation tab's toolbar and clip list.

/** Onion skin: the frame with the ones either side faint behind it. */
export const OnionIcon = () => (
  <Glyph><rect x='3' y='7' width='9' height='11' rx='1' opacity='0.35' /><rect x='12' y='7' width='9' height='11' rx='1' opacity='0.35' /><rect x='7.5' y='5' width='9' height='14' rx='1' /></Glyph>
)
/** Hitboxes: a figure with a box round its fist. */
export const HitboxIcon = () => (
  <Glyph><circle cx='8' cy='6' r='2' /><path d='M8 8v6l-2 6M8 14l2 6M8 10l5-1' /><rect x='13' y='6' width='7' height='6' rx='0.5' strokeDasharray='2 1.5' /></Glyph>
)
/** Pick the pivot: a crosshair over a ground line. */
export const PivotPickIcon = () => (
  <Glyph><circle cx='12' cy='12' r='4' /><path d='M12 3v5M12 16v5M3 12h5M16 12h5' /></Glyph>
)
/** The clip a sprite plays when nothing picks another: a filled marker. */
export const DefaultClipIcon = () => (
  <Glyph><path d='M6 4h12v16l-6-4-6 4z' fill='currentColor' stroke='none' /></Glyph>
)
/** Add the picked tiles as frames. */
export const AddFramesIcon = () => (
  <Glyph><rect x='3' y='6' width='7' height='12' rx='1' /><path d='M17 8v8M13 12h8' /></Glyph>
)
/** Put the picked tiles in place of the selected frames. */
export const ReplaceFramesIcon = () => (
  <Glyph><rect x='3' y='6' width='7' height='12' rx='1' /><path d='M14 9h6l-2-2M20 15h-6l2 2' /></Glyph>
)
/** A new clip. */
export const AddClipIcon = () => <Glyph><path d='M12 5v14M5 12h14' /></Glyph>
/** Try it earlier. */
export const EarlierIcon = () => <Glyph><path d='m6 15 6-6 6 6' /></Glyph>
/** Try it later. */
export const LaterIcon = () => <Glyph><path d='m6 9 6 6 6-6' /></Glyph>
