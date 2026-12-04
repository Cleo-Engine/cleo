// The script editor's comfort switches, beside the theme (codeThemeStore.ts): one set for every script tab,
// persisted, read through useSyncExternalStore. Each maps to Monaco editor options (editorOptionsFor), except
// format-on-save, which the tab applies when it saves.
import { useSyncExternalStore } from 'react';
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';

export interface CodeEditorPrefs {
  /** The enclosing class and method stay pinned at the top while their body scrolls. */
  stickyScroll: boolean;
  /** Matching brackets share a colour, and a guide joins the pair the caret is in. */
  bracketColors: boolean;
  /** The miniature of the whole script down the right edge. */
  minimap: boolean;
  /** Ctrl+wheel changes the font size. */
  wheelZoom: boolean;
  /** Saving formats the script first (TypeScript's formatter). */
  formatOnSave: boolean;
  /** Parameter names shown before literal arguments: `instantiate(name: 'Bullet', …)`. */
  paramHints: boolean;
}

export const DEFAULT_CODE_EDITOR_PREFS: CodeEditorPrefs = {
  stickyScroll: true,
  bracketColors: true,
  minimap: false,
  wheelZoom: true,
  formatOnSave: false,
  paramHints: false,
};

const KEY = 'cleo.codeEditor.prefs';

function load(): CodeEditorPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<CodeEditorPrefs> | null;
    const out = { ...DEFAULT_CODE_EDITOR_PREFS };
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(out) as (keyof CodeEditorPrefs)[]) if (typeof raw[k] === 'boolean') out[k] = raw[k]!;
    }
    return out;
  } catch {
    return { ...DEFAULT_CODE_EDITOR_PREFS };
  }
}

let current: CodeEditorPrefs = load();
const listeners = new Set<() => void>();

export const codeEditorPrefsStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  /** A stable object until the next change, as useSyncExternalStore needs. */
  getSnapshot(): CodeEditorPrefs {
    return current;
  },
  set(patch: Partial<CodeEditorPrefs>): void {
    const next = { ...current, ...patch };
    if ((Object.keys(next) as (keyof CodeEditorPrefs)[]).every(k => next[k] === current[k])) return;
    current = next;
    try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* ignore */ }
    listeners.forEach(l => l());
  },
};

export function useCodeEditorPrefs(): CodeEditorPrefs {
  return useSyncExternalStore(codeEditorPrefsStore.subscribe, codeEditorPrefsStore.getSnapshot);
}

/** The Monaco options the switches stand for. */
export function editorOptionsFor(prefs: CodeEditorPrefs): Monaco.editor.IEditorOptions {
  return {
    stickyScroll: { enabled: prefs.stickyScroll, maxLineCount: 4 },
    bracketPairColorization: { enabled: prefs.bracketColors, independentColorPoolPerBracketType: false },
    guides: { bracketPairs: prefs.bracketColors ? 'active' : false, indentation: true },
    minimap: { enabled: prefs.minimap, renderCharacters: false, showSlider: 'mouseover' },
    mouseWheelZoom: prefs.wheelZoom,
    inlayHints: { enabled: prefs.paramHints ? 'on' : 'off', fontSize: 11 },
  };
}
