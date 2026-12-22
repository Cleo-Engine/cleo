// Number fields' small pure helpers: what a value shows in a box too narrow for it, what one arrow step makes of it,
// and which of a field's classes size its box rather than its text.

/**
 * `v` as a field shows it while not being typed in: `precision` decimals with the trailing zeros dropped, and, when that
 * is longer than `maxChars`, fewer decimals, then exponent form (`1.2e6`). A value is never cut off out of sight.
 * A value that is not finite shows as 0, as the fields always did.
 */
export function fitNumber(v: number, precision: number, maxChars = Infinity): string {
  if (!Number.isFinite(v)) return '0';
  const decimals = Math.max(0, Math.min(20, Math.floor(precision)));
  for (let d = decimals; d >= 0; d--) {
    const s = String(Number(v.toFixed(d))).replace('e+', 'e');
    if (s.length <= maxChars) return s;
  }
  // Too long even as a whole number: as many significant digits as fit.
  for (let d = Math.max(decimals, 6); d >= 0; d--) {
    const s = exponent(v, d);
    if (s.length <= maxChars) return s;
  }
  return exponent(v, 0);
}

const exponent = (v: number, digits: number) =>
  v.toExponential(digits).replace(/\.?0+e/, 'e').replace('e+', 'e');

/** How many decimals `x` is written with. */
function decimalsOf(x: number): number {
  if (!Number.isFinite(x)) return 0;
  const s = String(x);
  const e = s.indexOf('e-');
  if (e >= 0) return Math.min(20, Number(s.slice(e + 2)) + decimalsOf(Number(s.slice(0, e))));
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

/**
 * One arrow step from `value` (`dir` -1 or +1) by `step` (1 when not a positive number), clamped to `min` / `max`,
 * without float noise: 0.1 + 0.2 is 0.3. The value is not snapped to the step's grid, so an authored 0.137 stepped by
 * 0.1 is 0.237.
 */
export function stepValue(value: number, dir: 1 | -1, step?: number, min?: number, max?: number): number {
  const by = step !== undefined && Number.isFinite(step) && step > 0 ? step : 1;
  const from = Number.isFinite(value) ? value : 0;
  let next = Number((from + dir * by).toFixed(Math.min(15, Math.max(decimalsOf(by), decimalsOf(from)))));
  if (min !== undefined && Number.isFinite(min)) next = Math.max(min, next);
  if (max !== undefined && Number.isFinite(max)) next = Math.min(max, next);
  return next;
}

/**
 * The number typed so far. Text that is not one (an emptied box, "-", "1." where decimals take a comma) is 0, or nothing
 * where `min` / `max` leave 0 out: 0 would then be a value nobody typed, clamped to the limit.
 */
export function typedNumber(text: string, min = -Infinity, max = Infinity): number | undefined {
  const v = parseFloat(text);
  return Number.isFinite(v) ? v : min <= 0 && max >= 0 ? 0 : undefined;
}

// Classes that place or size a field's box (its width, flex and grid placement, margins) rather than style its text.
const LAYOUT_CLASS = /^-?(?:w|min-w|max-w|flex|grow|shrink|basis|self|order|col|row|justify-self|place-self|m|mx|my|mt|mr|mb|ml|ms|me)(?:-|$)/;

/**
 * A field's `className` split in two: what places and sizes its box (for the wrapper that also holds its step arrows)
 * and the rest (for the input itself). A variant prefix (`sm:`, `hover:`) and `!` go with their class.
 */
export function splitLayoutClasses(className?: string): [layout: string, rest: string] {
  const layout: string[] = [];
  const rest: string[] = [];
  for (const c of (className ?? '').split(/\s+/)) {
    if (!c) continue;
    const base = c.replace(/^(?:[\w-]+:)+/, '').replace(/^!/, '');
    (LAYOUT_CLASS.test(base) ? layout : rest).push(c);
  }
  return [layout.join(' '), rest.join(' ')];
}
