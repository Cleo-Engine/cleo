// `npm run test:fast`: the engine suites without the integration and numerical ones (tools/testSuites.mjs), for
// feedback while working. Arguments pass through to vitest (`npm run test:fast -- tests/scene*.test.ts`).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--project', 'engine', ...process.argv.slice(2)],
    { cwd: ROOT, stdio: 'inherit', env: { ...process.env, CLEO_TEST_FAST: '1' } });
process.exit(result.status ?? 1);
