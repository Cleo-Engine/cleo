// The test inventory: every test vitest collects, by project and by class (tools/testSuites.mjs), without running
// any. Take one before changing the Vitest configuration or CI and one after, and compare: a test that moved
// project or class shows up, and one that silently stopped being collected does too.
//
//   node tools/testInventory.mjs [out.json] [-- vitest list arguments]
//
// Prints counts. With `out.json`, also writes every test's project, file, class and full name there.
// By default lists the engine and its backend runs (`--project engine --project "engine on *"`), as test:engine runs.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suiteClass } from './testSuites.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const split = args.indexOf('--');
const out = (split < 0 ? args : args.slice(0, split))[0];
const extra = split < 0 ? ['--project', 'engine', '--project', 'engine on *'] : args.slice(split + 1);

const dir = mkdtempSync(path.join(tmpdir(), 'cleo-inventory-'));
const listFile = path.join(dir, 'list.json');
try {
    execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vitest/vitest.mjs'), 'list', `--json=${listFile}`, ...extra],
        { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
    const listed = JSON.parse(readFileSync(listFile, 'utf8'));
    const rows = listed.map(t => {
        const file = path.relative(ROOT, t.file).split(path.sep).join('/');
        return { project: t.projectName ?? '', file, class: file.startsWith('tests/') ? suiteClass(file) : 'example', name: t.name };
    }).sort((a, b) => a.project.localeCompare(b.project) || a.file.localeCompare(b.file) || a.name.localeCompare(b.name));

    const table = {};
    for (const r of rows) {
        const p = (table[r.project || '(none)'] ??= { tests: 0, files: new Set() });
        p.tests++;
        p.files.add(r.file);
        p[r.class] = (p[r.class] ?? 0) + 1;
    }
    for (const [project, p] of Object.entries(table)) {
        const classes = ['fast', 'numerical', 'integration', 'example'].filter(c => p[c]).map(c => `${c} ${p[c]}`).join(', ');
        console.log(`${project}: ${p.tests} tests in ${p.files.size} files (${classes})`);
    }
    console.log(`total: ${rows.length} tests`);
    if (out) {
        writeFileSync(path.resolve(out), JSON.stringify(rows, null, 1) + '\n');
        console.log(`wrote ${out}`);
    }
} finally {
    rmSync(dir, { recursive: true, force: true });
}
