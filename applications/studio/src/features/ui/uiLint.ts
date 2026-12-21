import type { UIColor, UINode } from 'cleo'

// What the Element card warns about a Text while it is authored: text too small to read on the screen it is laid out
// for, and text too close in colour to what is behind it. Advice only; nothing is changed or blocked.

/** The smallest text, in screen pixels at the root's scale, that reads comfortably on a monitor or a TV. */
export const MIN_READABLE_PX = 12

/** The relative luminance of an sRGB colour (WCAG 2), 0 black to 1 white. */
export function luminance(c: UIColor): number {
  const lin = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
}

/** The WCAG contrast ratio of two colours, 1 (the same) to 21 (black on white). */
export function contrastRatio(a: UIColor, b: UIColor): number {
  const la = luminance(a), lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** `over` laid on `under` at `over`'s alpha: what shows. */
function blend(over: UIColor, under: UIColor): UIColor {
  const a = Math.max(0, Math.min(1, over[3]))
  return [over[0] * a + under[0] * (1 - a), over[1] * a + under[1] * (1 - a), over[2] * a + under[2] * (1 - a), 1]
}

/**
 * The colour behind an element: its ancestors' fills laid over each other, the nearest on top, down to the first that
 * is opaque. Null when none is: the application's own picture is behind it, and no colour can be told.
 */
export function backdropOf(node: UINode): UIColor | null {
  const fills: UIColor[] = []
  // Up to its Canvas, which draws no fill of its own.
  for (let n = node.parent as UINode | null; n && typeof (n as UINode).tint !== 'undefined' && n.nodeType !== 'uiRoot'; n = n.parent as UINode | null) {
    if (n.nodeType === 'uiSpacer' || n.nodeType === 'uiText') continue
    const tint = n.look(null).tint as UIColor | undefined ?? n.tint
    if (!tint || tint[3] <= 0.01) continue
    fills.push(tint)
    if (tint[3] >= 0.99) break
  }
  const last = fills[fills.length - 1]
  if (!last || last[3] < 0.99) return null
  let colour: UIColor = [last[0], last[1], last[2], 1]
  for (let i = fills.length - 2; i >= 0; i--) colour = blend(fills[i], colour)
  return colour
}

export interface TextLint {
  /** Its size on screen, when that is under {@link MIN_READABLE_PX}. */
  smallPx?: number
  /** Its contrast with what is behind it, when that is under what its size needs (4.5, or 3 for large text). */
  lowContrast?: number
}

/**
 * What a Text's card warns about. `rootScale` is its Canvas's scale on the screen it is laid out for (the device
 * frame's, or the viewport's).
 */
export function lintText(node: UINode, rootScale: number): TextLint {
  const out: TextLint = {}
  const look = node.look(null)
  const size = typeof look.fontSize === 'number' ? look.fontSize : (node as unknown as { fontSize: number }).fontSize
  const onScreen = size * rootScale
  if (onScreen > 0 && onScreen < MIN_READABLE_PX) out.smallPx = Math.round(onScreen * 10) / 10
  const colour = (Array.isArray(look.textColor) ? look.textColor : node.tint) as UIColor
  const behind = backdropOf(node)
  if (behind && colour[3] > 0.01) {
    const ratio = contrastRatio(blend(colour, behind), behind)
    const large = onScreen >= 24 || (onScreen >= 18.5 && Number(look.fontWeight ?? (node as unknown as { fontWeight: number }).fontWeight) >= 700)
    if (ratio < (large ? 3 : 4.5)) out.lowContrast = Math.round(ratio * 10) / 10
  }
  return out
}
