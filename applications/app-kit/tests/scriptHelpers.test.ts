import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { HELPER_CATEGORIES, SCRIPT_HELPERS, helpersFor, indentSnippet, snippetDefaults } from '../src/code/scriptHelpers';
import { addImports, importEdit, importedNames } from '../src/code/scriptImports';
import { buildDocSymbols, codeKeys, findSymbolDoc } from '../src/code/docSymbols';
import { parsePage } from '../src/docs/parseDocs';
import { docQuery } from '../src/code/scriptDocs';

const ENGINE = resolve(__dirname, '../../..');
const DIST = join(ENGINE, 'dist');
const DOCS = join(ENGINE, 'docs');

/** Every docs page, by page id (`scripting/node-api`), as the docs viewer keys them. */
function docSources(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.md')) out[relative(DOCS, path).replace(/\\/g, '/').replace(/\.md$/, '')] = readFileSync(path, 'utf8');
    }
  };
  walk(DOCS);
  return out;
}
const SOURCES = docSources();

describe('script imports', () => {
  it('adds names into an import the module already has', () => {
    const src = "import { Node } from 'cleo'\n\nexport default class A extends Node {}\n";
    expect(addImports(src, { cleo: ['Input', 'Node'] })).toBe("import { Node, Input } from 'cleo'\n\nexport default class A extends Node {}\n");
  });

  it("puts the decorators' line under the engine's and keeps the quote style", () => {
    const src = 'import { Node } from "cleo"\nimport { helper } from "./Util"\n\nclass A {}\n';
    expect(addImports(src, { 'cleo/decorators': ['child'], cleo: ['LightNode'] }))
      .toBe('import { Node, LightNode } from "cleo"\nimport { child } from "cleo/decorators"\nimport { helper } from "./Util"\n\nclass A {}\n');
  });

  it('starts the imports of a script that has none, and skips a name bound already', () => {
    expect(addImports('class A {}\n', { cleo: ['Game'] })).toBe("import { Game } from 'cleo'\n\nclass A {}\n");
    expect(addImports("import { Game as G } from './Mine'\n", { cleo: ['G'] })).toBe("import { Game as G } from './Mine'\n");
    expect([...importedNames("import Def, { a, b as c, type D } from 'x'\nimport * as NS from 'y'")]).toEqual(['Def', 'a', 'c', 'D', 'NS']);
  });

  it('takes no import quoted in a comment for a real one', () => {
    // A new script's header shows `// import { attribute } from 'cleo/decorators'`.
    const src = "import { Node } from 'cleo'\n\n//   @attribute x = 5      // import { attribute } from 'cleo/decorators'\n/* import { child } from 'cleo/decorators' */\nclass A extends Node {}\n";
    expect(importedNames(src)).toEqual(new Set(['Node']));
    expect(addImports(src, { 'cleo/decorators': ['attribute'] }))
      .toBe("import { Node } from 'cleo'\nimport { attribute } from 'cleo/decorators'\n\n//   @attribute x = 5      // import { attribute } from 'cleo/decorators'\n/* import { child } from 'cleo/decorators' */\nclass A extends Node {}\n");
    expect(addImports("import { a } from 'x' // see 'http://y'\nclass A {}\n", { x: ['b'] })).toBe("import { a, b } from 'x' // see 'http://y'\nclass A {}\n");
  });

  it('is one edit spanning only what changed', () => {
    const src = "import { Node } from 'cleo'\n\nclass A {}\n";
    const edit = importEdit(src, { cleo: ['Input'], 'cleo/decorators': ['save'] })!;
    expect(src.slice(0, edit.start) + edit.text + src.slice(edit.end)).toBe(addImports(src, { cleo: ['Input'], 'cleo/decorators': ['save'] }));
    expect(edit.end).toBeLessThanOrEqual(src.indexOf('class'));
    expect(importEdit(src, { cleo: ['Node'] })).toBeNull();
  });
});

describe('script helpers', () => {
  it('fills placeholders with their defaults', () => {
    expect(snippetDefaults("const ${1:door} = this.findNode('${2:Door}')$0")).toBe("const door = this.findNode('Door')");
    expect(snippetDefaults('${1|host,all|} ${2}x')).toBe('host x');
    expect(indentSnippet('a {\n  b\n}', '    ')).toBe('a {\n      b\n    }');
  });

  it('has unique ids, known categories, and offers each where it fits', () => {
    expect(new Set(SCRIPT_HELPERS.map(h => h.id)).size).toBe(SCRIPT_HELPERS.length);
    for (const h of SCRIPT_HELPERS) expect(HELPER_CATEGORIES).toContain(h.category);
    expect(helpersFor('module')).toEqual([]);
    expect(helpersFor('class').every(h => h.where === 'class')).toBe(true);
    expect(helpersFor('method').length + helpersFor('class').length).toBe(SCRIPT_HELPERS.length);
  });

  it('links every helper to a heading the docs have', () => {
    for (const h of SCRIPT_HELPERS) {
      const md = SOURCES[h.docs.page];
      expect(md, `${h.id}: no page ${h.docs.page}`).toBeDefined();
      if (h.docs.anchor) expect(parsePage(h.docs.page, md).headings.map(x => x.anchor), `${h.id}: ${h.docs.anchor}`).toContain(h.docs.anchor);
    }
  });

  // Against the built declarations (dist/cleo.d.ts, npm run build), which CI's app-kit job does not make: skipped there.
  it.skipIf(!existsSync(join(DIST, 'cleo.d.ts')))("type-checks every snippet against the engine's declarations", () => {
    // One script holding every helper where it goes, as a user's would after choosing it.
    let source = "import { Node } from 'cleo'\n";
    const members: string[] = [];
    const body: string[] = [];
    for (const h of SCRIPT_HELPERS) {
      source = addImports(source, h.imports ?? {});
      const code = snippetDefaults(h.snippet);
      if (h.where === 'class') members.push(`  ${indentSnippet(code, '  ')}`);
      else body.push(`    {\n      ${indentSnippet(code, '      ')}\n    }`);
    }
    source += `\nexport default class AllHelpers extends Node {\n${members.join('\n')}\n\n  onUpdate(delta: number) {\n${body.join('\n')}\n  }\n}\n`;

    const file = join(ENGINE, 'applications/app-kit/tests/.helpers-check.ts');
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Node10,
      strict: false, skipLibCheck: true, noEmit: true, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [],
      baseUrl: ENGINE, paths: { cleo: ['dist/cleo.d.ts'], 'cleo/decorators': ['dist/decorators.d.ts'] },
    };
    const host = ts.createCompilerHost(options, true);
    const read = host.readFile.bind(host);
    const exists = host.fileExists.bind(host);
    const get = host.getSourceFile.bind(host);
    host.readFile = f => (resolve(f) === resolve(file) ? source : read(f));
    host.fileExists = f => resolve(f) === resolve(file) || exists(f);
    host.getSourceFile = (f, lang, ...rest) => (resolve(f) === resolve(file) ? ts.createSourceFile(f, source, lang, true) : get(f, lang, ...rest));
    const program = ts.createProgram([file], options, host);
    const diagnostics = ts.getPreEmitDiagnostics(program, program.getSourceFile(file)).map(d => {
      const where = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
      return `${where}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}  >> ${source.split('\n')[where - 1]?.trim()}`;
    });
    expect(diagnostics).toEqual([]);
  }, 120_000);
});

describe('docs for a name', () => {
  const index = buildDocSymbols(SOURCES);

  it('reads the keys a span of code names', () => {
    expect(codeKeys("this.getNode('x')")).toEqual(['getNode']);
    expect(codeKeys('Input.vector(action: string)')).toEqual(['vector', 'Input.vector']);
    expect(codeKeys("@child('Muzzle')")).toEqual(['@child']);
    expect(codeKeys('static info(message: any)')).toEqual(['info']);
  });

  it('finds engine members, decorators and facades', () => {
    expect(findSymbolDoc(index, { name: 'getNode', container: 'Node' })).toEqual({ page: 'scripting/node-api', anchor: 'paths-getnode' });
    expect(findSymbolDoc(index, { name: 'vector', container: 'Input' })?.page).toBe('scripting/input');
    expect(findSymbolDoc(index, { name: 'loadScene', container: 'Game' })?.page).toBe('scripting/scene-and-game');
    expect(findSymbolDoc(index, { name: 'child', decorator: true })).toEqual({ page: 'scripting/decorators', anchor: 'finding-nodes-child-find-and-node' });
    expect(findSymbolDoc(index, { name: 'onAction', decorator: true })?.page).toBe('scripting/decorators');
    expect(findSymbolDoc(index, { name: 'Game' })).toEqual({ page: 'scripting/scene-and-game', anchor: 'the-game-facade' });
    expect(findSymbolDoc(index, { name: 'save', container: 'SaveGame' })?.page).toBe('scripting/save-game');
  });

  it("sends a handler the script writes to the engine's lifecycle docs", () => {
    const query = docQuery({ name: 'onStart', container: 'PlayerScriptNode', kind: 'lifecycle', engine: false, decorator: false })!;
    expect(query).toMatchObject({ name: 'onStart', container: 'Node' });
    expect(findSymbolDoc(index, query)?.page).toBe('scripting/lifecycle');
    expect(findSymbolDoc(index, { name: 'onCollision', container: 'Node', prefer: 'scripting/lifecycle' })?.page).toBe('scripting/lifecycle');
    expect(docQuery({ name: 'speed', container: 'PlayerScriptNode', kind: 'property', engine: false, decorator: false })).toBeNull();
  });

  it("falls back to the member's class, not to a loose mention", () => {
    const doc = findSymbolDoc(index, { name: 'zzNoSuchMember', container: 'SoundNode' });
    expect(doc).toEqual({ page: 'scripting/audio', anchor: 'playing-a-sound' });
    expect(findSymbolDoc(index, { name: 'zzNoSuchName' })).toBeNull();
  });

  it('points every home page at a heading that exists', () => {
    for (const name of ['Node', 'Scene', 'Game', 'Input', 'SaveGame', 'Events', 'GameEvents', 'Logger', 'MathUtils', 'Vec', 'SoundNode', 'CharacterNode', 'ActionState']) {
      const doc = findSymbolDoc(index, { name })!;
      expect(SOURCES[doc.page], name).toBeDefined();
      if (doc.anchor) expect(parsePage(doc.page, SOURCES[doc.page]).headings.map(h => h.anchor), name).toContain(doc.anchor);
    }
  });
});
