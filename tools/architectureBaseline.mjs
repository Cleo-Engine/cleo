// Two architecture ratchets over src/, checked by tests/architectureBaseline.test.ts against the reviewed
// tests/api/architectureBaseline.json:
//
//   cycles   groups of modules that import each other in a ring (value imports; type-only imports load nothing).
//            A module may not join a cycle, and two cycles may not merge.
//   globals  module-level `let` bindings and non-readonly static fields: mutable state every engine in the page
//            shares. A new one needs a reason, recorded by regenerating the baseline in the same change.
//
// Either list shrinking also fails the test until the baseline is regenerated, so the ratchet only tightens.
//
//   node tools/architectureBaseline.mjs   rewrite the baseline
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
export const BASELINE = path.join(ROOT, 'tests/api/architectureBaseline.json');

const rel = f => path.relative(SRC, f).split(path.sep).join('/');
const stripComments = t => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function sourceFiles() {
    const out = [];
    const walk = dir => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
        }
    };
    walk(SRC);
    return out.sort();
}

export function mutableGlobals(files = sourceFiles()) {
    const found = [];
    for (const file of files) {
        const text = stripComments(readFileSync(file, 'utf8'));
        for (const m of text.matchAll(/^(?:export\s+)?let\s+([A-Za-z_$][\w$]*)/gm)) found.push(`${rel(file)}: ${m[1]}`);
        for (const m of text.matchAll(/^\s+(?:(?:public|private|protected)\s+)?static\s+(?!readonly\b|async\b|get\b|set\b)([A-Za-z_$][\w$]*)\s*[:=?!]/gm))
            found.push(`${rel(file)}: static ${m[1]}`);
    }
    return [...new Set(found)].sort();
}

export function importCycles(files = sourceFiles()) {
    const known = new Set(files);
    const resolve = (from, spec) => {
        if (!spec.startsWith('.')) return null;
        const base = path.resolve(path.dirname(from), spec);
        for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) if (known.has(c)) return c;
        return null;
    };
    const graph = new Map();
    for (const file of files) {
        const text = stripComments(readFileSync(file, 'utf8')).replace(/\b(?:import|export)\s+type\s[^;]*;/g, '');
        const specs = [...text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g), ...text.matchAll(/\bimport\s+['"]([^'"]+)['"]/g)].map(m => m[1]);
        graph.set(file, [...new Set(specs.map(s => resolve(file, s)).filter(Boolean))]);
    }
    // Tarjan's strongly connected components, iteratively: the graph is deep enough to overflow a recursive walk.
    let next = 0;
    const index = new Map(), low = new Map(), onStack = new Set(), stack = [], groups = [];
    for (const root of graph.keys()) {
        if (index.has(root)) continue;
        const work = [[root, 0]];
        index.set(root, next); low.set(root, next); next++; stack.push(root); onStack.add(root);
        while (work.length) {
            const frame = work[work.length - 1];
            const [v, i] = frame;
            const edges = graph.get(v);
            if (i < edges.length) {
                frame[1]++;
                const w = edges[i];
                if (!index.has(w)) {
                    index.set(w, next); low.set(w, next); next++; stack.push(w); onStack.add(w);
                    work.push([w, 0]);
                } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
                continue;
            }
            work.pop();
            if (work.length) { const parent = work[work.length - 1][0]; low.set(parent, Math.min(low.get(parent), low.get(v))); }
            if (low.get(v) === index.get(v)) {
                const group = [];
                let w;
                do { w = stack.pop(); onStack.delete(w); group.push(rel(w)); } while (w !== v);
                if (group.length > 1) groups.push(group.sort());
            }
        }
    }
    return groups.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

export function measure() {
    const files = sourceFiles();
    return { cycles: importCycles(files), globals: mutableGlobals(files) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const m = measure();
    writeFileSync(BASELINE, JSON.stringify(m, null, 2) + '\n');
    console.log(`Wrote tests/api/architectureBaseline.json: ${m.cycles.length} cycles over ${m.cycles.flat().length} modules, ${m.globals.length} mutable globals`);
}
