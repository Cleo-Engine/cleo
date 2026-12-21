import type { SavingState } from '../engineContextTypes'

// What Studio's own bottom-bar items say (StudioStatusBar): pure, so the wording is tested without a Studio. Each
// returns null when the item has nothing to say, and the item then renders nothing.

export type StatusTone = 'normal' | 'busy' | 'good' | 'bad' | 'paused'

export interface StatusLabel {
  text: string
  /** The tooltip. */
  title: string
  tone: StatusTone
}

// --- Save ----------------------------------------------------------------------------------------------

/** The save under way or just over, else how many tabs hold unsaved edits. */
export function saveLabel(state: SavingState, unsaved: readonly string[]): StatusLabel | null {
  const list = unsaved.length ? `Unsaved: ${unsaved.slice(0, 10).join(', ')}${unsaved.length > 10 ? `, and ${unsaved.length - 10} more` : ''}.` : ''
  if (state === 'saving') return { text: 'Saving…', title: 'Saving', tone: 'busy' }
  if (state === 'error') return { text: 'Save failed', title: `The last save failed: the console says why. ${list}`.trim(), tone: 'bad' }
  if (state === 'saved' && !unsaved.length) return { text: 'Saved', title: 'Everything is saved.', tone: 'good' }
  if (!unsaved.length) return null
  return { text: `${unsaved.length} unsaved`, title: `${list} Click to save them or go to one.`, tone: 'normal' }
}

// --- Play ----------------------------------------------------------------------------------------------

/** A session in Studio's viewport, as the SET_PLAY_STATE event tells it. */
export type PlayPhase = 'stopped' | 'playing' | 'simulating' | 'paused'

export interface PlayLabelInput {
  phase: PlayPhase
  /** Simulate's session (the phase says "paused" for both kinds). */
  simulating?: boolean
  /** The application playing in its own window, when there is one. */
  window?: { status: 'idle' | 'building' | 'starting' | 'running' | 'paused' | 'failed'; scene?: string | null; rebuilding?: boolean } | null
  /** The application in its window is stopped in the script debugger. */
  stoppedInDebugger?: boolean
  /** The application's time scale (1 is real time). */
  timeScale?: number
}

/** "×0.5", "×2", "×0.25": a time scale the way the bar shows it. */
export function timeScaleText(scale: number): string {
  return `×${Number(scale.toFixed(2))}`
}

/** Whether the time scale is worth showing: not real time. */
const scaled = (s: number | undefined): s is number => s !== undefined && Number.isFinite(s) && Math.abs(s - 1) > 1e-3

/** Play, Simulate or Pause in the viewport, or the application in its own window; nothing when no application runs. */
export function playLabel(input: PlayLabelInput): StatusLabel | null {
  const w = input.window
  if (w && w.status !== 'idle') {
    const where = w.scene ? ` · ${w.scene}` : ''
    if (input.stoppedInDebugger) return { text: 'Stopped at a breakpoint', title: 'The application in its window is stopped in the script debugger. Click to show the line.', tone: 'paused' }
    if (w.status === 'failed') return { text: 'Application window failed', title: 'The application window failed: the top bar says why.', tone: 'bad' }
    if (w.rebuilding || w.status === 'building') return { text: 'Building the application…', title: 'Building the application for its window', tone: 'busy' }
    if (w.status === 'starting') return { text: 'Starting the application…', title: 'Opening the application window', tone: 'busy' }
    if (w.status === 'paused') return { text: `Paused in window${where}`, title: 'The application in its own window is paused.', tone: 'paused' }
    return { text: `In window${where}`, title: 'The application runs in a window of its own.', tone: 'good' }
  }
  if (input.phase === 'stopped') return null
  const scale = scaled(input.timeScale) ? ` ${timeScaleText(input.timeScale)}` : ''
  const scaleNote = scale ? ` Time runs at ${timeScaleText(input.timeScale!)}.` : ''
  if (input.phase === 'paused') {
    return { text: `Paused${scale}`, title: `${input.simulating ? 'Simulate' : 'The application'} is paused: Play resumes it.${scaleNote}`, tone: 'paused' }
  }
  if (input.phase === 'simulating') {
    return { text: `Simulating${scale}`, title: `Physics, AI and scripts run, seen through the Studio camera. Stop puts the scene back.${scaleNote}`, tone: 'good' }
  }
  return { text: `Playing${scale}`, title: `The application is playing in the viewport.${scaleNote}`, tone: 'good' }
}

// --- Selection -----------------------------------------------------------------------------------------

/** The selected nodes' names, the primary (the one the inspector shows) first. */
export function selectionLabel(names: readonly string[]): StatusLabel | null {
  if (!names.length) return null
  const [primary, ...rest] = names
  const shown = names.slice(0, 10)
  const more = names.length > 10 ? `\n…and ${names.length - 10} more` : ''
  if (!rest.length) return { text: primary, title: `Selected: ${primary}`, tone: 'normal' }
  return {
    text: `${names.length} selected · ${primary}`,
    title: `${names.length} nodes selected (the inspector shows ${primary}):\n${shown.join('\n')}${more}`,
    tone: 'normal',
  }
}
