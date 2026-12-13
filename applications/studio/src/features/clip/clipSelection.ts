// Which clip a Clips tab should land on when it is (re)pointed at a `.anim`: the clip picked in the Clips list, which
// may be any clip of the asset, not its first. Asked for by enterClipEditor before the tab changes, read once by
// ClipContext when the asset it shows does.

const requested = new Map<string, string>()

/** Land on `clipName` the next time a Clips tab shows `animationId`. */
export function requestClipSelection(animationId: string, clipName: string): void {
  requested.set(animationId, clipName)
}

/** The clip asked for `animationId`, if any, forgotten once read. */
export function takeRequestedClip(animationId: string | null | undefined): string | undefined {
  if (!animationId) return undefined
  const clip = requested.get(animationId)
  requested.delete(animationId)
  return clip
}

// A clip clicked in the Clips list plays at once: the Clips part's timeline starts it once it has bound it.
let playRequested = false

/** Play the next clip the Clips part's timeline binds. */
export function requestClipPlay(): void {
  playRequested = true
}

/** Whether a play was asked for, forgotten once read. */
export function takeClipPlay(): boolean {
  const asked = playRequested
  playRequested = false
  return asked
}
