// The editor side of cleoTs.worker.ts: its extra methods, typed, and the handler names they are asked about.
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { SCRIPT_HANDLERS } from 'cleo';
import type { CursorContext, SymbolInfo } from './cleoTsAnalysis';

/**
 * The handlers the engine calls on a node: SCRIPT_HANDLERS (guarded by the script runtime) plus the two guarded
 * where they are called. A script method of one of these names, overriding the engine's, is a lifecycle method.
 */
export const HANDLER_NAMES: readonly string[] = [...SCRIPT_HANDLERS, 'onReload', 'onFadeStart'];

/** What cleoTs.worker.ts adds to Monaco's TypeScript worker. */
export interface CleoWorker {
  getCleoSemanticTokens(fileName: string, handlers: readonly string[]): Promise<number[]>;
  getCleoContext(fileName: string, offset: number, handlers: readonly string[]): Promise<CursorContext | null>;
  getCleoSymbol(fileName: string, offset: number, handlers: readonly string[]): Promise<SymbolInfo | null>;
}

/** The worker serving `uri`, synced with it. */
export async function cleoWorker(monaco: typeof Monaco, uri: Monaco.Uri): Promise<CleoWorker> {
  const get = await monaco.languages.typescript.getTypeScriptWorker();
  return (await get(uri)) as unknown as CleoWorker;
}

/** Where `offset` sits in `model`'s class (cleoTsAnalysis.cursorContext); null if the worker cannot say. */
export async function cursorContextAt(monaco: typeof Monaco, model: Monaco.editor.ITextModel, offset: number): Promise<CursorContext | null> {
  try {
    const worker = await cleoWorker(monaco, model.uri);
    if (model.isDisposed()) return null;
    return await worker.getCleoContext(model.uri.toString(), offset, HANDLER_NAMES);
  } catch {
    return null;
  }
}

/** The symbol at `offset` of `model`; null for none, or while the worker is starting. */
export async function symbolAtOffset(monaco: typeof Monaco, model: Monaco.editor.ITextModel, offset: number): Promise<SymbolInfo | null> {
  try {
    const worker = await cleoWorker(monaco, model.uri);
    if (model.isDisposed()) return null;
    return await worker.getCleoSymbol(model.uri.toString(), offset, HANDLER_NAMES);
  } catch {
    return null;
  }
}
