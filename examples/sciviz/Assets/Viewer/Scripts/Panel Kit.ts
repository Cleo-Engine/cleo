import { UIButtonNode, UISliderNode, UITextNode, UIToggleNode, type Node } from 'cleo'

/** A button that is the choice made, and one that is not (sRGB 0..1 RGBA). */
export const CHOSEN_TINT: [number, number, number, number] = [0.16, 0.42, 0.86, 1]
export const CHOICE_TINT: [number, number, number, number] = [0.15, 0.17, 0.21, 1]

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (v: number, i: number) => Math.abs(v - b[i]) < 1e-4)

/**
 * Light up the chosen button of a row of choices: every button directly under `row` is a choice, named as it, and the
 * one named `chosen` shows as chosen.
 */
export function markChoice(row: Node | null, chosen: string): void {
  if (!row) return
  for (const child of row.children) {
    if (!(child instanceof UIButtonNode)) continue
    const want = child.name === chosen ? CHOSEN_TINT : CHOICE_TINT
    if (!same(child.tint, want)) child.tint = want
  }
}

/** Write a text only when it changes. */
export function setText(node: UITextNode | null, text: string): void {
  if (node && node.text !== text) node.text = text
}

/** Move a slider without sending ValueChanged (assigning `value` sends nothing). */
export function setSlider(slider: UISliderNode | null, value: number): void {
  if (slider && Math.abs(slider.value - value) > 1e-6) slider.value = value
}

/** Set a toggle without sending ValueChanged. */
export function setToggle(toggle: UIToggleNode | null, checked: boolean): void {
  if (toggle && toggle.checked !== checked) toggle.checked = checked
}

/** Show or hide a node, writing only on a change. */
export function shown(node: Node | null, on: boolean): void {
  if (node && node.visible !== on) node.visible = on
}

/** A number for a readout: `decimals` places, thousands apart. */
export function formatNumber(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return '-'
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

/** A count in words: 10.6 million, 820 thousand, 412. */
export function formatCount(n: number): string {
  if (n >= 1e6) return `${formatNumber(n / 1e6, 1)} million`
  if (n >= 1e4) return `${formatNumber(n / 1e3, 0)} thousand`
  return formatNumber(n, 0)
}

/** `value` between `lo` and `hi` as 0..1, and back. */
export const fractionOf = (value: number, lo: number, hi: number) => hi > lo ? Math.min(1, Math.max(0, (value - lo) / (hi - lo))) : 0
export const valueAt = (fraction: number, lo: number, hi: number) => lo + (hi - lo) * Math.min(1, Math.max(0, fraction))
