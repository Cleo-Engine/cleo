// Monaco themes for the script editor, matching codeMirrorTheme.ts's palette. `rules` (syntax token
// foreground) is parsed as a bare 6-digit hex with no '#' and no alpha, so those go through hex() below
// rather than token(). Never call defineCleoThemes before an editor mounts: it reads computed styles.
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { tokenHex } from '../utils/cssTokens';

/** For `rules[].foreground` (Monaco's token colors): parsed as a bare 6-digit hex, no '#', no rgb(). */
function hex(name: string): string {
  return tokenHex(name).slice(1);
}

/**
 * For `colors` entries: #rrggbb, or #rrggbbaa when alpha < 1. Monaco parses every themeData.colors value
 * with Color.fromHex, which accepts hex only and silently falls back to pure red (#ff0000) for anything
 * else — including token()'s `rgb(r g b)` strings. token() is for DOM widgets only.
 */
const colorHex = tokenHex;

interface MonacoPalette {
  colors: Record<string, string>;
  keyword: string;
  string: string;
  number: string;
  comment: string;
  type: string;
  operator: string;
  variable: string;
  /** `@attribute`, `@onAction(...)`: the script decorators (the `annotation` token, monacoSetup.ts). */
  decorator: string;
  /** Semantic colours (semanticTokens.ts): what the engine declares apart from what the script does. */
  semantic: {
    engineType: string;
    ownType: string;
    engineFunc: string;
    ownFunc: string;
    /** An engine property, enum member or constant: `this.position`, `Game`. */
    engineValue: string;
  };
}

function darkPalette(): MonacoPalette {
  return {
    colors: {
      'editor.background': colorHex('--surface-sunken'),
      'editor.foreground': colorHex('--text'),
      'editorLineNumber.foreground': colorHex('--text-dim'),
      'editorLineNumber.activeForeground': colorHex('--text'),
      'editor.selectionBackground': colorHex('--primary', 0.35),
      'editor.lineHighlightBackground': colorHex('--highlight', 0.06),
      'editorGutter.background': colorHex('--bg'),
      'editorCursor.foreground': colorHex('--highlight'),
      'editorBracketMatch.background': colorHex('--highlight', 0.2),
      'editorBracketMatch.border': colorHex('--highlight', 0.5),
      'editor.findMatchBackground': colorHex('--primary', 0.5),
      'editor.findMatchHighlightBackground': colorHex('--warning', 0.25),
      'editorWidget.background': colorHex('--surface-raised'),
      'editorWidget.border': colorHex('--border'),
      'editorHoverWidget.background': colorHex('--surface-raised'),
      'editorHoverWidget.border': colorHex('--border'),
      'editorSuggestWidget.background': colorHex('--surface-raised'),
      'editorSuggestWidget.border': colorHex('--border'),
      'editorSuggestWidget.selectedBackground': colorHex('--primary'),
      // A muted rose rather than the harsh --danger red. Hex, not rgb(): Monaco's parser accepts hex only.
      'editorError.foreground': '#e08a8a',
    },
    // Same hues as codeMirrorTheme.ts's darkPalette().
    keyword: hex('--highlight'),
    string: 'e3a869',
    number: '9980ff',
    comment: hex('--text-dim'),
    type: '4ec9b0',
    operator: hex('--text-muted'),
    variable: hex('--text'),
    // A rose of its own: apart from the indigo keywords, violet numbers and amber functions.
    decorator: 'e48fc7',
    // Engine names take the strong hues (teal types, amber calls, cyan values); the script's own the
    // quieter ones Dark+ gives every name, so a glance tells `this.position` from `this.speed`.
    semantic: { engineType: '4ec9b0', ownType: 'a6da95', engineFunc: hex('--warning'), ownFunc: 'dcdcaa', engineValue: '66d9ef' },
  };
}

function lightPalette(): MonacoPalette {
  return {
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#1f2430',
      'editorLineNumber.foreground': '#8a919c',
      'editorLineNumber.activeForeground': '#1f2430',
      'editor.selectionBackground': colorHex('--primary', 0.2),
      'editor.lineHighlightBackground': '#f0f3f9',
      'editorGutter.background': '#f5f6f8',
      'editorCursor.foreground': colorHex('--primary'),
      'editorBracketMatch.background': colorHex('--primary', 0.18),
      'editorBracketMatch.border': colorHex('--primary', 0.45),
      'editor.findMatchBackground': colorHex('--primary', 0.35),
      'editor.findMatchHighlightBackground': '#ffe08a',
      'editorWidget.background': '#ffffff',
      'editorWidget.border': '#d4d8e0',
      'editorHoverWidget.background': '#ffffff',
      'editorHoverWidget.border': '#d4d8e0',
      'editorSuggestWidget.background': '#ffffff',
      'editorSuggestWidget.border': '#d4d8e0',
      'editorSuggestWidget.selectedBackground': colorHex('--primary'),
      // Deeper muted rose than the dark theme's, for contrast on white.
      'editorError.foreground': '#c15858',
    },
    keyword: '4b3bd6',
    string: 'a24a12',
    number: '5b21b6',
    comment: '6b7280',
    type: '0f766e',
    operator: '6b7280',
    variable: '1f2430',
    decorator: 'b3307a',
    semantic: { engineType: '0f766e', ownType: '3a7d1c', engineFunc: '9a6700', ownFunc: '795e26', engineValue: '0369a1' },
  };
}

function toThemeData(p: MonacoPalette, base: 'vs' | 'vs-dark'): Monaco.editor.IStandaloneThemeData {
  return {
    base,
    inherit: true,
    colors: p.colors,
    rules: [
      { token: 'comment', foreground: p.comment, fontStyle: 'italic' },
      { token: 'string', foreground: p.string },
      { token: 'number', foreground: p.number },
      { token: 'keyword', foreground: p.keyword },
      { token: 'identifier', foreground: p.variable },
      { token: 'type', foreground: p.type },
      { token: 'type.identifier', foreground: p.type },
      { token: 'delimiter', foreground: p.operator },
      { token: 'operator', foreground: p.operator },
      { token: 'annotation', foreground: p.decorator },
      ...semanticRules(p),
    ],
  };
}

/**
 * Rules for the semantic token types (cleoTsAnalysis.ts TOKEN_TYPES). Monaco matches `type.modifier…` against
 * them by dotted prefix, `engine` being the first modifier, so `method.engine.static` finds `method.engine`.
 * Every type gets a rule: an unmatched semantic token would fall to the editor's plain foreground, not the
 * grammar's colour.
 */
function semanticRules(p: MonacoPalette): Monaco.editor.ITokenThemeRule[] {
  const s = p.semantic;
  const rules: Monaco.editor.ITokenThemeRule[] = [];
  for (const t of ['class', 'interface', 'enum', 'type', 'namespace']) {
    rules.push({ token: t, foreground: s.ownType }, { token: `${t}.engine`, foreground: s.engineType });
  }
  rules.push(
    { token: 'typeParameter', foreground: s.ownType, fontStyle: 'italic' },
    { token: 'function', foreground: s.ownFunc },
    { token: 'function.engine', foreground: s.engineFunc },
    { token: 'method', foreground: s.ownFunc },
    { token: 'method.engine', foreground: s.engineFunc },
    // A handler the engine calls (onStart, onUpdate): its call colour, bold, wherever it is written.
    { token: 'lifecycle', foreground: s.engineFunc, fontStyle: 'bold' },
    { token: 'property', foreground: p.variable },
    { token: 'property.engine', foreground: s.engineValue },
    { token: 'enumMember', foreground: s.engineValue },
    { token: 'variable', foreground: p.variable },
    { token: 'variable.engine', foreground: s.engineValue },
    { token: 'parameter', foreground: p.variable, fontStyle: 'italic' },
    { token: 'decorator', foreground: p.decorator },
  );
  return rules;
}

let defined = false;

/** Registers 'cleo-dark'/'cleo-light' once. Safe to call again (no-ops after the first). */
export function defineCleoThemes(monaco: typeof Monaco): void {
  if (defined) return;
  defined = true;
  monaco.editor.defineTheme('cleo-dark', toThemeData(darkPalette(), 'vs-dark'));
  monaco.editor.defineTheme('cleo-light', toThemeData(lightPalette(), 'vs'));
}
