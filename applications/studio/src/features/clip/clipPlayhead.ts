// Where the Clip Player's playhead is, for the parts of the player that read it on a click (Extract clip's "Here").
// The timeline owns the time as React state; it notes each change here, and nothing subscribes.

let playhead = 0

/** Called by the timeline whenever its time changes. */
export function noteClipPlayhead(time: number): void {
  if (Number.isFinite(time)) playhead = time
}

/** The playhead's time, in the clip's seconds. */
export function clipPlayhead(): number {
  return playhead
}
