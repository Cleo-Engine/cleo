import type { MotionDatabaseEntry } from 'cleo'

// The stretches of a database entry as the Timeline edits them: its `ranges` (what is searched; none is the whole
// clip) and `exclude` (cut out of them). Pure, so the unit tests drive it with plain entries.

export type Span = [number, number]
export type SpanLane = 'ranges' | 'exclude'

/** Frames the Timeline snaps to: the rate the captures are sampled at. */
export const SPAN_FPS = 30

/** `t` on the nearest frame, kept within the clip. */
export function snapToFrame(t: number, duration: number, fps = SPAN_FPS): number {
  return Math.min(duration, Math.max(0, Math.round(t * fps) / fps))
}

const round = (t: number) => Math.round(t * 1000) / 1000

/** A span with its ends in order, within the clip, to the millisecond; null when nothing of it is left. */
export function clampSpan([a, b]: Span, duration: number): Span | null {
  const lo = Math.max(0, Math.min(a, b)), hi = Math.min(duration, Math.max(a, b))
  return hi - lo > 1e-3 ? [round(lo), round(hi)] : null
}

/** Spans in order, within the clip, with overlapping or touching ones merged into one. */
export function normalizeSpans(spans: readonly Span[], duration: number): Span[] {
  const kept = spans.map(s => clampSpan(s, duration)).filter((s): s is Span => !!s).sort((x, y) => x[0] - y[0])
  const out: Span[] = []
  for (const s of kept) {
    const last = out[out.length - 1]
    if (last && s[0] <= last[1] + 1e-3) last[1] = Math.max(last[1], s[1])
    else out.push([s[0], s[1]])
  }
  return out
}

/** The entry with `lane` set to `spans`; an empty lane is taken off the entry (no ranges: the whole clip). */
export function withSpans(entry: MotionDatabaseEntry, lane: SpanLane, spans: readonly Span[]): MotionDatabaseEntry {
  const { [lane]: _old, ...rest } = entry
  return spans.length ? { ...rest, [lane]: spans.map(s => [s[0], s[1]] as Span) } : rest
}

/** A span added to the lane (merged with what it overlaps). */
export function addSpan(entry: MotionDatabaseEntry, lane: SpanLane, span: Span, duration: number): MotionDatabaseEntry {
  return withSpans(entry, lane, normalizeSpans([...(entry[lane] ?? []), span], duration))
}

/**
 * The lane's span at `index` moved or resized to `span`. While a drag is under way (`final` false) only that span
 * changes, so the indices the lane draws by stay put; on release the lane is put in order and overlaps merge.
 */
export function moveSpan(entry: MotionDatabaseEntry, lane: SpanLane, index: number, span: Span, duration: number, final: boolean): MotionDatabaseEntry {
  const spans = [...(entry[lane] ?? [])]
  if (index < 0 || index >= spans.length) return entry
  const clamped = clampSpan(span, duration)
  if (!clamped) return entry
  spans[index] = clamped
  return withSpans(entry, lane, final ? normalizeSpans(spans, duration) : spans)
}

/** The lane without its span at `index`. */
export function removeSpan(entry: MotionDatabaseEntry, lane: SpanLane, index: number): MotionDatabaseEntry {
  const spans = entry[lane] ?? []
  if (index < 0 || index >= spans.length) return entry
  return withSpans(entry, lane, spans.filter((_, i) => i !== index))
}

/** Seconds in all of `spans`. */
export const spansLength = (spans: readonly Span[]): number => spans.reduce((n, [a, b]) => n + Math.max(0, b - a), 0)
