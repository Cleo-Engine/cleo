// The script editor's TypeScript worker: Monaco's own, plus the three questions cleoTsAnalysis.ts answers
// (how to colour each name, where the cursor is, which symbol is under it). monacoSetup.ts starts this file
// instead of Monaco's ts.worker for the 'typescript' label, so every TypeScript feature Monaco has keeps
// running on the same program.
//
// Why a worker of our own and not `customWorkerPath`: that option loads its script with importScripts, which a
// module worker (what Vite's `?worker` builds) does not have. Monaco's ts.worker module exports its worker class
// and `initialize`, so this module subclasses it and installs its own message handler, replacing the one the
// import set. Monaco's worker proxy lists every method of the object this returns, so the methods below are
// callable from the editor through `getTypeScriptWorker()` like the built-in ones.
import { TypeScriptWorker, initialize, ts } from 'monaco-editor/esm/vs/language/typescript/ts.worker.js';
import { EDITOR_ORIGINS as origins, cursorContext, semanticTokens, symbolAt, type CursorContext, type SymbolInfo } from './cleoTsAnalysis';
import type * as TS from 'typescript';

// The module's `ts` export is a handful of TypeScript's names (createLanguageService, ScriptTarget, …); the
// whole compiler API, the node tests (ts.isIdentifier, …) included, is its `typescript` member.
const typescript = ts.typescript as typeof TS;

class CleoTypeScriptWorker extends TypeScriptWorker {
  private _cleoProgram(fileName: string): { program: TS.Program; file: TS.SourceFile } | null {
    const service = this.getLanguageService() as unknown as TS.LanguageService;
    const program = service.getProgram();
    const file = program?.getSourceFile(fileName);
    return program && file ? { program, file } : null;
  }

  /** `[offset, length, type, modifiers, …]` for every name in the file (cleoTsAnalysis.semanticTokens). */
  async getCleoSemanticTokens(fileName: string, handlers: string[]): Promise<number[]> {
    const at = this._cleoProgram(fileName);
    return at ? semanticTokens(typescript, at.program, at.file, origins, new Set(handlers)) : [];
  }

  async getCleoContext(fileName: string, offset: number, handlers: string[]): Promise<CursorContext | null> {
    const at = this._cleoProgram(fileName);
    return at ? cursorContext(typescript, at.program, at.file, offset, origins, new Set(handlers)) : null;
  }

  async getCleoSymbol(fileName: string, offset: number, handlers: string[]): Promise<SymbolInfo | null> {
    const at = this._cleoProgram(fileName);
    return at ? symbolAt(typescript, at.program, at.file, offset, origins, new Set(handlers)) : null;
  }
}

self.onmessage = () => {
  initialize((ctx: unknown, createData: unknown) => new CleoTypeScriptWorker(ctx, createData));
};
