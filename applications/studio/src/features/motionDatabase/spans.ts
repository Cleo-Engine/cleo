import type { MotionDatabaseEntry } from 'cleo'

// The stretches of a database entry as the Timeline edits them: its `ranges` (what is searched; none is the whole
// clip), `exclude` (cut out of them), `noEntry` (never switched to) and `playThrough` (never left early), each stretch
// tag's stretches (`tag:<name>`, in `tagSpans`), and the stretches that carry a number: `bias` (a cost) and each
// attribute's values (`value:<name>`). Pure, so the unit tests drive it with plain entries.

export type Span = [number, number]
export type SpanLane = 'ranges' | 'exclude' | 'noEntry' | 'playThrough'
/** A stretch tag's lane: the stretches of the clip that carry the tag (`entry.tagSpans[tag]`). */
export type TagLane = `tag:${string}`
/** A lane of plain stretches, which merge where they overlap. */
export type PlainLane = SpanLane | TagLane
/** A lane whose stretches carry a number: the bias's cost, or an attribute's value. */
export type ValueLane = 'bias' | `value:${string}`
export type Lane = PlainLane | ValueLane
export type ValueSpan = [number, number, number]

export const isValueLane = (lane: Lane): lane is ValueLane => lane === 'bias' || lane.startsWith('value:')
/** The attribute a value lane holds, or null for the bias. */
export const laneAttribute = (lane: ValueLane): string | null => (lane === 'bias' ? null : lane.slice('value:'.length))
export const isTagLane = (lane: Lane): lane is TagLane => lane.startsWith('tag:')
/** The tag a tag lane holds. */
export const laneTag = (lane: TagLane): string => lane.slice('tag:'.length)
export const tagLane = (tag: string): TagLane => `tag:${tag}`

/** A plain lane's stretches, as stored (not copied). */
function plainSpans(entry: MotionDatabaseEntry, lane: PlainLane): readonly Span[] {
  return isTagLane(lane) ? entry.tagSpans?.[laneTag(lane)] ?? [] : entry[lane] ?? []
}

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
export function withSpans(entry: MotionDatabaseEntry, lane: PlainLane, spans: readonly Span[]): MotionDatabaseEntry {
  if (isTagLane(lane)) {
    const tagSpans = { ...(entry.tagSpans ?? {}) }
    if (spans.length) tagSpans[laneTag(lane)] = spans.map(s => [s[0], s[1]] as Span)
    else delete tagSpans[laneTag(lane)]
    const { tagSpans: _t, ...rest } = entry
    return Object.keys(tagSpans).length ? { ...rest, tagSpans } : rest
  }
  const { [lane]: _old, ...rest } = entry
  return spans.length ? { ...rest, [lane]: spans.map(s => [s[0], s[1]] as Span) } : rest
}

/** A span added to the lane (merged with what it overlaps). */
export function addSpan(entry: MotionDatabaseEntry, lane: PlainLane, span: Span, duration: number): MotionDatabaseEntry {
  return withSpans(entry, lane, normalizeSpans([...plainSpans(entry, lane), span], duration))
}

/**
 * The lane's span at `index` moved or resized to `span`. While a drag is under way (`final` false) only that span
 * changes, so the indices the lane draws by stay put; on release the lane is put in order and overlaps merge.
 */
export function moveSpan(entry: MotionDatabaseEntry, lane: PlainLane, index: number, span: Span, duration: number, final: boolean): MotionDatabaseEntry {
  const spans = [...plainSpans(entry, lane)]
  if (index < 0 || index >= spans.length) return entry
  const clamped = clampSpan(span, duration)
  if (!clamped) return entry
  spans[index] = clamped
  return withSpans(entry, lane, final ? normalizeSpans(spans, duration) : spans)
}

/** The lane without its span at `index`. */
export function removeSpan(entry: MotionDatabaseEntry, lane: PlainLane, index: number): MotionDatabaseEntry {
  const spans = plainSpans(entry, lane)
  if (index < 0 || index >= spans.length) return entry
  return withSpans(entry, lane, spans.filter((_, i) => i !== index))
}

/** Seconds in all of `spans`. */
export const spansLength = (spans: readonly Span[]): number => spans.reduce((n, [a, b]) => n + Math.max(0, b - a), 0)

// ---- every lane, the numbered ones too ----------------------------------------------------------------------------

/** A lane's stretches, copied: `[start, end]`, or `[start, end, value]` for a value lane (none for a whole-clip value). */
export function laneSpans(entry: MotionDatabaseEntry, lane: Lane): number[][] {
  if (lane === 'bias') return (entry.bias ?? []).map(s => [...s])
  if (isValueLane(lane)) { const v = entry.values?.[laneAttribute(lane)!]; return Array.isArray(v) ? v.map(s => [...s]) : [] }
  return plainSpans(entry, lane).map(s => [...s])
}

/** The entry with `lane` set to `spans`; an empty lane is taken off it (an attribute keeps a whole-clip value it has). */
export function withLane(entry: MotionDatabaseEntry, lane: Lane, spans: readonly number[][]): MotionDatabaseEntry {
  if (!isValueLane(lane)) return withSpans(entry, lane, spans.map(s => [s[0], s[1]] as Span))
  const triples = spans.map(s => [s[0], s[1], s[2] ?? 0] as ValueSpan)
  if (lane === 'bias') {
    const { bias: _b, ...rest } = entry
    return triples.length ? { ...rest, bias: triples } : rest
  }
  const name = laneAttribute(lane)!
  const values = { ...(entry.values ?? {}) }
  if (triples.length) values[name] = triples
  else if (Array.isArray(values[name])) delete values[name]
  const { values: _v, ...rest } = entry
  return Object.keys(values).length ? { ...rest, values } : rest
}

/**
 * A stretch added to `lane`: a plain lane merges it with what it overlaps; a value lane keeps it apart, carrying
 * `value`. On an attribute's lane a stretch takes the place of a whole-clip value.
 */
export function addToLane(entry: MotionDatabaseEntry, lane: Lane, span: Span, duration: number, value = 0): MotionDatabaseEntry {
  if (!isValueLane(lane)) return addSpan(entry, lane, span, duration)
  const c = clampSpan(span, duration)
  if (!c) return entry
  const spans = [...laneSpans(entry, lane), [c[0], c[1], value]].sort((a, b) => a[0] - b[0])
  return withLane(entry, lane, spans)
}

/** The lane's stretch at `index` moved or resized (its value kept); a plain lane merges on release (see moveSpan). */
export function moveInLane(entry: MotionDatabaseEntry, lane: Lane, index: number, span: Span, duration: number, final: boolean): MotionDatabaseEntry {
  if (!isValueLane(lane)) return moveSpan(entry, lane, index, span, duration, final)
  const spans = laneSpans(entry, lane)
  if (index < 0 || index >= spans.length) return entry
  const c = clampSpan(span, duration)
  if (!c) return entry
  spans[index] = [c[0], c[1], spans[index][2]]
  return withLane(entry, lane, final ? spans.sort((a, b) => a[0] - b[0]) : spans)
}

/** The lane without its stretches at `indices`. */
export function removeFromLane(entry: MotionDatabaseEntry, lane: Lane, indices: readonly number[]): MotionDatabaseEntry {
  const drop = new Set(indices)
  return withLane(entry, lane, laneSpans(entry, lane).filter((_, i) => !drop.has(i)))
}

/** A value lane's stretch at `index` given `value`. */
export function setLaneValue(entry: MotionDatabaseEntry, lane: ValueLane, index: number, value: number): MotionDatabaseEntry {
  const spans = laneSpans(entry, lane)
  if (index < 0 || index >= spans.length || !Number.isFinite(value)) return entry
  spans[index] = [spans[index][0], spans[index][1], value]
  return withLane(entry, lane, spans)
}

/** An attribute's whole-clip value set (a number), or taken off (null); its stretches, if any, give way to it. */
export function withWholeValue(entry: MotionDatabaseEntry, name: string, value: number | null): MotionDatabaseEntry {
  const values = { ...(entry.values ?? {}) }
  if (value === null || !Number.isFinite(value)) delete values[name]
  else values[name] = value
  const { values: _v, ...rest } = entry
  return Object.keys(values).length ? { ...rest, values } : rest
}

// ---- several stretches at once (Ctrl + click) ------------------------------------------------------------------------

/** A stretch picked on the Timeline: its lane, and its index there. */
export type Picked = { lane: Lane; index: number }

/**
 * Every picked stretch moved by `dt` seconds together, held so that none leaves the clip (the group stops at the
 * clip's ends as one). `followed(after)` finds each moved stretch again in `after` (the entry once its lanes are
 * settled), by where it starts, so the picks stay on them.
 */
export function shiftPicked(entry: MotionDatabaseEntry, picks: readonly Picked[], dt: number, duration: number): { entry: MotionDatabaseEntry; followed: (after: MotionDatabaseEntry) => Picked[] } {
  const spansOf = new Map<Lane, number[][]>()
  for (const p of picks) if (!spansOf.has(p.lane)) spansOf.set(p.lane, laneSpans(entry, p.lane))
  let lo = -Infinity, hi = Infinity
  for (const p of picks) {
    const s = spansOf.get(p.lane)![p.index]
    if (!s) continue
    lo = Math.max(lo, -s[0])
    hi = Math.min(hi, duration - s[1])
  }
  const d = Math.max(lo, Math.min(hi, dt))
  const starts: { lane: Lane; start: number }[] = []
  let next = entry
  for (const [lane, spans] of spansOf) {
    const moved = spans.map((s, i) => {
      if (!picks.some(p => p.lane === lane && p.index === i)) return s
      const out = [s[0] + d, s[1] + d, ...s.slice(2)]
      starts.push({ lane, start: out[0] })
      return out
    })
    next = withLane(next, lane, moved)
  }
  return {
    entry: next,
    followed: after => starts.flatMap(({ lane, start }) => {
      const index = laneSpans(after, lane).findIndex(s => s[0] <= start + 1e-3 && s[1] >= start - 1e-3)
      return index >= 0 ? [{ lane, index }] : []
    }).filter((p, i, all) => all.findIndex(q => q.lane === p.lane && q.index === p.index) === i),
  }
}

/** The lanes named put in order once a drag ends: a plain lane's overlaps merged, a value lane's stretches sorted. */
export function settleLanes(entry: MotionDatabaseEntry, lanes: readonly Lane[], duration = Infinity): MotionDatabaseEntry {
  let next = entry
  for (const lane of new Set(lanes)) {
    const spans = laneSpans(next, lane)
    next = withLane(next, lane, isValueLane(lane) ? spans.sort((a, b) => a[0] - b[0]) : normalizeSpans(spans.map(s => [s[0], s[1]] as Span), duration))
  }
  return next
}

// ---- stretch tags ---------------------------------------------------------------------------------------------------

/** The tags an entry gives stretches of its clip, in the order they were added. */
export const stretchTags = (entry: MotionDatabaseEntry): string[] =>
  Object.entries(entry.tagSpans ?? {}).filter(([t, s]) => t && s?.length).map(([t]) => t)

/** Seconds of the clip that carry a stretch tag. */
export const stretchTagSeconds = (entry: MotionDatabaseEntry, tag: string): number => spansLength(normalizeSpans(entry.tagSpans?.[tag] ?? [], Infinity))
