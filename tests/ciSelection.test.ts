import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
// @ts-ignore CI tools run directly in Node.
import { selection, longPhysics, longWater, smokeBackends } from '../tools/ci/testSelection.mjs';
// @ts-ignore CI tools run directly in Node.
import { reusable } from '../tools/ci/reuseTests.mjs';

describe('simulation selection', () => {
  const full = { water: true, physics: true, creator: true };
  it('keeps all checks for shared dependencies, tests, infrastructure and uncertain changes', () => {
    for (const path of ['src/core/math.ts', 'src/cleoCore.ts', 'tests/vehicleJointed.test.ts',
      'tools/ci/affected.mjs', 'applications/package-lock.json', 'new/file.ts'])
      expect(selection([path]), path).toEqual(full);
    expect(selection([])).toEqual(full);
  });

  it('takes the union of relevant groups', () => {
    const shader = 'src/graphics/shaders/wgsl/shadowMap.wgsl';
    expect(selection([shader])).toEqual({ water: false, physics: false, creator: false });
    expect(selection(['src/physics/pal/world.ts', shader])).toMatchObject({ water: true, physics: true });
    expect(selection(['src/graphics/render/waterWaves.ts'])).toEqual(full);
    expect(selection(['applications/creator/src/app.tsx', shader]).creator).toBe(true);
  });

  it('only defers existing long suites and retains focused coverage', () => {
    const deferred = [...longWater, ...longPhysics];
    for (const file of [...deferred, ...smokeBackends]) expect(existsSync(`tests/${file}.test.ts`), file).toBe(true);
    for (const file of ['waterWaves', 'waterShapes', 'litParticles', 'characterCrouch', 'desktopDataLocation',
      'exampleData', 'exampleFolderTools', ...smokeBackends]) expect(deferred).not.toContain(file);
  });
});

describe('release verification', () => {
  const repo = 'owner/project', head = 'a'.repeat(40), tree = 'b'.repeat(40);
  const context = { repo, head, tree, number: 17 };
  const now = Date.now();
  const run = {
    created_at: new Date(now).toISOString(), path: '.github/workflows/ci.yml', head_repository: { full_name: repo },
    head_sha: head, head_branch: 'development', event: 'pull_request', status: 'completed',
    conclusion: 'success', run_attempt: 1,
  };
  const passed = (name: string) => ({ name, conclusion: 'success', status: 'completed' });
  const job = (label: string) => passed(`Unit tests PR-17 ${tree} / Test ${label}`);
  const jobs = [passed('CI result'), job('engine (short)'), job('Studio'), job('Cleo Creator (full)'),
    { ...job('app-kit'), conclusion: 'skipped' }];

  it('accepts only full, successful jobs individually', () => {
    expect(reusable(run, jobs, context, now)).toEqual(['studio', 'creator']);
    expect(reusable(run, [passed('CI result'), job('engine (full)')], context, now)).toEqual(['engine']);
    expect(reusable(run, jobs.slice(1), context, now)).toEqual([]);
  });

  it('rejects an unverified run, pull request or tree', () => {
    for (const change of [{ head_repository: null }, { head_branch: 'fork' }, { head_sha: tree },
      { conclusion: 'cancelled' }, { conclusion: 'failure' }, { run_attempt: 2 }, { event: 'workflow_dispatch' },
      { path: 'other.yml' }, { created_at: '2000-01-01' }])
      expect(reusable({ ...run, ...change }, jobs, context, now)).toEqual([]);
    for (const change of [{ tree: head }, { number: 18 }])
      expect(reusable(run, jobs, { ...context, ...change }, now)).toEqual([]);
  });
});
