import React from 'react'
import { Glyph } from '@cleo/app-kit/ui/icons'

// UI mode's own glyphs: the device frame and its view, the selection's align and distribute, and the authoring
// switches. Inline SVG on app-kit's 24-unit Glyph, sized by their button.

type IconProps = React.SVGProps<SVGSVGElement>

/** A screen with its safe area dashed inside. */
export const SafeAreaIcon = (p: IconProps) => (
  <Glyph {...p}><rect x='3' y='5' width='18' height='14' rx='2' /><rect x='6.5' y='8' width='11' height='8' strokeDasharray='2 1.6' strokeWidth='1.4' /></Glyph>
)

export const ZoomInIcon = (p: IconProps) => (
  <Glyph {...p}><circle cx='10.5' cy='10.5' r='6' /><path d='M15 15l5 5M8 10.5h5M10.5 8v5' /></Glyph>
)

export const ZoomOutIcon = (p: IconProps) => (
  <Glyph {...p}><circle cx='10.5' cy='10.5' r='6' /><path d='M15 15l5 5M8 10.5h5' /></Glyph>
)

/** Four corners closing on a box: fit the frame in the view. */
export const FitIcon = (p: IconProps) => (
  <Glyph {...p}><path d='M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5' /><rect x='8' y='8' width='8' height='8' rx='1' /></Glyph>
)

/** A pointer on a button: the UI answers the pointer as in the application. */
export const PreviewInteractIcon = (p: IconProps) => (
  <Glyph {...p}><rect x='3' y='5' width='14' height='8' rx='2' /><path d='M12 11l7.5 3-3 1.2-1.2 3z' fill='currentColor' /></Glyph>
)

const bar = (x: number, y: number, w: number, h: number) => <rect x={x} y={y} width={w} height={h} rx='1' />

export const AlignLeftIcon = (p: IconProps) => <Glyph {...p}><path d='M4 3v18' />{bar(7, 6, 12, 4)}{bar(7, 14, 7, 4)}</Glyph>
export const AlignCenterXIcon = (p: IconProps) => <Glyph {...p}><path d='M12 3v18' />{bar(5, 6, 14, 4)}{bar(8, 14, 8, 4)}</Glyph>
export const AlignRightIcon = (p: IconProps) => <Glyph {...p}><path d='M20 3v18' />{bar(5, 6, 12, 4)}{bar(10, 14, 7, 4)}</Glyph>
export const AlignTopIcon = (p: IconProps) => <Glyph {...p}><path d='M3 4h18' />{bar(6, 7, 4, 12)}{bar(14, 7, 4, 7)}</Glyph>
export const AlignCenterYIcon = (p: IconProps) => <Glyph {...p}><path d='M3 12h18' />{bar(6, 5, 4, 14)}{bar(14, 8, 4, 8)}</Glyph>
export const AlignBottomIcon = (p: IconProps) => <Glyph {...p}><path d='M3 20h18' />{bar(6, 5, 4, 12)}{bar(14, 10, 4, 7)}</Glyph>
export const DistributeXIcon = (p: IconProps) => <Glyph {...p}><path d='M3 4v16M21 4v16' />{bar(6.5, 7, 3, 10)}{bar(14.5, 7, 3, 10)}</Glyph>
export const DistributeYIcon = (p: IconProps) => <Glyph {...p}><path d='M4 3h16M4 21h16' />{bar(7, 6.5, 10, 3)}{bar(7, 14.5, 10, 3)}</Glyph>
