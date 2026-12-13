// A clip dragged out of the Clips panel (ClipLibrary): onto the Animator's graph it becomes a state playing it, onto a
// blend space's plot a sample. One clip, by name — the name is what a state or a sample stores — with the `.anim` it
// came from, for whoever wants it.
//
// A `.anim` dragged from Assets (`text/cleo-animation`, its id) reads as its first clip.

export const CLIP_DRAG_TYPE = 'text/cleo-clip'

export interface ClipDrag {
  clip: string
  animationId?: string
}

/** Put `drag` on a dragstart's data. `text/plain` too, so a text field it is dropped on gets the name. */
export function writeClipDrag(data: DataTransfer, drag: ClipDrag): void {
  data.setData(CLIP_DRAG_TYPE, JSON.stringify(drag))
  data.setData('text/plain', drag.clip)
  data.effectAllowed = 'copy'
}

/**
 * The clip a drop carries, or null. `animations` resolves a dropped `.anim` to its first clip; `known` (the clip
 * names the character can play), when given, refuses a clip it cannot.
 */
export function readClipDrag(
  data: DataTransfer,
  known?: readonly string[],
  animations?: readonly { id: string; clips: readonly { name: string }[] }[],
): string | null {
  let clip: string | null = null
  const raw = data.getData(CLIP_DRAG_TYPE)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<ClipDrag>
      if (typeof parsed.clip === 'string' && parsed.clip) clip = parsed.clip
    } catch { /* not ours */ }
  } else {
    const id = data.getData('text/cleo-animation')
    clip = (id && animations?.find(a => a.id === id)?.clips[0]?.name) || null
  }
  if (!clip) return null
  return known && !known.includes(clip) ? null : clip
}
