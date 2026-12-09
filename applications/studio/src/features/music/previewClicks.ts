// The music tab preview's ticks: a metronome on every beat (the first of each bar accented) and an assist tick on
// every note of the chart being edited, each at its exact time on the preview's playback timeline. Pure: it lists the
// ticks due between two audio times; the tab schedules them (ClickScheduler) a moment ahead.

import { noteInstances, tempoMap } from 'cleo'
import type { MusicChart, MusicData, MusicSpan } from 'cleo'

export interface PreviewTick {
  /** Unique per beat or note per pass of the song, so asking again does not schedule it twice. */
  key: string
  /** Audio-clock seconds. */
  at: number
  accent: boolean
}

/** The ticks due in [from, to): beats when `metronome`, the chart's notes when `assist` (and a chart is given). */
export function previewTicks(music: MusicData, spans: readonly MusicSpan[], from: number, to: number,
                             options: { metronome: boolean; assist: boolean; chart: MusicChart | null }): PreviewTick[] {
  const out: PreviewTick[] = []
  const map = tempoMap(music)
  if (options.metronome) {
    for (const span of spans) {
      if (!span.scheduled) continue
      const lo = Math.max(from, span.ctxStart), hi = Math.min(to, span.ctxEnd)
      if (!(hi > lo)) continue
      const songLo = span.songStart + (lo - span.ctxStart)
      for (let b = Math.ceil(map.beatAtSeconds(songLo) - 1e-6); ; b++) {
        const at = span.ctxStart + (map.secondsAtBeat(b) - span.songStart)
        if (at >= hi) break
        if (at < lo - 1e-9) continue
        out.push({ key: `m.${span.serial}.${span.pass}.${b}`, at, accent: map.barAt(b).beatInBar < 1e-6 })
      }
    }
  }
  if (options.assist && options.chart) {
    const scheduled = spans.filter(s => s.scheduled)
    for (const n of noteInstances(options.chart, map, scheduled, from, to)) {
      if (n.at < from || n.at >= to) continue
      out.push({ key: `n.${n.key}`, at: n.at, accent: false })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}
