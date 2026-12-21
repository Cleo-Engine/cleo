import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * What ci.yml and tests.yml must keep true for the pull-request gate to mean anything. A job that runs for the
 * wrong areas is either wasted time or a change merged untested; a `CI result` that does not run when something
 * it needs failed is a red pull request that branch protection waves through.
 *
 * Read as text, cut into jobs by indentation (jobs at two spaces), as releaseWorkflow.test.ts does.
 */
const ROOT = join(__dirname, '..');
const read = (name: string) => readFileSync(join(ROOT, '.github', 'workflows', name), 'utf-8').replace(/\r\n/g, '\n');
const CI = read('ci.yml');
const TESTS = read('tests.yml');
const NIGHTLY = read('nightly.yml');

function job(text: string, name: string): string {
  const at = text.search(new RegExp(`^  ${name}:\\n`, 'm'));
  if (at < 0) throw new Error(`no job ${name}`);
  const rest = text.slice(at + 1);
  const next = rest.search(/^  [\w-]+:\n/m);
  return next < 0 ? text.slice(at) : text.slice(at, at + 1 + next);
}
const ifOf = (text: string, name: string) => /^    if: (.+)$/m.exec(job(text, name))?.[1] ?? '';

describe('ci.yml: the pull-request gate', () => {
  it('runs for pull requests to main, and deploys nothing', () => {
    expect(CI).toMatch(/^  pull_request:\n    branches: \[main\]$/m);
    expect(CI).not.toMatch(/^  push:/m);
    expect(CI).not.toContain('action-hosting-deploy');
  });

  it("reads the pull request's own changes", () => {
    expect(job(CI, 'changes')).toContain('node tools/ci/affected.mjs --base "$BASE" --head "$HEAD"');
    expect(job(CI, 'changes')).toContain('fetch-depth: 0');
  });

  it('gates every typecheck on its area', () => {
    expect(ifOf(CI, 'typecheck-engine')).toBe("needs.changes.outputs.engine == 'true'");
    expect(ifOf(CI, 'typecheck-apps')).toContain("needs.changes.outputs.studio == 'true'");
    expect(ifOf(CI, 'typecheck-apps')).toContain("needs.changes.outputs.creator == 'true'");
    expect(ifOf(CI, 'typecheck-apps')).toContain("needs.changes.outputs.appkit == 'true'");
  });

  it('passes every area to the tests', () => {
    const tests = job(CI, 'tests');
    for (const area of ['engine', 'appkit', 'studio', 'creator', 'companion'])
      expect(tests).toContain(`${area}: \${{ needs.changes.outputs.${area} == 'true' }}`);
    expect(tests).not.toContain('examples:');
  });

  it('has one result job that always runs and fails on any failed or cancelled job', () => {
    const result = job(CI, 'ci-result');
    expect(ifOf(CI, 'ci-result')).toBe('always()');
    expect(result).toContain('needs: [changes, typecheck-engine, typecheck-apps, tests]');
    expect(result).toContain('*failure*|*cancelled*');
  });
});

describe('tests.yml: one suite per area', () => {
  it('runs each suite for its own area', () => {
    expect(ifOf(TESTS, 'test-engine')).toBe('inputs.engine');
    expect(ifOf(TESTS, 'test-studio')).toBe('inputs.studio');
    expect(ifOf(TESTS, 'test-app-kit')).toBe('inputs.appkit');
    expect(ifOf(TESTS, 'test-creator')).toBe('inputs.creator');
  });

  // The user's rule: the example projects' suites run locally only, never in CI/CD. The root config lists them, so
  // the engine job must select the engine's projects rather than run the whole config, and nothing fetches their data.
  it("never runs the example projects' suites, nor fetches their data", () => {
    expect(() => job(TESTS, 'test-examples')).toThrow(/no job/);
    expect(job(TESTS, 'test-engine')).toContain('npm run test:engine -- --coverage');
    for (const text of [TESTS, CI]) {
      expect(text).not.toContain('test:examples');
      expect(text).not.toContain('examples:fetch');
    }
    // The root's `npm test` and `test:coverage` run the whole config, every example's suites with it. (The apps' jobs
    // run their own folder's `npm test` / `test:coverage`, which hold no example suites.)
    expect(job(TESTS, 'test-engine')).not.toMatch(/run: npm (run test:coverage|test)\s*$/m);
  });

  it('marks abbreviated jobs and only abbreviates on explicit PR outputs', () => {
    expect(job(CI, 'tests')).toContain('Unit tests PR-${{ github.event.number }} ${{ needs.changes.outputs.tree }}');
    expect(job(CI, 'changes')).toContain('git rev-parse HEAD^{tree}');
    for (const area of ['physics', 'water', 'creator']) {
      expect(job(CI, 'tests')).toContain(`full_${area}: \${{ needs.changes.outputs.full_${area} != 'false' }}`);
      expect(TESTS).toContain(`full_${area}:\n        type: boolean\n        default: true`);
      expect(TESTS).toContain(`CLEO_SHORT_${area.toUpperCase()}: \${{ inputs.full_${area} && '0' || '1' }}`);
    }
    expect(job(TESTS, 'test-engine')).toContain("inputs.full_water && inputs.full_physics && 'full' || 'short'");
    expect(job(TESTS, 'test-creator')).toContain("inputs.full_creator && 'full' || 'short'");
  });

  it('checks the exact development revision and only saves a marker after simulations', () => {
    expect(NIGHTLY).toContain('ref: ${{ steps.revision.outputs.sha }}');
    expect(NIGHTLY).toContain("steps.verified.outputs.cache-hit != 'true'");
    expect(NIGHTLY).toContain("CLEO_NIGHTLY: '1'");
    expect(NIGHTLY).toContain('npm run test:engine');
    expect(NIGHTLY).toContain('tests/foliage.test.ts tests/worldPresets.test.ts');
    expect(NIGHTLY.indexOf('actions/cache/save')).toBeGreaterThan(NIGHTLY.indexOf('npm test'));
  });

  it('defaults every area to on, so a caller that passes nothing gets the whole gate', () => {
    const inputs = TESTS.slice(TESTS.indexOf('inputs:'), TESTS.indexOf('jobs:'));
    for (const area of ['engine', 'appkit', 'studio', 'creator', 'companion'])
      expect(inputs).toMatch(new RegExp(`${area}:\\n\\s+type: boolean\\n\\s+default: true`));
    expect(inputs).not.toMatch(/^\s+examples:/m);
  });
});
