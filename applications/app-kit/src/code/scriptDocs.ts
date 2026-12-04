// The script editor's way into the docs: a "Docs" link at the foot of the hover over an engine name, and the
// target F1 opens for the name at the caret. The name is read by the worker (cleoTsAnalysis.symbolAt), the
// place by the docs' own index of names (docSymbols.ts).
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { getDocSource, getDocsVersion, pageOrder } from '../docs/docIndex';
import { openDocs, type DocTarget } from '../docs/viewer/docsViewerStore';
import { buildDocSymbols, findSymbolDoc, type DocSymbolIndex, type DocSymbolQuery } from './docSymbols';
import { symbolAtOffset } from './cleoWorker';
import { EDITOR_ORIGINS, type SymbolInfo } from './cleoTsAnalysis';

/** The command a markdown link runs to open the docs: `command:cleo.openDocs?<[target] as JSON>`. */
export const OPEN_DOCS_COMMAND = 'cleo.openDocs';

let built: { version: number; index: DocSymbolIndex } | null = null;

/** The names the bundled docs explain, rebuilt when a page changes (dev server). */
export function docSymbols(): DocSymbolIndex {
  const version = getDocsVersion();
  if (built?.version === version) return built.index;
  const sources: Record<string, string> = {};
  for (const page of pageOrder()) {
    const md = getDocSource(page);
    if (md !== undefined) sources[page] = md;
  }
  built = { version, index: buildDocSymbols(sources) };
  return built.index;
}

/** Where the docs explain `symbol`; null for a name of the script's own, or one the docs never mention. */
export function docTargetFor(symbol: SymbolInfo | null): DocTarget | null {
  const query = docQuery(symbol);
  return query ? findSymbolDoc(docSymbols(), query) : null;
}

/**
 * What the docs know `symbol` as: an engine or decorator name as it is; a handler (`onStart`, the script's
 * own or the engine's) as `Node.onStart`, which the lifecycle page explains. Null for the rest of the script's
 * own names.
 */
export function docQuery(symbol: SymbolInfo | null): DocSymbolQuery | null {
  if (!symbol) return null;
  if (symbol.kind === 'lifecycle' && !symbol.decorator) return { name: symbol.name, container: 'Node', prefer: 'scripting/lifecycle' };
  return symbol.engine || symbol.decorator ? symbol : null;
}

/** The docs for the name at `offset` of `model`. */
export async function docTargetAt(monaco: typeof Monaco, model: Monaco.editor.ITextModel, offset: number): Promise<DocTarget | null> {
  return docTargetFor(await symbolAtOffset(monaco, model, offset));
}

/** A markdown link that opens `target` in the docs viewer (trusted markdown only). */
export function docsLink(label: string, target: DocTarget): string {
  return `[${label}](command:${OPEN_DOCS_COMMAND}?${encodeURIComponent(JSON.stringify([target]))} "Open in the docs (F1)")`;
}

function symbolLabel(s: DocSymbolQuery): string {
  if (s.decorator) return `@${s.name}`;
  return s.container ? `${s.container}.${s.name}` : s.name;
}

/**
 * The docs for the declaration at `position` of one of the engine's .d.ts models: the name there, and the class,
 * interface or facade it sits in (the nearest less-indented declaration above it).
 */
export function declarationDocAt(model: Monaco.editor.ITextModel, position: Monaco.IPosition): DocTarget | null {
  const word = model.getWordAtPosition(position)?.word;
  if (!word) return null;
  const indent = (line: string) => /^\s*/.exec(line)![0].length;
  const own = indent(model.getLineContent(position.lineNumber));
  let container: string | undefined;
  for (let l = position.lineNumber - 1; l >= 1 && own > 0; l--) {
    const text = model.getLineContent(l);
    if (!text.trim() || indent(text) >= own) continue;
    const m = /^\s*(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(?:class|interface|namespace)\s+([A-Za-z_$][\w$]*)/.exec(text)
      ?? /^\s*(?:export\s+)?(?:declare\s+)?const\s+([A-Za-z_$][\w$]*)\s*:/.exec(text);
    if (m) { container = m[1]; break; }
    if (indent(text) === 0) break;
  }
  const decorator = !container && /decorators\.d\.ts$/.test(model.uri.path);
  return docTargetFor({ name: word, container, decorator, engine: true, kind: 'other' });
}

/**
 * Where Go to Definition (F12, Ctrl+click) lands outside the script: an engine declaration opens its docs
 * (the engine's .d.ts is not for reading in a tab); another model goes to `openScript`, which opens that
 * script's tab at the line and answers true, or false for a model it does not know.
 */
export function registerScriptOpener(monaco: typeof Monaco, openScript: (uri: string, line: number) => boolean): Monaco.IDisposable {
  return monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, selectionOrPosition) {
      const at: Monaco.IPosition = !selectionOrPosition ? { lineNumber: 1, column: 1 }
        : 'startLineNumber' in selectionOrPosition ? { lineNumber: selectionOrPosition.startLineNumber, column: selectionOrPosition.startColumn }
        : selectionOrPosition;
      const uri = resource.toString();
      if (EDITOR_ORIGINS.isEngineFile(uri)) {
        const model = monaco.editor.getModel(resource);
        openDocs((model && declarationDocAt(model, at)) ?? { page: 'reference/api-index' });
        return true;
      }
      return openScript(uri, at.lineNumber);
    },
  });
}

/** Installs the command and the hover. Call once (ensureMonaco). */
export function registerScriptDocs(monaco: typeof Monaco): void {
  monaco.editor.registerCommand(OPEN_DOCS_COMMAND, (_accessor: unknown, target: DocTarget) => {
    if (target && typeof target.page === 'string') openDocs(target);
  });
  // Beside TypeScript's own hover (signature and doc comment): one line under it, the docs link.
  monaco.languages.registerHoverProvider('typescript', {
    async provideHover(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const symbol = await symbolAtOffset(monaco, model, model.getOffsetAt(position));
      const query = docQuery(symbol);
      const target = query && findSymbolDoc(docSymbols(), query);
      if (!query || !target || model.isDisposed()) return null;
      return {
        range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
        contents: [{ value: `$(book) ${docsLink(`Docs: ${symbolLabel(query)}`, target)}`, isTrusted: true, supportThemeIcons: true }],
      };
    },
  });
}
