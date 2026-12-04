import React from 'react'
import { Glyph } from '@cleo/app-kit/ui'

// The script editor toolbar's glyphs (ScriptEditorToolbar.tsx): 24-unit, currentColor, sized by their box.

type P = React.SVGProps<SVGSVGElement>

/** Sticky scroll: a header held at the top over the lines that scroll under it. */
export const StickyScrollIcon = (p: P) => (
  <Glyph {...p}><rect x='4' y='3.5' width='16' height='5' rx='1.5' /><path d='M6.5 12.5h11M6.5 16.5h8M6.5 20.5h10' /></Glyph>
)

/** Bracket pairs: a pair of braces. */
export const BracketPairsIcon = (p: P) => (
  <Glyph {...p}>
    <path d='M9 4c-2 0-3 1-3 3v2.5C6 11 5 12 4 12c1 0 2 1 2 2.5V17c0 2 1 3 3 3' />
    <path d='M15 4c2 0 3 1 3 3v2.5c0 1.5 1 2.5 2 2.5-1 0-2 1-2 2.5V17c0 2-1 3-3 3' />
  </Glyph>
)

/** The minimap: a page with its miniature down the right edge. */
export const MinimapIcon = (p: P) => (
  <Glyph {...p}>
    <rect x='3' y='4' width='18' height='16' rx='2' /><path d='M15 4v16M6 8.5h6M6 12h4.5M6 15.5h6' />
    <rect x='16.5' y='7' width='3' height='4' rx='0.6' fill='currentColor' stroke='none' />
  </Glyph>
)

/** Wheel zoom: a magnifier with a plus. */
export const WheelZoomIcon = (p: P) => (
  <Glyph {...p}><circle cx='10.5' cy='10.5' r='6' /><path d='M15 15l5 5M10.5 8v5M8 10.5h5' /></Glyph>
)

/** Format on save: tidied lines and a tick. */
export const FormatOnSaveIcon = (p: P) => (
  <Glyph {...p}><path d='M4 5.5h12M7.5 9.5h10M7.5 13.5h7M4 17.5h6' /><path d='M14 18l2.5 2.5L21 16' /></Glyph>
)

/** Parameter hints: a name and its colon inside a call's parentheses. */
export const ParamHintsIcon = (p: P) => (
  <Glyph {...p}>
    <path d='M7 4.5c-3 3-3 12 0 15M17 4.5c3 3 3 12 0 15' />
    <circle cx='12' cy='9.5' r='1.2' fill='currentColor' stroke='none' /><circle cx='12' cy='14.5' r='1.2' fill='currentColor' stroke='none' />
  </Glyph>
)

/** Helpers: a wand and its sparks. */
export const HelpersIcon = (p: P) => (
  <Glyph {...p}><path d='M4 20 14.5 9.5M13 8l3 3' /><path d='M17 3v3M15.5 4.5h3M20 9v2.5M18.75 10.25h2.5M11 3v2M10 4h2' /></Glyph>
)

/** The node a script's references start from: a target. */
export const AnchorNodeIcon = (p: P) => (
  <Glyph {...p}><circle cx='12' cy='12' r='3.5' /><path d='M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5' /></Glyph>
)

/** A small down chevron: the menu a button opens. */
export const ChevronDownIcon = (p: P) => (
  <Glyph {...p}><path d='M7 10l5 5 5-5' /></Glyph>
)
