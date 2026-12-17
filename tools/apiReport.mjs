// The public API report: every name `cleo` (the full engine), `cleo/cleoCore` (what a published application
// runs) and `cleo/decorators` export, with its kind and class. Written to tests/api/publicApi.json, which is
// reviewed like code: an export added, removed or reclassified shows up in that file's diff.
//
//   node tools/apiReport.mjs           rewrite the report
//   node tools/apiReport.mjs --check   fail when the sources and the report disagree
//
// Classes, in order of precedence:
//   internal      tagged @internal: stripped from the declarations, so scripts never see it
//   experimental  tagged @experimental: may change in any release
//   runtime       exported by cleoCore: script and embedding API a published application carries
//   feature       an optional feature's API (src/modules/<id>/api.ts): present when the feature is installed
//   tooling       the full engine only: importers, the script compiler, Studio's helpers
// Any of them may also be marked deprecated (@deprecated).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = path.join(ROOT, 'tests/api/publicApi.json');
const ENTRIES = { cleo: 'src/cleo.ts', cleoCore: 'src/cleoCore.ts', decorators: 'src/decorators.ts' };

const config = ts.getParsedCommandLineOfConfigFile(path.join(ROOT, 'tsconfig.json'), {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n')); },
});
const program = ts.createProgram({
    rootNames: Object.values(ENTRIES).map(f => path.join(ROOT, f)),
    options: { ...config.options, noEmit: true, stripInternal: false },
});
const checker = program.getTypeChecker();

function kindOf(symbol) {
    const f = symbol.flags, S = ts.SymbolFlags;
    if (f & S.Class) return 'class';
    if (f & S.Enum) return 'enum';
    if (f & S.Function) return 'function';
    if (f & S.Variable) return 'const';
    if (f & S.Interface) return 'interface';
    if (f & S.TypeAlias) return 'type';
    if (f & S.Namespace || f & S.ValueModule) return 'namespace';
    return 'other';
}

function tagsOf(symbol) {
    const tags = new Set(symbol.getJsDocTags(checker).map(t => t.name));
    for (const d of symbol.declarations ?? []) for (const t of ts.getJSDocTags(d)) tags.add(t.tagName.text);
    return tags;
}

function exportsOf(file) {
    const source = program.getSourceFile(path.join(ROOT, file));
    const moduleSymbol = checker.getSymbolAtLocation(source);
    const out = new Map();
    for (const exported of checker.getExportsOfModule(moduleSymbol)) {
        const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
        const decl = target.declarations?.[0];
        const from = decl ? path.relative(ROOT, decl.getSourceFile().fileName).split(path.sep).join('/') : '';
        out.set(exported.name, { symbol: target, from });
    }
    return out;
}

/** Names the optional features' api modules export: what `cleo` re-exports from them is feature API. */
function featureNames() {
    const names = new Set();
    const modules = path.join(ROOT, 'src/modules');
    for (const sf of program.getSourceFiles()) {
        const rel = path.relative(modules, sf.fileName);
        if (rel.startsWith('..') || !/^[^\\/]+[\\/]api\.ts$/.test(rel)) continue;
        for (const s of checker.getExportsOfModule(checker.getSymbolAtLocation(sf))) names.add(s.name);
    }
    return names;
}

export function buildReport() {
    const core = exportsOf(ENTRIES.cleoCore);
    const features = featureNames();
    const report = {};
    for (const [entry, file] of Object.entries(ENTRIES)) {
        const rows = {};
        const exports = exportsOf(file);
        for (const name of [...exports.keys()].sort()) {
            const { symbol } = exports.get(name);
            const tags = tagsOf(symbol);
            const cls = tags.has('internal') ? 'internal'
                : tags.has('experimental') ? 'experimental'
                : core.has(name) || entry !== 'cleo' ? 'runtime'
                : features.has(name) ? 'feature'
                : 'tooling';
            rows[name] = tags.has('deprecated') ? `${kindOf(symbol)} ${cls} deprecated` : `${kindOf(symbol)} ${cls}`;
        }
        report[entry] = rows;
    }
    return report;
}

const text = JSON.stringify(buildReport(), null, 2) + '\n';
if (process.argv.includes('--check')) {
    let current = '';
    try { current = readFileSync(REPORT, 'utf8').replace(/\r\n/g, '\n'); } catch { /* missing: a difference */ }
    if (current !== text) {
        const before = current ? JSON.parse(current) : {}, after = JSON.parse(text);
        for (const entry of Object.keys(after)) {
            const a = before[entry] ?? {}, b = after[entry];
            for (const n of Object.keys(b)) if (a[n] !== b[n]) console.error(`${entry}: ${n} ${a[n] ?? '(new)'} -> ${b[n]}`);
            for (const n of Object.keys(a)) if (!(n in b)) console.error(`${entry}: ${n} removed`);
        }
        console.error('\nThe public API changed. Review it, then run `npm run api:report` and commit tests/api/publicApi.json.');
        process.exit(1);
    }
    console.log('Public API matches tests/api/publicApi.json.');
} else {
    mkdirSync(path.dirname(REPORT), { recursive: true });
    writeFileSync(REPORT, text);
    const counts = {};
    for (const rows of Object.values(JSON.parse(text))) for (const v of Object.values(rows)) { const c = v.split(' ')[1]; counts[c] = (counts[c] ?? 0) + 1; }
    console.log(`Wrote tests/api/publicApi.json`, counts);
}
