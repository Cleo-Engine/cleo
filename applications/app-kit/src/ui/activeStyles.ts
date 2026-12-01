// The active state of a control, in one place: a pressed toggle, the chosen segment of a group, the mode or part
// that is on, the tab in front. A soft tint of the accent (theme.css --accent, the glass logo's violet-indigo) with
// accent text and a faint inner ring -- never a solid fill outlined in white, which is what this replaced.
//
// Full class strings, not built ones: Tailwind finds its classes by reading the source.

/** An active control: the accent tint, its text and a faint ring inside the edge. */
export const ACTIVE_TINT = 'bg-accent/20 text-accent-fg ring-1 ring-inset ring-accent/40';

/** ACTIVE_TINT's hover: a touch more tint, so the pointer still shows on a control that is already on. */
export const ACTIVE_TINT_HOVER = 'hover:bg-accent/25';

/**
 * The tab in front: the accent's 2px bar along its bottom edge. Tabs are flat -- no box round them -- and this
 * bar, with the brighter text, is what marks the active one.
 */
export const TAB_INDICATOR = 'shadow-[inset_0_-2px_0_rgb(var(--accent))]';

/** A flat tab's own look: text and hover only, so the strip reads as one surface. */
export const TAB_BASE = 'text-muted hover:text-fg hover:bg-control/50 transition-colors';

/** The tab in front, with TAB_BASE: the raised surface the dock's own front tabs use, full-strength text, the bar. */
export const TAB_ACTIVE = `bg-surface-raised text-fg hover:bg-surface-raised ${TAB_INDICATOR}`;
