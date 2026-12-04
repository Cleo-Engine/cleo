// Engine-aware colouring: Monaco's semantic tokens, fed by the worker's classification (cleoTsAnalysis.ts).
// The grammar (Monarch) still colours keywords, strings, numbers and comments, and every name until the first
// answer arrives; a classified name then takes its theme rule (monacoTheme.ts): an engine class apart from a
// class of the script's own, an engine method apart from a helper, a handler the engine calls apart from both.
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { TOKEN_MODIFIERS, TOKEN_TYPES } from './cleoTsAnalysis';
import { HANDLER_NAMES, cleoWorker } from './cleoWorker';

/** `[offset, length, type, modifiers]` quads to Monaco's relative encoding: line delta, column delta, length, type, modifiers. */
export function encodeTokens(flat: readonly number[], positionAt: (offset: number) => { lineNumber: number; column: number }): Uint32Array {
  const count = Math.floor(flat.length / 4);
  const data = new Uint32Array(count * 5);
  let prevLine = 0;
  let prevChar = 0;
  let n = 0;
  for (let i = 0; i < count; i++) {
    const p = positionAt(flat[i * 4]);
    const line = p.lineNumber - 1;
    const char = p.column - 1;
    if (line < prevLine || (line === prevLine && char < prevChar)) continue; // out of order: drop rather than corrupt
    data[n++] = line - prevLine;
    data[n++] = line === prevLine ? char - prevChar : char;
    data[n++] = flat[i * 4 + 1];
    data[n++] = flat[i * 4 + 2];
    data[n++] = flat[i * 4 + 3];
    prevLine = line;
    prevChar = char;
  }
  return n === data.length ? data : data.slice(0, n);
}

/** Installs the provider for TypeScript models. Call once (ensureMonaco). */
export function registerSemanticTokens(monaco: typeof Monaco): void {
  const legend: Monaco.languages.SemanticTokensLegend = { tokenTypes: [...TOKEN_TYPES], tokenModifiers: [...TOKEN_MODIFIERS] };
  // Monaco asks for a model's tokens when it opens and after each edit, and nothing more: a first request the
  // worker could not answer yet (still starting, file not synced) would leave the grammar's colours until the
  // first keystroke. `changed` makes it ask again, a few times, a moment later.
  const changed = new monaco.Emitter<void>();
  /** Retries per model, so one that never has a name (all comments) stops asking without stopping the rest. */
  const retries = new Map<string, number>();
  let pending: ReturnType<typeof setTimeout> | null = null;
  const askAgain = (model: Monaco.editor.ITextModel) => {
    const key = model.uri.toString();
    const n = retries.get(key) ?? 0;
    if (n >= 20) return;
    retries.set(key, n + 1);
    if (!pending) pending = setTimeout(() => { pending = null; changed.fire(); }, 400);
  };
  monaco.languages.registerDocumentSemanticTokensProvider('typescript', {
    onDidChange: changed.event,
    getLegend: () => legend,
    async provideDocumentSemanticTokens(model, _lastResultId, token) {
      try {
        const worker = await cleoWorker(monaco, model.uri);
        if (model.isDisposed() || token.isCancellationRequested) return null;
        const version = model.getVersionId();
        const flat = await worker.getCleoSemanticTokens(model.uri.toString(), HANDLER_NAMES);
        // An edit landed while the worker classified: its offsets describe the old text. Monaco asks again.
        if (model.isDisposed() || token.isCancellationRequested || model.getVersionId() !== version) return null;
        // No name at all in a file with text: the worker does not have the file yet.
        if (flat.length === 0 && model.getValueLength() > 0) askAgain(model);
        else retries.delete(model.uri.toString());
        return { data: encodeTokens(flat, offset => model.getPositionAt(offset)) };
      } catch {
        // The worker still starting: the grammar's colours stand until it answers.
        if (!model.isDisposed()) askAgain(model);
        return null;
      }
    },
    releaseDocumentSemanticTokens() {},
  });
}
