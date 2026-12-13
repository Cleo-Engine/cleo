import { frameDuration } from 'cleo'
import type {
  SpriteAnimationSet, SpriteClip, SpriteFrame, SpriteMachineState, SpriteMachineTransition, SpriteStateMachine,
} from 'cleo'
import type { SpriteAnimAsset } from './spriteAnimAssets'

// Edits of a sprite animation asset, each returning a new asset (the old one is the undo): clips and their frames,
// and the state machine with its graph layout. A name is how clips and states refer to each other, so renaming one
// rewrites every reference to it, and removing one leaves nothing pointing at it.

const withSet = (asset: SpriteAnimAsset, set: SpriteAnimationSet): SpriteAnimAsset => ({ ...asset, set })

/** `base`, or `base 2`, `base 3`... the first not in `taken`. */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  const stem = base.trim() || 'clip'
  if (!used.has(stem)) return stem
  for (let i = 2; ; i++) if (!used.has(`${stem} ${i}`)) return `${stem} ${i}`
}

export const clipOf = (asset: SpriteAnimAsset, name: string): SpriteClip | undefined => asset.set.clips.find(c => c.name === name)

function mapClip(asset: SpriteAnimAsset, name: string, fn: (clip: SpriteClip) => SpriteClip): SpriteAnimAsset {
  let hit = false
  const clips = asset.set.clips.map(c => (c.name === name ? (hit = true, fn(c)) : c))
  return hit ? withSet(asset, { ...asset.set, clips }) : asset
}

// --- clips --------------------------------------------------------------------------------------------------------

/** A new clip at the end, showing `tiles` in order. */
export function addClip(asset: SpriteAnimAsset, name: string, tiles: readonly number[] = [], fps = 8): SpriteAnimAsset {
  const clip: SpriteClip = { name: uniqueName(name, asset.set.clips.map(c => c.name)), frames: tiles.map(tile => ({ tile })), fps, loop: 'loop' }
  return withSet(asset, { ...asset.set, clips: [...asset.set.clips, clip] })
}

/** A copy of a clip, right after it. */
export function duplicateClip(asset: SpriteAnimAsset, name: string): SpriteAnimAsset {
  const i = asset.set.clips.findIndex(c => c.name === name)
  if (i < 0) return asset
  const copy: SpriteClip = { ...structuredClone(asset.set.clips[i]), name: uniqueName(name, asset.set.clips.map(c => c.name)) }
  delete copy.next
  const clips = [...asset.set.clips]
  clips.splice(i + 1, 0, copy)
  return withSet(asset, { ...asset.set, clips })
}

/** Rename a clip, and every state, follow-on and default that plays it. Refused when the name is taken or empty. */
export function renameClip(asset: SpriteAnimAsset, from: string, to: string): SpriteAnimAsset {
  const name = to.trim()
  if (!name || name === from || asset.set.clips.some(c => c.name === name) || !clipOf(asset, from)) return asset
  const set = asset.set
  const clips = set.clips.map(c => ({ ...(c.name === from ? { ...c, name } : c), ...(c.next === from ? { next: name } : {}) }))
  const machine = set.machine && { ...set.machine, states: set.machine.states.map(s => (s.clip === from ? { ...s, clip: name } : s)) }
  return withSet(asset, { ...set, clips, defaultClip: set.defaultClip === from ? name : set.defaultClip, ...(machine ? { machine } : {}) })
}

/**
 * Remove a clip (never the last). The default moves to the first clip left, follow-ons to it are dropped, and the
 * states that played it play the default instead.
 */
export function removeClip(asset: SpriteAnimAsset, name: string): SpriteAnimAsset {
  const set = asset.set
  if (set.clips.length <= 1 || !clipOf(asset, name)) return asset
  const left = set.clips.filter(c => c.name !== name)
  const defaultClip = set.defaultClip === name ? left[0].name : set.defaultClip
  const clips = left.map(c => { if (c.next !== name) return c; const rest = { ...c }; delete rest.next; return rest })
  const machine = set.machine && { ...set.machine, states: set.machine.states.map(s => (s.clip === name ? { ...s, clip: defaultClip } : s)) }
  return withSet(asset, { ...set, clips, defaultClip, ...(machine ? { machine } : {}) })
}

/** Move a clip in the list. */
export function moveClip(asset: SpriteAnimAsset, name: string, to: number): SpriteAnimAsset {
  const clips = [...asset.set.clips]
  const from = clips.findIndex(c => c.name === name)
  if (from < 0) return asset
  const [clip] = clips.splice(from, 1)
  clips.splice(Math.max(0, Math.min(clips.length, to)), 0, clip)
  return withSet(asset, { ...asset.set, clips })
}

/** Change a clip's own fields (rate, loop, speed, pivot, follow-on); an `undefined` field is removed. */
export function patchClip(asset: SpriteAnimAsset, name: string,
                          patch: Partial<Pick<SpriteClip, 'fps' | 'loop' | 'speed' | 'pivot' | 'next'>>): SpriteAnimAsset {
  return mapClip(asset, name, c => {
    const next: SpriteClip = { ...c, ...patch }
    for (const k of Object.keys(patch) as (keyof typeof patch)[]) if (patch[k] === undefined) delete next[k]
    if (next.speed === 1) delete next.speed
    if (next.next === next.name) delete next.next
    return next
  })
}

export const setDefaultClip = (asset: SpriteAnimAsset, name: string): SpriteAnimAsset =>
  clipOf(asset, name) && asset.set.defaultClip !== name ? withSet(asset, { ...asset.set, defaultClip: name }) : asset

// --- frames -------------------------------------------------------------------------------------------------------

/** When each frame comes on screen, seconds from the clip's start, with the clip's end last (frames + 1 values). */
export function frameStarts(clip: SpriteClip): number[] {
  const out = [0]
  for (let i = 0; i < clip.frames.length; i++) out.push(out[i] + frameDuration(clip, i))
  return out
}

/** The frame on screen `t` seconds into one pass of the clip (the last after its end). */
export function frameAtTime(clip: SpriteClip, t: number): number {
  const starts = frameStarts(clip)
  for (let i = 0; i < clip.frames.length; i++) if (t < starts[i + 1]) return i
  return Math.max(0, clip.frames.length - 1)
}

const mapFrames = (asset: SpriteAnimAsset, name: string, fn: (frames: SpriteFrame[], clip: SpriteClip) => SpriteFrame[]) =>
  mapClip(asset, name, c => ({ ...c, frames: fn(c.frames, c) }))

/** Tiles added as frames at `at` (the end by default). */
export function insertFrames(asset: SpriteAnimAsset, name: string, tiles: readonly number[], at?: number): SpriteAnimAsset {
  if (tiles.length === 0) return asset
  return mapFrames(asset, name, frames => {
    const i = at === undefined ? frames.length : Math.max(0, Math.min(frames.length, at))
    return [...frames.slice(0, i), ...tiles.map(tile => ({ tile })), ...frames.slice(i)]
  })
}

/** The frames at `indices` removed. */
export function removeFrames(asset: SpriteAnimAsset, name: string, indices: Iterable<number>): SpriteAnimAsset {
  const gone = new Set(indices)
  if (gone.size === 0) return asset
  return mapFrames(asset, name, frames => frames.filter((_, i) => !gone.has(i)))
}

/** The frames at `indices`, kept in their order, moved to sit before the frame now at `to` (frames.length = the end). */
export function moveFrames(asset: SpriteAnimAsset, name: string, indices: Iterable<number>, to: number): SpriteAnimAsset {
  const picked = [...new Set(indices)].sort((a, b) => a - b)
  if (picked.length === 0) return asset
  return mapFrames(asset, name, frames => {
    const set = new Set(picked)
    const moving = picked.filter(i => i >= 0 && i < frames.length).map(i => frames[i])
    const before = Math.max(0, Math.min(frames.length, to)) - picked.filter(i => i < to).length
    const rest = frames.filter((_, i) => !set.has(i))
    return [...rest.slice(0, before), ...moving, ...rest.slice(before)]
  })
}

/** Change frames' own fields; `duration` undefined (or the clip's frame time) goes back to the clip's rate. */
export function patchFrames(asset: SpriteAnimAsset, name: string, indices: Iterable<number>,
                            patch: Partial<SpriteFrame>): SpriteAnimAsset {
  const at = new Set(indices)
  if (at.size === 0) return asset
  return mapFrames(asset, name, (frames, clip) => frames.map((f, i) => {
    if (!at.has(i)) return f
    const next: SpriteFrame = { ...f, ...patch }
    for (const k of Object.keys(patch) as (keyof SpriteFrame)[]) if (patch[k] === undefined) delete next[k]
    if (next.duration !== undefined && Math.abs(next.duration - 1 / Math.max(0.0001, clip.fps)) < 1e-6) delete next.duration
    if (next.events && next.events.length === 0) delete next.events
    if (next.hitboxes && next.hitboxes.length === 0) delete next.hitboxes
    return next
  }))
}

// --- the machine --------------------------------------------------------------------------------------------------

const emptyMachine = (entry: string, clip: string): SpriteStateMachine =>
  ({ entry, states: [{ name: entry, clip }], transitions: [] })

function withMachine(asset: SpriteAnimAsset, machine: SpriteStateMachine | undefined,
                     layout: Record<string, [number, number]> | undefined = asset.layout): SpriteAnimAsset {
  const set = { ...asset.set }
  if (machine && machine.states.length) set.machine = machine
  else delete set.machine
  const next: SpriteAnimAsset = { ...asset, set }
  if (layout && Object.keys(layout).length && set.machine) next.layout = layout
  else delete next.layout
  return next
}

/** A new state playing `clip`, placed at `at` on the graph. The first state made is the entry. */
export function addState(asset: SpriteAnimAsset, clip: string, at?: [number, number], name?: string): SpriteAnimAsset {
  const m = asset.set.machine
  const stateName = uniqueName(name ?? clip, m?.states.map(s => s.name) ?? [])
  const machine = m ? { ...m, states: [...m.states, { name: stateName, clip }] } : emptyMachine(stateName, clip)
  return withMachine(asset, machine, at ? { ...asset.layout, [stateName]: at } : asset.layout)
}

/** Rename a state, its transitions, the entry and its place on the graph. Refused when taken, empty or `*`. */
export function renameState(asset: SpriteAnimAsset, from: string, to: string): SpriteAnimAsset {
  const m = asset.set.machine
  const name = to.trim()
  if (!m || !name || name === '*' || name === from || m.states.some(s => s.name === name) || !m.states.some(s => s.name === from)) return asset
  const swap = (s: string) => (s === from ? name : s)
  const machine: SpriteStateMachine = {
    entry: swap(m.entry),
    states: m.states.map(s => (s.name === from ? { ...s, name } : s)),
    transitions: m.transitions.map(t => ({ ...t, from: swap(t.from), to: swap(t.to) })),
  }
  let layout = asset.layout
  if (layout && layout[from]) { layout = { ...layout, [name]: layout[from] }; delete layout[from] }
  return withMachine(asset, machine, layout)
}

/** Remove states and every transition into or out of them; the entry moves to the first state left. */
export function removeStates(asset: SpriteAnimAsset, names: Iterable<string>): SpriteAnimAsset {
  const m = asset.set.machine
  const gone = new Set(names)
  if (!m || ![...gone].some(n => m.states.some(s => s.name === n))) return asset
  const states = m.states.filter(s => !gone.has(s.name))
  const transitions = m.transitions.filter(t => !gone.has(t.from) && !gone.has(t.to))
  const entry = gone.has(m.entry) ? states[0]?.name ?? '' : m.entry
  let layout = asset.layout
  if (layout) { layout = { ...layout }; for (const n of gone) delete layout[n] }
  return withMachine(asset, states.length ? { entry, states, transitions } : undefined, layout)
}

export function patchState(asset: SpriteAnimAsset, name: string, patch: Partial<Omit<SpriteMachineState, 'name'>>): SpriteAnimAsset {
  const m = asset.set.machine
  if (!m) return asset
  const states = m.states.map(s => {
    if (s.name !== name) return s
    const next = { ...s, ...patch }
    if (next.speed === undefined || next.speed === 1) delete next.speed
    return next
  })
  return withMachine(asset, { ...m, states })
}

export const setEntryState = (asset: SpriteAnimAsset, name: string): SpriteAnimAsset => {
  const m = asset.set.machine
  return m && m.entry !== name && m.states.some(s => s.name === name) ? withMachine(asset, { ...m, entry: name }) : asset
}

/** Move states on the graph. */
export function placeStates(asset: SpriteAnimAsset, moves: { id: string; x: number; y: number }[]): SpriteAnimAsset {
  if (!asset.set.machine || moves.length === 0) return asset
  const layout = { ...asset.layout }
  for (const { id, x, y } of moves) layout[id] = [Math.round(x), Math.round(y)]
  return { ...asset, layout }
}

/** A transition from `from` (a state or `*`) to `to`, taken at once until it is given a condition. */
export function addTransition(asset: SpriteAnimAsset, from: string, to: string): SpriteAnimAsset {
  const m = asset.set.machine
  if (!m || from === to || to === '*' || !m.states.some(s => s.name === to)) return asset
  if (from !== '*' && !m.states.some(s => s.name === from)) return asset
  return withMachine(asset, { ...m, transitions: [...m.transitions, { from, to }] })
}

export function patchTransition(asset: SpriteAnimAsset, index: number, patch: Partial<SpriteMachineTransition>): SpriteAnimAsset {
  const m = asset.set.machine
  if (!m || !m.transitions[index]) return asset
  const transitions = m.transitions.map((t, i) => {
    if (i !== index) return t
    const next = { ...t, ...patch }
    for (const k of Object.keys(patch) as (keyof SpriteMachineTransition)[]) if (patch[k] === undefined) delete next[k]
    return next
  })
  return withMachine(asset, { ...m, transitions })
}

export function removeTransitions(asset: SpriteAnimAsset, indices: Iterable<number>): SpriteAnimAsset {
  const m = asset.set.machine
  const gone = new Set(indices)
  if (!m || gone.size === 0) return asset
  return withMachine(asset, { ...m, transitions: m.transitions.filter((_, i) => !gone.has(i)) })
}

/** Move a transition among those leaving the same state: the first that holds is taken, so order is priority. */
export function moveTransition(asset: SpriteAnimAsset, index: number, delta: -1 | 1): SpriteAnimAsset {
  const m = asset.set.machine
  const t = m?.transitions[index]
  if (!m || !t) return asset
  let j = index + delta
  while (j >= 0 && j < m.transitions.length && m.transitions[j].from !== t.from) j += delta
  if (j < 0 || j >= m.transitions.length) return asset
  const transitions = [...m.transitions]
  transitions[index] = transitions[j]
  transitions[j] = t
  return withMachine(asset, { ...m, transitions })
}
