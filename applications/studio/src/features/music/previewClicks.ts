// The music tab preview's metronome: a tick on every beat (the first of each bar accented), each at its exact time on
// the preview's playback timeline. Pure: it lists the ticks due between two audio times; the tab schedules them
// (ClickScheduler) a moment ahead.

import { tempoMap } from 'cleo'
import type { MusicData, MusicSpan } from 'cleo'

export interface PreviewTick {
  /** Unique per beat per pass of the music, so asking again does not schedule it twice. */
  key: string
  /** Audio-clock seconds. */
  at: number
  accent: boolean
}

/** The metronome's ticks due in [from, to): one per beat of what is scheduled. */
export function metronomeTicks(music: MusicData, spans: readonly MusicSpan[], from: number, to: number): PreviewTick[] {
  const out: PreviewTick[] = []
  const map = tempoMap(music)
  for (const span of spans) {
    if (!span.scheduled) continue
    const lo = Math.max(from, span.ctxStart), hi = Math.min(to, span.ctxEnd)
    if (!(hi > lo)) continue
    const musicLo = span.musicStart + (lo - span.ctxStart)
    for (let b = Math.ceil(map.beatAtSeconds(musicLo) - 1e-6); ; b++) {
      const at = span.ctxStart + (map.secondsAtBeat(b) - span.musicStart)
      if (at >= hi) break
      if (at < lo - 1e-9) continue
      out.push({ key: `m.${span.serial}.${span.pass}.${b}`, at, accent: map.barAt(b).beatInBar < 1e-6 })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}
