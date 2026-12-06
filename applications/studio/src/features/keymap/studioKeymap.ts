// Studio's own editing shortcuts, in one table, each rebindable in Options ▸ Studio ▸ Keyboard. The handlers ask
// `matchesKey(event, id)` instead of testing keys themselves, so a rebinding reaches every place a key is read, and the
// menus show the live chord (`chordLabel`).
//
// A chord is written `Ctrl+Shift+Alt+<code>`, modifiers in that order, `<code>` a KeyboardEvent.code (`KeyD`, `Delete`,
// `ArrowLeft`). Ctrl stands for Cmd too on a Mac. A letter matches by the key it types as well as by where it sits, so a
// shortcut reads the same on any keyboard layout.
//
// Not here, and fixed: Save, Undo and Redo (Ctrl+S, Ctrl+Z, Ctrl+Y), F1 for the docs, the debugger's F keys, the
// camera bookmarks' digits, and the brush size keys ([ and ]).
//
// An action with a `scope` is read only in that mode (Tilemap, Landscape, or one of Landscape's Sculpt and Paint), so
// its key can be the same as one used elsewhere: Landscape's W is Paint, never the Move gizmo. Two actions clash only
// where both are read (`keyConflicts`).

import { useSyncExternalStore } from 'react'
import { editorPrefsStore, getEditorPrefs } from '../options/editorPrefs'

export type KeyActionId =
  | 'gizmoMove' | 'gizmoRotate' | 'gizmoScale' | 'gizmoSpace' | 'vertexSnap'
  | 'frame' | 'frameAll' | 'zoomIn' | 'zoomOut' | 'zoomActualPixels'
  | 'delete' | 'deselect' | 'selectAll' | 'selectionBack' | 'selectionForward'
  | 'hide' | 'showHidden' | 'isolate' | 'drop'
  | 'duplicate' | 'copy' | 'cut' | 'paste' | 'group' | 'copyTransform' | 'pasteTransform'
  | 'commandPalette' | 'toggleEditMode'
  | TilemapKeyActionId | LandscapeKeyActionId

/** Tilemap mode's tools and the brush's orientation. */
export type TilemapKeyActionId =
  | 'tileBrush' | 'tileEraser' | 'tileLine' | 'tileRect' | 'tileBucket' | 'tileSelect' | 'tilePick' | 'tileRandom'
  | 'tileTerrain' | 'tileRoom'
  | 'tileFlipX' | 'tileFlipY' | 'tileRotate'

/** Landscape mode's three modes, and the tools of Sculpt and of Paint. */
export type LandscapeKeyActionId =
  | 'landscapeSculpt' | 'landscapePaint' | 'landscapeFoliage'
  | 'sculptRaise' | 'sculptLower' | 'sculptSmooth' | 'sculptFlatten' | 'sculptSetHeight' | 'sculptRamp' | 'sculptNoise'
  | 'sculptTerrace' | 'sculptErode' | 'sculptHydro'
  | 'paintPaint' | 'paintErase' | 'paintClearToBase'

/**
 * Where an action is read: absent, wherever the viewport takes keys; otherwise only in that mode. A dotted scope is
 * inside its parent (`landscape.sculpt` is read in Landscape mode while Sculpt is chosen).
 */
export type KeyScope = 'tilemap' | 'landscape' | 'landscape.sculpt' | 'landscape.paint'

export interface KeyAction {
  id: KeyActionId
  label: string
  group: 'Gizmo' | 'Selection' | 'View' | 'Edit' | 'Studio' | 'Tilemap' | 'Landscape'
  default: string
  /** Held rather than pressed (read while a drag runs). */
  hold?: boolean
  scope?: KeyScope
}

export const KEY_ACTIONS: readonly KeyAction[] = [
  { id: 'gizmoMove', label: 'Move gizmo', group: 'Gizmo', default: 'KeyW' },
  { id: 'gizmoRotate', label: 'Rotate gizmo', group: 'Gizmo', default: 'KeyE' },
  { id: 'gizmoScale', label: 'Scale gizmo', group: 'Gizmo', default: 'KeyR' },
  { id: 'gizmoSpace', label: 'World or local axes', group: 'Gizmo', default: 'KeyX' },
  { id: 'vertexSnap', label: 'Vertex snap (hold while moving)', group: 'Gizmo', default: 'KeyV', hold: true },
  { id: 'selectAll', label: 'Select all', group: 'Selection', default: 'Ctrl+KeyA' },
  { id: 'deselect', label: 'Deselect', group: 'Selection', default: 'Escape' },
  { id: 'selectionBack', label: 'Previous selection', group: 'Selection', default: 'Alt+ArrowLeft' },
  { id: 'selectionForward', label: 'Next selection', group: 'Selection', default: 'Alt+ArrowRight' },
  { id: 'frame', label: 'Frame the selection', group: 'View', default: 'KeyF' },
  { id: 'frameAll', label: 'Frame everything', group: 'View', default: 'Home' },
  { id: 'zoomIn', label: 'Zoom in (2D)', group: 'View', default: 'Equal' },
  { id: 'zoomOut', label: 'Zoom out (2D)', group: 'View', default: 'Minus' },
  { id: 'zoomActualPixels', label: 'Actual pixels, 1:1 (2D)', group: 'View', default: 'Alt+Digit0' },
  { id: 'hide', label: 'Hide the selection', group: 'View', default: 'KeyH' },
  { id: 'showHidden', label: 'Show what was hidden', group: 'View', default: 'Alt+KeyH' },
  { id: 'isolate', label: 'Isolate the selection', group: 'View', default: 'Shift+KeyH' },
  { id: 'delete', label: 'Delete', group: 'Edit', default: 'Delete' },
  { id: 'duplicate', label: 'Duplicate', group: 'Edit', default: 'Ctrl+KeyD' },
  { id: 'copy', label: 'Copy', group: 'Edit', default: 'Ctrl+KeyC' },
  { id: 'cut', label: 'Cut', group: 'Edit', default: 'Ctrl+KeyX' },
  { id: 'paste', label: 'Paste', group: 'Edit', default: 'Ctrl+KeyV' },
  { id: 'group', label: 'Group under new node', group: 'Edit', default: 'Ctrl+KeyG' },
  { id: 'copyTransform', label: 'Copy transform', group: 'Edit', default: 'Ctrl+Shift+KeyC' },
  { id: 'pasteTransform', label: 'Paste transform', group: 'Edit', default: 'Ctrl+Shift+KeyV' },
  { id: 'drop', label: 'Drop to the ground', group: 'Edit', default: 'End' },
  { id: 'commandPalette', label: 'Command palette', group: 'Studio', default: 'Ctrl+Shift+KeyP' },
  { id: 'toggleEditMode', label: 'Scene mode, or Tilemap / Landscape mode', group: 'Studio', default: 'Tab' },
  // Tilemap mode: the digits pick a tool, as they do in Landscape mode; X, Y and Z turn what the brush places.
  { id: 'tileBrush', label: 'Brush', group: 'Tilemap', default: 'Digit1', scope: 'tilemap' },
  { id: 'tileEraser', label: 'Eraser', group: 'Tilemap', default: 'Digit2', scope: 'tilemap' },
  { id: 'tileLine', label: 'Line', group: 'Tilemap', default: 'Digit3', scope: 'tilemap' },
  { id: 'tileRect', label: 'Rectangle', group: 'Tilemap', default: 'Digit4', scope: 'tilemap' },
  { id: 'tileBucket', label: 'Bucket fill', group: 'Tilemap', default: 'Digit5', scope: 'tilemap' },
  { id: 'tileSelect', label: 'Select tiles', group: 'Tilemap', default: 'Digit6', scope: 'tilemap' },
  { id: 'tilePick', label: 'Pick a tile', group: 'Tilemap', default: 'Digit7', scope: 'tilemap' },
  { id: 'tileRandom', label: 'Random', group: 'Tilemap', default: 'Digit8', scope: 'tilemap' },
  { id: 'tileTerrain', label: 'Terrain', group: 'Tilemap', default: 'Digit9', scope: 'tilemap' },
  { id: 'tileRoom', label: 'Room', group: 'Tilemap', default: 'Digit0', scope: 'tilemap' },
  { id: 'tileFlipX', label: 'Flip what the brush places across', group: 'Tilemap', default: 'KeyX', scope: 'tilemap' },
  { id: 'tileFlipY', label: 'Flip what the brush places up and down', group: 'Tilemap', default: 'KeyY', scope: 'tilemap' },
  { id: 'tileRotate', label: 'Turn what the brush places a quarter clockwise', group: 'Tilemap', default: 'KeyZ', scope: 'tilemap' },
  { id: 'landscapeSculpt', label: 'Sculpt', group: 'Landscape', default: 'KeyQ', scope: 'landscape' },
  { id: 'landscapePaint', label: 'Paint', group: 'Landscape', default: 'KeyW', scope: 'landscape' },
  { id: 'landscapeFoliage', label: 'Foliage', group: 'Landscape', default: 'KeyE', scope: 'landscape' },
  { id: 'sculptRaise', label: 'Sculpt: Raise', group: 'Landscape', default: 'Digit1', scope: 'landscape.sculpt' },
  { id: 'sculptLower', label: 'Sculpt: Lower', group: 'Landscape', default: 'Digit2', scope: 'landscape.sculpt' },
  { id: 'sculptSmooth', label: 'Sculpt: Smooth', group: 'Landscape', default: 'Digit3', scope: 'landscape.sculpt' },
  { id: 'sculptFlatten', label: 'Sculpt: Flatten', group: 'Landscape', default: 'Digit4', scope: 'landscape.sculpt' },
  { id: 'sculptSetHeight', label: 'Sculpt: Set Height', group: 'Landscape', default: 'Digit5', scope: 'landscape.sculpt' },
  { id: 'sculptRamp', label: 'Sculpt: Ramp', group: 'Landscape', default: 'Digit6', scope: 'landscape.sculpt' },
  { id: 'sculptNoise', label: 'Sculpt: Noise', group: 'Landscape', default: 'Digit7', scope: 'landscape.sculpt' },
  { id: 'sculptTerrace', label: 'Sculpt: Terrace', group: 'Landscape', default: 'Digit8', scope: 'landscape.sculpt' },
  { id: 'sculptErode', label: 'Sculpt: Erode', group: 'Landscape', default: 'Digit9', scope: 'landscape.sculpt' },
  { id: 'sculptHydro', label: 'Sculpt: Hydro', group: 'Landscape', default: 'Digit0', scope: 'landscape.sculpt' },
  { id: 'paintPaint', label: 'Paint: Paint', group: 'Landscape', default: 'Digit1', scope: 'landscape.paint' },
  { id: 'paintErase', label: 'Paint: Erase', group: 'Landscape', default: 'Digit2', scope: 'landscape.paint' },
  { id: 'paintClearToBase', label: 'Paint: Clear to Ground', group: 'Landscape', default: 'Digit3', scope: 'landscape.paint' },
]

/** Whether actions in scopes `a` and `b` are ever read at once: the same scope, or one inside the other. */
export function scopesOverlap(a: KeyScope | undefined, b: KeyScope | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
}

/** The action of `ids` a key press is, or null: what a mode's own key handler asks. */
export function matchingAction<T extends KeyActionId>(e: KeyLike, ids: readonly T[]): T | null {
  for (const id of ids) if (matchesKey(e, id)) return id
  return null
}

const BY_ID = new Map(KEY_ACTIONS.map(a => [a.id, a]))

export interface Chord { code: string; ctrl: boolean; shift: boolean; alt: boolean }

const CODE = /^[A-Za-z][A-Za-z0-9]{0,24}$/
const MODIFIER_CODES = new Set(['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'])

/** A chord string read, or null when it is not one. */
export function parseChord(text: string): Chord | null {
  const parts = text.split('+')
  const code = parts.pop() ?? ''
  if (!CODE.test(code) || MODIFIER_CODES.has(code)) return null
  const mods = new Set(parts)
  for (const m of mods) if (m !== 'Ctrl' && m !== 'Shift' && m !== 'Alt') return null
  return { code, ctrl: mods.has('Ctrl'), shift: mods.has('Shift'), alt: mods.has('Alt') }
}

export function formatChord(c: Chord): string {
  return [c.ctrl && 'Ctrl', c.shift && 'Shift', c.alt && 'Alt', c.code].filter(Boolean).join('+')
}

/** The chord a key press makes, or null for a press of a modifier alone. */
export function chordOfEvent(e: { code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): Chord | null {
  if (!e.code || MODIFIER_CODES.has(e.code)) return null
  return { code: e.code, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey }
}

/** Every binding as it stands: the user's own (Options ▸ Studio ▸ Keyboard) over the defaults. */
export function bindingOf(id: KeyActionId): Chord | null {
  const own = getEditorPrefs().keyBindings[id]
  if (own === '') return null // unbound on purpose
  return parseChord(own ?? BY_ID.get(id)?.default ?? '')
}

/** What the keymap reads of a key press. */
export type KeyLike = { code: string; key?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/** Whether a key press is the chord bound to `id`: the same key and exactly its modifiers. */
export function matchesKey(e: KeyLike, id: KeyActionId): boolean {
  const c = bindingOf(id)
  if (!c) return false
  if ((e.ctrlKey || e.metaKey) !== c.ctrl || e.shiftKey !== c.shift || e.altKey !== c.alt) return false
  if (e.code === c.code) return true
  // A letter by the key it types, so AZERTY's A is still Select all.
  return c.code.startsWith('Key') && typeof e.key === 'string' && e.key.length === 1 && e.key.toUpperCase() === c.code.slice(3)
}

/** Whether `code` (a KeyboardEvent.code) is the key a hold action is bound to, modifiers aside. */
export function isHoldKey(code: string, id: KeyActionId): boolean {
  return bindingOf(id)?.code === code
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const KEY_NAMES: Record<string, string> = {
  Escape: 'Esc', Delete: 'Del', Backspace: 'Backspace', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  Space: 'Space', Enter: 'Enter', Tab: 'Tab', Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.',
  Slash: '/', Backslash: '\\', Backquote: '`', Insert: 'Ins',
}

/** How a chord reads in a menu or a tooltip: `Ctrl+Shift+C`, `⌘⇧C` on a Mac. */
export function formatChordLabel(c: Chord | null): string {
  if (!c) return ''
  const key = KEY_NAMES[c.code] ?? (c.code.startsWith('Key') ? c.code.slice(3)
    : c.code.startsWith('Digit') ? c.code.slice(5) : c.code.startsWith('Numpad') ? `Num ${c.code.slice(6)}` : c.code)
  if (IS_MAC) return `${c.ctrl ? '⌘' : ''}${c.shift ? '⇧' : ''}${c.alt ? '⌥' : ''}${key}`
  return [c.ctrl && 'Ctrl', c.shift && 'Shift', c.alt && 'Alt', key].filter(Boolean).join('+')
}

/** The live chord of `id`, as a menu shows it; empty when it is unbound. */
export function chordLabel(id: KeyActionId): string {
  return formatChordLabel(bindingOf(id))
}

/**
 * Actions bound to the same chord as another read at the same time (scopesOverlap): the Keyboard page flags them. A
 * mode's key that is also a key elsewhere is no clash: the mode reads its own first.
 */
export function keyConflicts(): Map<KeyActionId, KeyActionId[]> {
  const byChord = new Map<string, KeyAction[]>()
  for (const a of KEY_ACTIONS) {
    const c = bindingOf(a.id)
    if (!c) continue
    const k = formatChord(c)
    byChord.set(k, [...(byChord.get(k) ?? []), a])
  }
  const out = new Map<KeyActionId, KeyActionId[]>()
  for (const actions of byChord.values()) {
    if (actions.length < 2) continue
    for (const a of actions) {
      const others = actions.filter(b => b !== a && scopesOverlap(a.scope, b.scope)).map(b => b.id)
      if (others.length) out.set(a.id, others)
    }
  }
  return out
}

/** Re-render when a binding changes (the menus' shortcut labels follow it). */
export function useKeyBindings(): Record<string, string> {
  return useSyncExternalStore(editorPrefsStore.subscribe, () => editorPrefsStore.getSnapshot().keyBindings)
}
