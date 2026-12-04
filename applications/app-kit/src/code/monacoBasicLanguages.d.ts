// Monaco ships its monarch grammars as plain JS. monacoSetup.ts imports the TypeScript one to extend it (the
// decorator rule), so this says what that module exports.
declare module 'monaco-editor/esm/vs/basic-languages/typescript/typescript.js' {
  import type { languages } from 'monaco-editor/esm/vs/editor/editor.api';
  export const conf: languages.LanguageConfiguration;
  export const language: languages.IMonarchLanguage & { tokenizer: Record<string, languages.IMonarchLanguageRule[]> };
}

// Monaco's TypeScript worker module (plain JS): its worker class and the worker bootstrap, which
// cleoTs.worker.ts subclasses and calls.
declare module 'monaco-editor/esm/vs/language/typescript/ts.worker.js' {
  export class TypeScriptWorker {
    constructor(ctx: unknown, createData: unknown);
    getLanguageService(): unknown;
  }
  export function initialize(factory: (ctx: unknown, createData: unknown) => unknown): void;
  /** A few of TypeScript's exports, and the whole compiler API as `ts.typescript`. */
  export const ts: { typescript: unknown };
}
