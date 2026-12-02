// Shared motion for the chrome: dock rearrangements (layout/dockMotion.ts), tab strips (ui/useFlipList.ts) and the
// CSS transitions keyed on `data-cleo-motion` (styles/dockview.css, Studio's graphEdges.css). One duration and one
// easing, so every glide in the application feels like the same hand moved it.
//
// On or off is the application's own switch (Studio: Options ▸ Studio ▸ Interface ▸ Animations), not the OS's
// prefers-reduced-motion: Windows reports "reduce" whenever its animation effects are off, which would silently take
// away motion the user turned on in the application itself.

export const MOTION = {
  /** A layout glide: a panel settling into its new place, its neighbours making room. */
  ms: 200,
  /** A fade: a tab's content arriving. */
  fadeMs: 140,
  /** Emphasised deceleration: quick off the mark, a gentle landing. */
  easing: 'cubic-bezier(0.2, 0, 0, 1)',
} as const

let enabled = true

/** Whether the chrome animates. On unless the application turned it off. */
export function motionEnabled(): boolean {
  return enabled
}

/**
 * Turn the chrome's motion on or off. Also marks the document (`<html data-cleo-motion="on|off">`), which the
 * stylesheets read to drop their transitions.
 */
export function setMotionEnabled(on: boolean): void {
  enabled = on
  if (typeof document !== 'undefined') document.documentElement.dataset.cleoMotion = on ? 'on' : 'off'
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/**
 * The transform, about the top-left corner (`transform-origin: 0 0`), that draws an element laid out at `to` where
 * `from` is. Animating from it to the identity is a FLIP: the layout has already changed and the element glides
 * from where it was into where it is.
 */
export function flipTransform(from: Box, to: Box): string {
  const sx = to.width ? from.width / to.width : 1
  const sy = to.height ? from.height / to.height : 1
  return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${sx}, ${sy})`
}

/** The FLIP's end: the identity, written as the same functions so the two interpolate term by term. */
export const FLIP_IDENTITY = 'translate(0px, 0px) scale(1, 1)'

/** Whether two boxes differ anywhere by more than `eps` px. */
export function boxesDiffer(a: Box, b: Box, eps = 0.5): boolean {
  return Math.abs(a.left - b.left) > eps || Math.abs(a.top - b.top) > eps
    || Math.abs(a.width - b.width) > eps || Math.abs(a.height - b.height) > eps
}

/** `rect`, which sits inside frame `a`, carried to the same relative place in frame `b`. */
export function mapRect(rect: Box, a: Box, b: Box): Box {
  const sx = a.width ? b.width / a.width : 1
  const sy = a.height ? b.height / a.height : 1
  return {
    left: b.left + (rect.left - a.left) * sx,
    top: b.top + (rect.top - a.top) * sy,
    width: rect.width * sx,
    height: rect.height * sy,
  }
}

/** `box` scaled by `s` about its centre. */
export function scaleBox(box: Box, s: number): Box {
  const width = box.width * s
  const height = box.height * s
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height }
}

/** Whether two boxes share any area. */
export function boxesOverlap(a: Box, b: Box): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
}
