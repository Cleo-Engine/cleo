// docs/scripting/cookbook.md is what an agent builds from, so every script in it must compile against the engine
// as it is: each ```ts block whose first line names its import path (`// @/Props/Gem/Scripts/Gem`) is type-checked
// with the options Studio checks scripts with (app-kit monacoSetup.ts), the blocks importing each other by those
// paths, against the built declarations in dist/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DIST = path.join(ROOT, 'dist');
const COOKBOOK = path.join(ROOT, 'docs', 'scripting', 'cookbook.md');

test('every script in the cookbook type-checks against the engine', { skip: !fs.existsSync(path.join(DIST, 'cleo.d.ts')) && 'dist not built' }, () => {
    const md = fs.readFileSync(COOKBOOK, 'utf8');
    /** @type {Map<string, string>} virtual file -> source */
    const files = new Map();
    for (const m of md.matchAll(/```ts\r?\n([\s\S]*?)```/g)) {
        const first = /^\/\/ @\/(.+)$/m.exec(m[1].split(/\r?\n/)[0]);
        assert.ok(first, `a cookbook script starts with its import path comment:\n${m[1].slice(0, 120)}`);
        files.set(path.join(ROOT, '__cookbook__', `${first[1]}.ts`), m[1]);
    }
    assert.ok(files.size >= 10, `${files.size} scripts`);

    const options = {
        target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Node10,
        lib: ['lib.es2020.d.ts', 'lib.dom.d.ts'], strict: false, noImplicitAny: false, strictNullChecks: false,
        noImplicitThis: false, skipLibCheck: true, noEmit: true, types: [],
    };
    const host = ts.createCompilerHost(options);
    const read = host.readFile.bind(host), exists = host.fileExists.bind(host);
    host.readFile = f => files.get(path.normalize(f)) ?? read(f);
    host.fileExists = f => files.has(path.normalize(f)) || exists(f);
    host.resolveModuleNames = (names, containing) => names.map(name => {
        const resolved = name === 'cleo' ? path.join(DIST, 'cleo.d.ts')
            : name === 'cleo/decorators' ? path.join(DIST, 'decorators.d.ts')
            : name.startsWith('@/') ? path.join(ROOT, '__cookbook__', `${name.slice(2)}.ts`)
            : ts.resolveModuleName(name, containing, options, host).resolvedModule?.resolvedFileName;
        return resolved ? { resolvedFileName: resolved, extension: resolved.endsWith('.d.ts') ? ts.Extension.Dts : ts.Extension.Ts } : undefined;
    });
    const program = ts.createProgram([...files.keys()], options, host);
    // As Studio: null/undefined narrowing codes are not reported for scripts.
    const ignore = new Set([2531, 2532, 18047, 18048]);
    const errors = ts.getPreEmitDiagnostics(program)
        .filter(d => d.file && files.has(path.normalize(d.file.fileName)) && !ignore.has(d.code))
        .map(d => {
            const { line, character } = d.file.getLineAndCharacterOfPosition(d.start ?? 0);
            return `${path.relative(path.join(ROOT, '__cookbook__'), d.file.fileName)}:${line + 1}:${character + 1} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`;
        });
    assert.deepEqual(errors, []);
});
