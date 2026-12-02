// `npm run watch:types`: the engine's dev-time declaration watcher. Dev never needs an engine BUILD --
// the Studio dev server compiles engine source directly through the `cleo` alias (vite.config.ts), so
// engine edits hot-reload like editor edits. dist/ only feeds TYPES (Monaco, the script workspace,
// `npm run typecheck`), and a bare `tsc --watch` keeps that current except in the two cases a full
// `npm run build` used to be run for first:
//   - a fresh clone has no dist/package.json, so `cleo` does not resolve as a package at all;
//   - tsc overwrites but never deletes, so a .d.ts whose source was renamed or removed lingers and
//     surfaces in Studio as "Can't resolve './core/....d.ts'".
// Both are fixed here at startup, then tsc takes over in watch mode.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pruneOrphanDeclarations, writeDistManifest } from './distManifest.mjs';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const dist = path.join(root, 'dist');

const removed = pruneOrphanDeclarations(root, dist);
if (removed) console.log(`cleo: pruned ${removed} orphaned file(s) from dist/`);
writeDistManifest(root, dist);

const tsc = spawn(
    process.execPath,
    [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
     '-p', path.join(root, 'tsconfig.json'), '--emitDeclarationOnly', '--watch', '--preserveWatchOutput'],
    { stdio: 'inherit', cwd: root },
);
tsc.on('exit', code => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => tsc.kill(sig));
