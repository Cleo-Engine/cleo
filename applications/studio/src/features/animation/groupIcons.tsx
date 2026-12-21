import { Glyph } from '@cleo/app-kit/ui'

// The animator graph's group glyphs, and the state inspector's hold. Inline currentColor SVG, sized by the
// container (see app-kit ui/icons): a `w-4 h-4` box draws one at 16px.

type IconProps = React.SVGProps<SVGSVGElement>

/** Two stacked boxes: put states in a group. */
export const GroupIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3' y='8' width='13' height='11' rx='2' /><path d='M8 5h11a2 2 0 0 1 2 2v10' /></Glyph>
)

/** Two boxes apart: take a group apart, its states back on the graph. */
export const UngroupIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3' y='3' width='8' height='8' rx='1.5' /><rect x='13' y='13' width='8' height='8' rx='1.5' /><path d='M15 6h3a2 2 0 0 1 2 2v2M9 18H6a2 2 0 0 1-2-2v-2' strokeDasharray='2 2' /></Glyph>
)

/** A box with an arrow going in: open a group, or move a state into one. */
export const IntoGroupIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4' /><path d='M20 4l-8 8M12 7v5h5' /></Glyph>
)

/** A box with an arrow coming out: take a state out of its group. */
export const OutOfGroupIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4' /><path d='M12 12l8-8M15 4h5v5' /></Glyph>
)

/** A flag on a box: the state a transition into the group enters. */
export const EntryIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M6 21V4M6 4h11l-2.5 3.5L17 11H6' /></Glyph>
)

/** A line that splits in two at a diamond: a fork, where transitions come in and go on to one of its ways out. */
export const ForkIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M2 12h5' /><path d='M12 7.5L16.5 12 12 16.5 7.5 12z' /><path d='M16.5 12c2 0 2.5-5 5-5M16.5 12c2 0 2.5 5 5 5' /></Glyph>
)

/** A diamond broken open, its two sides joined straight: dissolve a fork, each way in going on to each way out. */
export const DissolveIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M2 12h20' /><path d='M12 4.5l3 3M12 4.5l-3 3M12 19.5l3-3M12 19.5l-3-3' strokeDasharray='2 1.5' /></Glyph>
)

/** Feet planted under a bar: the state holds the character still (no steering; root motion alone moves it). */
export const HoldIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M4 20h16' /><path d='M8 16v-6a2 2 0 0 1 4 0v6M12 16v-8a2 2 0 0 1 4 0v8' /><path d='M5 5h14' strokeDasharray='2 2.5' /></Glyph>
)

/** Two linked states and a play mark: test the animator, running its graph on the character. */
export const TestMachineIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='2.5' y='4' width='7' height='5' rx='1.5' /><rect x='2.5' y='15' width='7' height='5' rx='1.5' /><path d='M6 9v6' /><path d='M13.5 7.5v9l7-4.5z' /></Glyph>
)

/** A strip of film: play one clip by itself. */
export const ClipIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3' y='5' width='18' height='14' rx='2' /><path d='M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4' /></Glyph>
)

/** Corners around a figure's centre: frame the character in the view. */
export const FrameCharacterIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4' /><circle cx='12' cy='9' r='1.6' /><path d='M12 11v4M9.5 12.5h5M12 15l-1.8 2.5M12 15l1.8 2.5' /></Glyph>
)

/** Two arrows passing each other: a style plays this state otherwise (another clip, other tags). */
export const StyleIcon = (p: IconProps) => (
  <Glyph {...p}><path d='M4 8h13l-3-3M20 16H7l3 3' /></Glyph>
)
