// `npm run build` for the engine. The engine publishes DECLARATIONS, not JavaScript: dist/ is a .d.ts
// tree plus the package.json that makes it resolvable as `cleo`.
//
// It used to be a webpack UMD bundle as well. Nothing loaded it -- the Studio dev server, Studio
// build, the player build and both vitest suites all alias `cleo` to src/cleo.ts (see vite.config.ts)
// -- so every build spent its time on a 13 MB artifact with no reader. What dist/ is actually consumed
// for is the declaration tree:
//   - applications/studio/src/features/nodeInspector/scriptEditor/cleoTypes.ts globs node_modules/cleo/**/*.d.ts and
//     feeds it to Monaco and to the on-disk script workspace an external IDE opens;
//   - applications/studio/package.json's "cleo": "file:../dist" is how `cd editor && npm run typecheck` resolves a
//     bare `import ... from 'cleo'`;
//   - every example folder's tsconfig.json (examples/<slug>/) points `cleo` at ../../dist/cleo.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pruneOrphanDeclarations, writeDistManifest } from './distManifest.mjs';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const dist = path.join(root, 'dist');

// The tree is rewritten in place and swept of orphans afterwards (what webpack's `output.clean` used
// to do), never deleted first. A Studio dev server running alongside holds every file of it in its
// module graph, and deleting dist/ up front left it without one for the length of the tsc run:
// "ENOENT: no such file or directory, open '.../dist/water/waterShapes.d.ts'". Deleting first also
// meant a type error left no dist/package.json at all, and `cleo` stopped resolving everywhere.
const tsc = spawnSync(
    process.execPath,
    [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
     '-p', path.join(root, 'tsconfig.json'), '--emitDeclarationOnly'],
    { stdio: 'inherit', cwd: root },
);

const removed = pruneOrphanDeclarations(root, dist);
writeDistManifest(root, dist);
if (tsc.status !== 0) process.exit(tsc.status ?? 1);

console.log(`cleo: wrote declarations + package.json to ${path.relative(root, dist)}/` +
    (removed ? ` (pruned ${removed} orphaned file(s))` : ''));
