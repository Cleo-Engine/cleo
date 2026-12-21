import { Glyph } from '@cleo/app-kit/ui'

// The motion database tab's glyphs. Inline currentColor SVG, sized by the container (see app-kit ui/icons): a
// `w-3.5 h-3.5` box draws one at 14px.

type IconProps = React.SVGProps<SVGSVGElement>

/** A stick figure and its reflection across a dashed line: the entry is also searched mirrored. */
export const MirrorIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M12 3v18' strokeDasharray='2 2.5' />
    <circle cx='6.5' cy='6' r='1.6' /><path d='M6.5 8v6M6.5 14l-2 5M6.5 10l-3 2' />
    <circle cx='17.5' cy='6' r='1.6' /><path d='M17.5 8v6M17.5 14l2 5M17.5 10l3 2' />
  </Glyph>
)

/** A plus: add. */
export const AddIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M12 5v14M5 12h14' /></Glyph>
)

/** A plus over stacked rows: add every clip not in yet. */
export const AddAllIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M4 7h9M4 12h9M4 17h7' /><path d='M18 13v8M14 17h8' /></Glyph>
)

/** A steering wheel: drive the character with the keys. */
export const SteerIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='12' cy='12' r='8.5' /><circle cx='12' cy='12' r='2' /><path d='M3.8 10.5 10 12M14 12l6.2-1.5M12 14v6.5' /></Glyph>
)

/** A floppy disk: save. */
export const SaveDiskIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M5 4h11l3 3v13H5Z' /><path d='M8 4v5h7V4' /><rect x='8' y='13' width='8' height='5' rx='0.5' /></Glyph>
)

/** Two arrows apart over a bar: fit the clip into the timeline. */
export const FitSpanIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4' /></Glyph>
)

/** A magnifier with a sign: zoom in (`out`: zoom out). */
export const ZoomIcon = ({ out, ...props }: IconProps & { out?: boolean }) => (
  <Glyph {...props}><circle cx='10.5' cy='10.5' r='6' /><path d='M15 15l5.5 5.5M8 10.5h5' />{!out && <path d='M10.5 8v5' />}</Glyph>
)

/** A ruler on a slope: measure it from the capture. */
export const MeasureIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 18 19 6l2 2.7L5 20.7Z' /><path d='M7.5 15.5l1.2 1.6M11 12.9l1.2 1.6M14.5 10.3l1.2 1.6' /><path d='M3 21h18' strokeDasharray='2 2' /></Glyph>
)

/** A block with an arc going over it: mark the clip a vault or climb. */
export const ObstacleIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='8' y='13' width='8' height='7' rx='1' /><path d='M3 20h18' /><path d='M4 14c2-8 14-8 16 0' strokeDasharray='2.5 2' /></Glyph>
)

/** An arc up off the ground and down again: mark the clip a jump. */
export const JumpIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 20h18' /><path d='M5 19c3-12 11-12 14 0' /><path d='M5 19v-2M19 19v-2' /></Glyph>
)

/** A slope with a degree mark: an attribute for the slope the frames walk on. */
export const SlopeIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 19h18L21 7Z' /><circle cx='7.5' cy='7' r='1.6' /></Glyph>
)

/** A number in a box: an attribute of your own. */
export const AttributeIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3.5' y='5' width='17' height='14' rx='2' /><path d='M9 9l-1 6M14 9l-1 6M7.5 10.5h8M7 13.5h8' /></Glyph>
)
