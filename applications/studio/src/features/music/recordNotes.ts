// Recording a chart by playing along: a key pressed while the preview plays becomes a note at the song beat the
// player heard as they pressed it (the key's own timeStamp, on the audio clock, with their calibration taken off),
// snapped to the grid; held for at least a grid step, it is a hold. Pure: the clock and the song's position come in
// as functions.

import { snapBeat } from './chartEdit'

/** The lane a key records into: 1-9 for the first nine lanes (the number row and the keypad), or -1. */
export function laneOfKey(code: string, lanes: number): number {
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(code)
  if (!m) return -1
  const lane = Number(m[1]) - 1
  return lane < lanes ? lane : -1
}

export interface RecordClock {
  /** The audio-clock time heard at a performance time (AudioClock.ctxAtPerf). */
  ctxAtPerf(ms: number): number
  /** Song seconds playing at an audio-clock time, or null when silent (MusicPlayer.songTimeAt). */
  songTimeAt(t: number): number | null
  /** Song beat at song seconds (the tempo map). */
  beatAtSeconds(t: number): number
}

/**
 * The song beat of a press at performance time `ms`, the player's audio offset (ms) taken off, snapped to 1/`division`
 * of a beat; null when the song is silent then.
 */
export function beatOfPress(clock: RecordClock, ms: number, audioOffsetMs: number, division: number): number | null {
  const song = clock.songTimeAt(clock.ctxAtPerf(ms) - audioOffsetMs / 1000)
  if (song === null) return null
  return snapBeat(clock.beatAtSeconds(song), division)
}

/** A recorded hold's length in beats: from its press to its release, snapped; under one grid step it is a tap (0). */
export function holdLength(startBeat: number, endBeat: number | null, division: number): number {
  if (endBeat === null) return 0
  const length = snapBeat(endBeat, division) - startBeat
  return length >= 1 / Math.max(1, division) - 1e-9 ? length : 0
}
