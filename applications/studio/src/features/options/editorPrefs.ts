// Editor preferences: how THIS USER likes Studio to behave, on this machine, across every project —
// as opposed to project options (input map, publish defaults, engine runtime), which travel with the
// project. A module-level store read through useSyncExternalStore, persisted to localStorage, the same
// shape as codeThemeStore.
//
// Pure apart from localStorage, so the engine-facing readers (the gizmo snap, the Studio camera) can read
// the current value synchronously every frame without a React render in the loop.
import { useSyncExternalStore } from 'react';

/** Where a script opens when you double-click it, press ✎ on a script slot, or create one. */
export type ScriptOpener = 'builtin' | 'vscode';

/** Which debugger drives an application playing in a window (desktop): Cleo's own, or VS Code through the debug port. */
export type ScriptDebugger = 'cleo' | 'vscode';

/** The VS Code debug port's default; written into the workspace's launch.json. */
export const DEFAULT_VSCODE_DEBUG_PORT = 9339;

export interface EditorPrefs {
  scriptOpenWith: ScriptOpener;
  /**
   * The command the desktop shell runs to open a script folder + file: `code` (VSCode), `cursor`,
   * `codium`… Validated again on the desktop side, which only accepts a bare command name.
   */
  externalEditorCommand: string;
  /** Multiplies the Studio camera's fly / pan / lift speed. */
  cameraFlySpeed: number;
  /** Multiplies the Studio camera's mouse-look rate. */
  cameraLookSensitivity: number;
  /** How much faster the Studio camera flies, pans and dollies while Shift is held. */
  cameraBoost: number;
  /**
   * The wheel zooms to the point under the cursor, easing there, by a share of the distance to it (app-kit
   * engine/cursorZoom.ts). Off: a fixed step straight ahead, and instant 2D steps.
   */
  cameraCursorZoom: boolean;
  /** Alt-held gizmo snap steps. */
  snapTranslate: number;
  snapRotateDeg: number;
  snapScale: number;
  /** The fraction of the pointer's motion a Ctrl-held (fine) gizmo drag uses. */
  gizmoFineFactor: number;
  /** Where the gizmo stands over several selected nodes: on the last one clicked, or at the middle of them all. */
  gizmoPivot: 'active' | 'center';
  /** The Move gizmo's centre handle drops what it drags onto the surface under the pointer. */
  surfaceSnap: boolean;
  /** 2D view: a moved node always lands on the grid's cells (the map's under the grid), not only while Alt is held. */
  gridSnap2D: boolean;
  /** 2D view: a moved node lands on whole art pixels (the scene's pixels per unit) when it is not snapping to cells. */
  pixelSnap2D: boolean;
  /**
   * Options ▸ Studio ▸ Viewport ▸ Hover cards: the pointer resting on a node in the scene or template viewport outlines
   * it and opens a card on it (viewport/NodeHoverCard.tsx). On by default.
   */
  hoverCards: boolean;
  /** How long the pointer rests still before the hover card opens, in seconds. */
  hoverCardDelay: number;
  /**
   * Options ▸ Studio ▸ Keyboard: the user's own chords for Studio's shortcuts (keymap/studioKeymap.ts), by action id;
   * an empty string unbinds one. Only what differs from the defaults is kept.
   */
  keyBindings: Record<string, string>;
  /** Keep Options ▸ Engine ▸ Performance docked beside the viewport in Play (the lock on that page). */
  pinPerformanceInPlay: boolean;
  /** Keep the Mixer docked under the viewport in Play (the lock in its toolbar). */
  pinMixerInPlay: boolean;
  /** The Mixer's meters (an analyser per bus while its tab is on screen). */
  mixerMeters: boolean;
  /** Options ▸ Studio ▸ Scripts ▸ Debug scripts with. VS Code turns Cleo's own debugger off. */
  scriptDebugWith: ScriptDebugger;
  /** The local port VS Code attaches to (Attach to the Cleo game). */
  vscodeDebugPort: number;
  /**
   * Options ▸ Studio ▸ Viewport ▸ Play ▸ Release mouse: the key (a `KeyboardEvent.code`) that lets the mouse go in
   * Play. The browser also lets it go on Esc, except in fullscreen Play, where the application holds every key.
   */
  releaseMouseKey: string;
  /**
   * Options ▸ Studio ▸ Interface ▸ Animations: docked panels, tabs and graph lines glide and fade instead of snapping
   * (app-kit ui/motion.ts). Studio's own switch, on by default whatever the OS's reduce-motion setting says.
   */
  animateInterface: boolean;
  /**
   * UI mode's device frame (gameUi/uiFrame.ts): the screen an application's UI is laid out for while it is authored, by
   * preset id, or `'viewport'` for the viewport panel itself.
   */
  uiFrame: string;
  /** UI mode draws the frame's safe area (a phone's notch and home bar, a TV's overscan) over it. */
  uiSafeArea: boolean;
  /**
   * The language UI is shown in while it is authored, and Play starts in (Options ▸ Project ▸ Text): one of the
   * project's, `pseudo` to test a layout against longer text, or empty for the default.
   */
  uiLocale: string;
  /**
   * Options ▸ Studio ▸ General ▸ Recover unsaved work: open documents with unsaved edits are copied as they are
   * edited, so a crash or a reload brings them back (features/recovery). On by default.
   */
  recoverUnsavedWork: boolean;
}

export const DEFAULT_EDITOR_PREFS: EditorPrefs = {
  scriptOpenWith: 'builtin',
  externalEditorCommand: 'code',
  cameraFlySpeed: 1,
  cameraLookSensitivity: 1,
  cameraBoost: 4,
  cameraCursorZoom: true,
  snapTranslate: 1,
  snapRotateDeg: 15,
  snapScale: 0.1,
  gizmoFineFactor: 0.1,
  gizmoPivot: 'active',
  surfaceSnap: false,
  gridSnap2D: false,
  pixelSnap2D: true,
  hoverCards: true,
  hoverCardDelay: 1,
  keyBindings: {},
  pinPerformanceInPlay: false,
  pinMixerInPlay: false,
  mixerMeters: true,
  scriptDebugWith: 'cleo',
  vscodeDebugPort: DEFAULT_VSCODE_DEBUG_PORT,
  releaseMouseKey: 'Escape',
  animateInterface: true,
  uiFrame: 'viewport',
  uiSafeArea: true,
  uiLocale: '',
  recoverUnsavedWork: true,
};

/** The hover card's delay, in seconds: from a quick look to a long rest. */
export const HOVER_CARD_DELAY_MIN = 0.5;
export const HOVER_CARD_DELAY_MAX = 5;

const KEY = 'cleo_studio_prefs_v1';
const COMMAND = /^[\w.+-]+$/;   // the desktop side's SAFE_COMMAND
/** A `KeyboardEvent.code`: letters and digits only (KeyW, Escape, Backquote, F1, Numpad0...). */
const KEY_CODE = /^[A-Za-z][A-Za-z0-9]{1,24}$/;

/** Chord strings by action id (`Ctrl+Shift+KeyC`, or '' for unbound); anything else is dropped. */
const CHORD = /^((Ctrl|Shift|Alt)\+){0,3}[A-Za-z][A-Za-z0-9]{0,24}$/;
function parseKeyBindings(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, chord] of Object.entries(raw as Record<string, unknown>)) {
    if (/^[A-Za-z]{1,40}$/.test(id) && typeof chord === 'string' && (chord === '' || CHORD.test(chord))) out[id] = chord;
  }
  return out;
}

/** A stored blob read tolerantly: unknown keys dropped, bad values back to the default. */
export function parseEditorPrefs(raw: unknown): EditorPrefs {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pos = (v: unknown, d: number, min = 1e-3, max = 1e4) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : d;
  const d = DEFAULT_EDITOR_PREFS;
  return {
    scriptOpenWith: o.scriptOpenWith === 'vscode' ? 'vscode' : 'builtin',
    externalEditorCommand: typeof o.externalEditorCommand === 'string' && COMMAND.test(o.externalEditorCommand)
      ? o.externalEditorCommand : d.externalEditorCommand,
    cameraFlySpeed: pos(o.cameraFlySpeed, d.cameraFlySpeed, 0.05, 50),
    cameraLookSensitivity: pos(o.cameraLookSensitivity, d.cameraLookSensitivity, 0.05, 10),
    cameraBoost: pos(o.cameraBoost, d.cameraBoost, 1, 20),
    cameraCursorZoom: o.cameraCursorZoom !== false,
    snapTranslate: pos(o.snapTranslate, d.snapTranslate),
    snapRotateDeg: pos(o.snapRotateDeg, d.snapRotateDeg, 0.1, 180),
    snapScale: pos(o.snapScale, d.snapScale),
    gizmoFineFactor: pos(o.gizmoFineFactor, d.gizmoFineFactor, 0.01, 1),
    gizmoPivot: o.gizmoPivot === 'center' ? 'center' : 'active',
    surfaceSnap: o.surfaceSnap === true,
    gridSnap2D: o.gridSnap2D === true,
    pixelSnap2D: o.pixelSnap2D !== false,
    hoverCards: o.hoverCards !== false,
    hoverCardDelay: pos(o.hoverCardDelay, d.hoverCardDelay, HOVER_CARD_DELAY_MIN, HOVER_CARD_DELAY_MAX),
    keyBindings: parseKeyBindings(o.keyBindings),
    pinPerformanceInPlay: o.pinPerformanceInPlay === true,
    pinMixerInPlay: o.pinMixerInPlay === true,
    mixerMeters: o.mixerMeters !== false,
    scriptDebugWith: o.scriptDebugWith === 'vscode' ? 'vscode' : 'cleo',
    vscodeDebugPort: typeof o.vscodeDebugPort === 'number' && Number.isInteger(o.vscodeDebugPort) && o.vscodeDebugPort >= 1024 && o.vscodeDebugPort <= 65535
      ? o.vscodeDebugPort : d.vscodeDebugPort,
    releaseMouseKey: typeof o.releaseMouseKey === 'string' && KEY_CODE.test(o.releaseMouseKey) ? o.releaseMouseKey : d.releaseMouseKey,
    animateInterface: o.animateInterface !== false,
    uiFrame: typeof o.uiFrame === 'string' && /^[A-Za-z0-9]{1,32}$/.test(o.uiFrame) ? o.uiFrame : d.uiFrame,
    uiSafeArea: o.uiSafeArea !== false,
    uiLocale: typeof o.uiLocale === 'string' && /^[A-Za-z0-9_-]{0,35}$/.test(o.uiLocale) ? o.uiLocale : d.uiLocale,
    recoverUnsavedWork: o.recoverUnsavedWork !== false,
  };
}

function load(): EditorPrefs {
  try { return parseEditorPrefs(JSON.parse(localStorage.getItem(KEY) ?? 'null')); }
  catch { return { ...DEFAULT_EDITOR_PREFS }; }
}

// Read once at init; replaced (never mutated) on every change, so the snapshot identity is stable
// between changes, which useSyncExternalStore requires.
let current: EditorPrefs = load();
const listeners = new Set<() => void>();

export const editorPrefsStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  getSnapshot(): EditorPrefs { return current; },
  set(patch: Partial<EditorPrefs>): void {
    const next = parseEditorPrefs({ ...current, ...patch });
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    current = next;
    try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* private mode: session-only */ }
    listeners.forEach(l => l());
  },
  reset(): void {
    current = { ...DEFAULT_EDITOR_PREFS };
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    listeners.forEach(l => l());
  },
};

/** The current preferences, synchronously — for per-frame readers outside React. */
export function getEditorPrefs(): EditorPrefs { return current; }

/** The current preferences; re-renders the caller when any of them changes. */
export function useEditorPrefs(): EditorPrefs {
  return useSyncExternalStore(editorPrefsStore.subscribe, editorPrefsStore.getSnapshot);
}
