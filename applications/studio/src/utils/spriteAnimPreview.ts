import { advanceClip, clipNormalizedTime, createConditionContext, createPlayhead, stepSpriteMachine } from 'cleo'
import type { ClipPlayhead, ConditionContext, SpriteAnimationSet, SpriteClip, SpriteFrame } from 'cleo'

// The sprite animation tab's preview: the set played as an Animated Sprite plays it (AnimatedSpriteNode._updateClips),
// with no node, so the tab can run it on its own canvas and drive the machine from sliders. Pure: a test steps it.

export interface SpritePreview {
  /** The clip on screen, or null when the set has none by that name. */
  clip: SpriteClip | null
  head: ClipPlayhead
  /** The machine's state, or null when the preview plays a clip on its own (or the set has no machine). */
  state: string | null
  stateSpeed: number
  params: ConditionContext
  /** Events fired since the last read, oldest first: what the tab flashes. */
  fired: { event: string; clip: string; frame: number }[]
  /** Frames that came on screen during the last step (indices into the clip). */
  entered: number[]
}

const ONE_FRAME_EVENTS = ['jumped', 'landed', 'dashed']

export function createSpritePreview(): SpritePreview {
  return { clip: null, head: createPlayhead(), state: null, stateSpeed: 1, params: createConditionContext(), fired: [], entered: [] }
}

function enterFrame(p: SpritePreview, index: number): void {
  const frame: SpriteFrame | undefined = p.clip?.frames[index]
  if (!p.clip || !frame) return
  for (const event of frame.events ?? []) p.fired.push({ event, clip: p.clip.name, frame: index })
}

/** Play `name` from its first frame, outside the machine. */
export function startPreviewClip(p: SpritePreview, set: SpriteAnimationSet, name: string): void {
  p.clip = set.clips.find(c => c.name === name) ?? null
  const h = p.head
  h.frame = 0; h.time = 0; h.direction = 1; h.finished = false; h.elapsed = 0
  enterFrame(p, 0)
}

/** Enter a machine state: its clip from the start. */
export function enterPreviewState(p: SpritePreview, set: SpriteAnimationSet, name: string): void {
  const state = set.machine?.states.find(s => s.name === name)
  if (!state) return
  p.state = state.name
  p.stateSpeed = state.speed ?? 1
  startPreviewClip(p, set, state.clip)
}

/** Start the set as a sprite does when it is given it: the machine's entry state, else the default clip. */
export function resetSpritePreview(p: SpritePreview, set: SpriteAnimationSet): void {
  p.state = null
  p.stateSpeed = 1
  p.fired.length = 0
  if (set.machine) enterPreviewState(p, set, set.machine.entry)
  else startPreviewClip(p, set, set.defaultClip)
}

/**
 * Step `dt` seconds: the machine first (it may switch states), then the clip; the one-frame triggers drop after the
 * machine has read them, as on a sprite. `machineOn` false holds the clip on its own (the tab's clip preview).
 */
export function stepSpritePreview(p: SpritePreview, set: SpriteAnimationSet, dt: number, machineOn = true): void {
  const machine = set.machine
  if (machine && machineOn && p.state) {
    const next = stepSpriteMachine(machine, p.state, p.clip ? clipNormalizedTime(p.clip, p.head) : 0, p.params)
    if (next) enterPreviewState(p, set, next)
  }
  for (const t of ONE_FRAME_EVENTS) if (p.params.values.get(t) === true) p.params.values.set(t, false)
  p.entered.length = 0
  const clip = p.clip
  if (!clip) return
  const wasFinished = p.head.finished
  advanceClip(clip, p.head, dt * (clip.speed ?? 1) * (machineOn ? p.stateSpeed : 1), p.entered)
  for (const f of p.entered) enterFrame(p, f)
  if (p.head.finished && !wasFinished && clip.next && (!machine || !machineOn)) startPreviewClip(p, set, clip.next)
}

/**
 * Carry the preview over an edit of the set: the clip and the state it is in are looked up again by name (the old
 * objects are the edit's undo copy), the frame kept inside the clip; a state or clip that is gone restarts the set.
 */
export function syncSpritePreview(p: SpritePreview, set: SpriteAnimationSet): void {
  if (p.state && !set.machine?.states.some(s => s.name === p.state)) { resetSpritePreview(p, set); return }
  if (p.state) p.stateSpeed = set.machine!.states.find(s => s.name === p.state)!.speed ?? 1
  const name = p.clip?.name
  const clip = name ? set.clips.find(c => c.name === name) ?? null : null
  if (!clip) { resetSpritePreview(p, set); return }
  p.clip = clip
  if (p.head.frame >= clip.frames.length) { p.head.frame = Math.max(0, clip.frames.length - 1); p.head.time = 0 }
}
