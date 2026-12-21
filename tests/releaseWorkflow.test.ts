import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * What release.yml must do for a merge to ship what it changed, and for desktop Studio's updater
 * (app-kit/desktop/desktopUpdater.js) to find a release.
 *
 * None of this fails a run when it goes wrong. A release with no latest.yml is simply never offered; one marked
 * latest before its installers are attached is a 404 every Studio shrugs off; a notes-only release marked latest
 * hides the last real one from every updater; an app built off the branch head instead of the tag ships labelled
 * `-dev`. The run is green in every one of those cases.
 *
 * Read as text, cut into jobs and steps by indentation (the repo has no YAML parser, and this file's layout is
 * regular: jobs at two spaces, their steps at six).
 */
const ROOT = join(__dirname, '..');
const TEXT = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf-8').replace(/\r\n/g, '\n');

/** One job's block: its header line to the next job (or the end). */
function job(name: string): string {
  const at = TEXT.search(new RegExp(`^  ${name}:\\n`, 'm'));
  if (at < 0) throw new Error(`no job ${name}`);
  const rest = TEXT.slice(at + 1);
  const next = rest.search(/^  [\w-]+:\n/m);
  return next < 0 ? TEXT.slice(at) : TEXT.slice(at, at + 1 + next);
}

/** One step's block within a job, by its name: up to the next step, or the comment heading one. */
function step(jobName: string, name: string): string {
  const text = job(jobName);
  const at = text.indexOf(`      - name: ${name}\n`);
  if (at < 0) throw new Error(`no step ${name} in ${jobName}`);
  const rest = text.slice(at + 8);
  const next = rest.search(/^      - |^      #/m);
  return next < 0 ? text.slice(at) : text.slice(at, at + 8 + next);
}

const stepNames = (jobName: string) => [...job(jobName).matchAll(/^      - name: (.+)$/gm)].map(m => m[1]);
const ifOf = (jobName: string) => /^    if: (.+)$/m.exec(job(jobName))?.[1] ?? '';
const needsOf = (jobName: string) => /^    needs: (.+)$/m.exec(job(jobName))?.[1] ?? '';

describe('release.yml: what a merge ships', () => {
  it('asks affected.mjs what changed since the last release, and ships nothing when none of it ships', () => {
    const affected = step('gate', 'Which areas changed');
    // Since the newest v* tag, not the pull request's base: v1.2.0.0's first run failed before its tag, and the
    // pull request that fixed it changed two files, so a diff from its base would never have shipped the companion
    // or the examples Worker that the failed run carried.
    expect(affected).toContain("LAST=$(git tag -l 'v[0-9]*' --sort=-v:refname | head -n 1)");
    expect(affected).toContain('node tools/ci/affected.mjs --base "$LAST" --head "$HEAD"');
    expect(affected).not.toContain('pull_request.base.sha');
    // A manual run, or no release yet: everything.
    expect(affected).toContain('node tools/ci/affected.mjs --all');
    expect(step('gate', 'Decide')).toContain("[ \"$SHIPS\" = true ] || decline");
    // The tags, and the merge base of the last one and the head, have to be in the clone.
    expect(job('gate')).toContain('fetch-depth: 0');
  });

  it('still releases only from development, and honours no-release', () => {
    const decide = step('gate', 'Decide');
    expect(decide).toContain('[ "$HEAD_REF" = development ] || decline');
    expect(decide).toContain('"no-release"');
  });

  it('requires a same-repository merge for reuse and checks main before writing', () => {
    const verify = step('gate', 'Verify full PR checks');
    expect(verify).toContain("github.event_name == 'pull_request'");
    expect(verify).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(verify).toContain('node tools/ci/reuseTests.mjs');
    expect(job('tests')).not.toContain('full_');
    expect(step('release', 'Ensure main still matches the tested tree')).toContain('$GITHUB_SHA^{tree}');
  });

  it('tests the same areas it ships, through the same tests.yml as ci.yml', () => {
    const tests = job('tests');
    expect(tests).toContain('uses: ./.github/workflows/tests.yml');
    for (const area of ['engine', 'appkit', 'studio', 'creator', 'companion'])
      expect(tests).toContain(`${area}: \${{ needs.gate.outputs.${area} == 'true' && !contains(needs.gate.outputs.reuse, '${area}') }}`);
    // The example projects' suites never run in CI/CD (tests.yml): an examples change is shipped, not tested.
    expect(tests).not.toContain('examples:');
  });

  it('cuts the release without building anything, and never as the latest', () => {
    const create = step('release', 'Create GitHub Release');
    expect(create).toContain('gh release create');
    expect(create).toContain('--latest=false');
    expect(job('release')).not.toContain('npm run studio:build');
    expect(job('release')).not.toContain('action-hosting-deploy');
  });

  it('builds each app only for its own area', () => {
    const afterRelease = (area: string) => `\${{ !cancelled() && needs.release.result == 'success' && needs.gate.outputs.${area} == 'true' }}`;
    expect(ifOf('build-studio')).toBe(afterRelease('studio'));
    expect(ifOf('build-creator')).toBe(afterRelease('creator'));
    expect(ifOf('installers')).toBe("${{ !cancelled() && needs.build-studio.result == 'success' && needs.gate.outputs.studio == 'true' }}");
    expect(ifOf('examples')).toBe(afterRelease('examples'));
    expect(ifOf('prefabs')).toBe(afterRelease('prefabs'));
    expect(ifOf('worker')).toBe(afterRelease('worker'));
    expect(ifOf('companion')).toBe(afterRelease('companion'));
  });

  it('runs every job after the release on the results it needs, so a skipped test job never skips a build', () => {
    // A condition with no status function is ANDed with success(), which looks at every job upstream: with `tests`
    // skipped (its checks reused from the pull request), v1.4.0.0 was tagged and released and nothing was built.
    const jobs = [...TEXT.matchAll(/^  ([\w-]+):\n/gm)].map(m => m[1]);
    const downstream = jobs.filter(name => /\brelease\b/.test(needsOf(name)) || /build-/.test(needsOf(name)));
    expect(downstream).toEqual(expect.arrayContaining(['build-studio', 'deploy-studio', 'build-creator', 'deploy-creator',
      'installers', 'publish-latest', 'examples', 'prefabs', 'companion', 'companion-publish', 'worker']));
    for (const name of downstream) {
      const cond = ifOf(name);
      expect(cond, name).toMatch(/!cancelled\(\)|always\(\)/);
      expect(cond, name).toMatch(/needs\.(release|build-studio|build-creator)\.result == 'success'/);
    }
    expect(ifOf('deploy-studio')).toContain("needs.build-studio.result == 'success'");
    expect(ifOf('deploy-creator')).toContain("needs.build-creator.result == 'success'");
  });

  it('ships an existing tag again, built from the tag, without cutting a new version', () => {
    expect(TEXT).toMatch(/^ {6}ship:\n {8}description: .+\n {8}required: false\n {8}type: string/m);
    const decide = step('gate', 'Decide');
    expect(decide).toContain('SHIP: ${{ inputs.ship }}');
    expect(decide).toContain('git rev-parse -q --verify "refs/tags/$SHIP"');
    expect(decide).toContain('echo "ship=$SHIP" >> "$GITHUB_OUTPUT"');
    expect(job('gate')).toContain('ship: ${{ steps.decide.outputs.ship }}');
    // It was tested when it merged.
    expect(ifOf('tests')).toContain("needs.gate.outputs.ship == ''");
    // The release job only names the tag's version: every step that would bump, commit, tag, push or release is
    // for a new version alone.
    expect(job('release')).toContain('version: ${{ steps.bump.outputs.version || steps.ship.outputs.version }}');
    expect(step('release', 'The tag shipped again')).toContain('echo "version=${SHIP#v}" >> "$GITHUB_OUTPUT"');
    for (const name of stepNames('release').filter(n => n !== 'The tag shipped again'))
      expect(step('release', name), name).toContain("if: needs.gate.outputs.ship == ''");
  });

  it('builds every app off the tag, so none of them ships labelled -dev', () => {
    for (const name of ['build-studio', 'build-creator', 'installers', 'companion', 'companion-publish'])
      expect(job(name), name).toContain('ref: v${{ needs.release.outputs.version }}');
  });

  it('builds web Studio before embedding the Creator, and keeps the two builds apart', () => {
    const names = stepNames('build-studio');
    expect(names.indexOf('Upload the web build')).toBeLessThan(names.indexOf('Embed the Creator for the desktop app'));
    expect(names.indexOf('Embed the Creator for the desktop app')).toBeLessThan(names.indexOf('Upload the desktop build'));
    expect(step('build-studio', 'Build Studio')).toContain('VITE_CLEO_EXAMPLES_URL: ${{ vars.CLEO_EXAMPLES_URL }}');
    // Past Node's default heap: v1.4.0.0's first Studio build ran out of memory.
    expect(step('build-studio', 'Build Studio')).toContain('NODE_OPTIONS: --max-old-space-size=8192');
    expect(step('build-creator', 'Build the Creator for its own site')).toContain('VITE_CLEO_STUDIO_ORIGIN: ${{ vars.CLEO_STUDIO_ORIGIN }}');
  });

  it('deploys each app to its own Firebase site, live', () => {
    expect(job('deploy-studio')).toContain('entryPoint: ./applications/studio');
    expect(job('deploy-creator')).toContain('entryPoint: ./applications/creator');
    for (const name of ['deploy-studio', 'deploy-creator']) expect(job(name), name).toContain('channelId: live');
    // No repoToken: with one the action opens a check run first, which a contents: write token may not (403).
    for (const name of ['deploy-studio', 'deploy-creator']) expect(step(name, 'Deploy to Firebase Hosting'), name).not.toMatch(/^s+repoToken:/m);
    // The project is the repository's setting, not the files': one variable, one secret, for both deploys.
    for (const name of ['deploy-studio', 'deploy-creator']) {
      expect(job(name), name).toContain('projectId: ${{ vars.FIREBASE_PROJECT_ID }}');
      expect(job(name), name).toContain('firebaseServiceAccount: ${{ secrets.FIREBASE_SERVICE_ACCOUNT }}');
      expect(stepNames(name).indexOf('Check the Firebase settings'), name).toBeLessThan(stepNames(name).indexOf('Deploy to Firebase Hosting'));
    }
    // Each app's site is named by the deploy, never left to the project's default site: the project's third site,
    // cleoengine.com, is the Cleo web page, deployed from its own repository, and may well be that default.
    for (const [name, variable] of [['deploy-studio', 'FIREBASE_STUDIO_SITE'], ['deploy-creator', 'FIREBASE_CREATOR_SITE']]) {
      expect(step(name, 'Check the Firebase settings'), name).toContain(`SITE: \${{ vars.${variable} }}`);
      expect(step(name, 'Check the Firebase settings'), name).toContain('j.hosting.site=process.env.SITE');
      expect(step(name, 'Check the Firebase settings'), name).toContain('[ -n "$SITE" ] ||');
    }
    const studioSite = JSON.parse(readFileSync(join(ROOT, 'applications', 'studio', 'firebase.json'), 'utf-8'));
    expect(studioSite.hosting.site).toBeUndefined();
    // No file may point a local `firebase deploy` at the old project.
    for (const app of ['studio', 'creator']) expect(existsSync(join(ROOT, 'applications', app, '.firebaserc')), app).toBe(false);
  });

  it('publishes the examples it touched to the examples release', () => {
    const publish = step('examples', 'Build and publish');
    expect(publish).toContain('npm run examples:release -- --publish "$@"');
    expect(publish).toContain('set -- --all');
  });
});

describe("release.yml: the updater's release", () => {
  it('packages Windows and Linux from the one Studio build', () => {
    const installers = job('installers');
    expect(needsOf('installers')).toBe('[gate, release, build-studio]');
    expect(installers).toContain('os: [ubuntu-latest, windows-latest]');
    expect(installers).toContain('name: desktop-studio');
    expect(installers).not.toContain('npm run studio:build');
  });

  it('copies rather than hard-links the unpacked node_modules, which fails on Linux runners (EEXIST)', () => {
    expect(step('installers', 'Build installer')).toContain("USE_HARD_LINKS: 'false'");
  });

  it('builds what else extraResources ships: the SDK and the host', () => {
    expect(step('installers', 'Build the SDK and the host')).toContain('npm run build:sdk && npm run host:install && npm run build:host');
  });

  it('no longer ships the examples inside the installer', () => {
    expect(job('installers')).not.toContain('examples:fetch');
    expect(job('installers')).not.toContain('CLEO_EXAMPLES_REQUIRED');
  });

  it("writes this version's changelog section as the updater's release notes, before building", () => {
    const notes = step('installers', 'Release notes for the updater');
    expect(notes).toContain('node tools/changelogSection.mjs');
    expect(notes).toContain('applications/app-kit/desktop/build/release-notes.md');
    const names = stepNames('installers');
    expect(names).toContain('Release notes for the updater');
    expect(names.indexOf('Release notes for the updater')).toBeLessThan(names.indexOf('Build installer'));
  });

  it('builds with `npm run dist`, which never publishes on its own', () => {
    expect(step('installers', 'Build installer')).toContain('npm run dist');
    const pkg = JSON.parse(readFileSync(join(ROOT, 'applications', 'app-kit', 'desktop', 'package.json'), 'utf-8'));
    expect(pkg.scripts.dist).toContain('--publish never');
  });

  it('attaches the installers with their latest*.yml, checked to name this version, and their block maps', () => {
    const attach = step('installers', 'Attach to release');
    expect(attach).toContain('installers=("$dist"/*"$pkg"*.exe "$dist"/*"$pkg"*.AppImage)');
    expect(attach).toContain('feeds=("$dist"/latest*.yml)');
    expect(attach).toContain('blockmaps=("$dist"/*"$pkg"*.blockmap)');
    expect(attach).toContain('grep -q "^version: $pkg\\$" "$feed"');
    expect(attach).toContain('--clobber "${installers[@]}" "${feeds[@]}" "${blockmaps[@]}"');
  });

  it('marks the release latest only after the installers, even when one platform failed, and never without them', () => {
    const latest = job('publish-latest');
    expect(needsOf('publish-latest')).toBe('[gate, release, installers]');
    const cond = ifOf('publish-latest');
    expect(cond).toContain("always() && needs.release.result == 'success'");
    expect(cond).toContain("needs.gate.outputs.studio == 'true'");
    expect(cond).toContain("needs.installers.result != 'skipped'");
    expect(latest).toMatch(/gh release edit '[^']+' --latest/);
  });
});

describe('release.yml: the Cleo Companion', () => {
  it('packages Windows and Linux at the tag, with web Studio that may ask it baked in', () => {
    expect(needsOf('companion')).toBe('[gate, release]');
    expect(job('companion')).toContain('os: [ubuntu-22.04, windows-latest]');
    expect(job('companion')).toContain('fail-fast: false');
    expect(step('companion', 'Stage the agent host')).toContain('CLEO_STUDIO_ORIGIN: ${{ vars.CLEO_STUDIO_ORIGIN }}');
    expect(step('companion', 'Build installer')).toContain('electron-builder --publish never');
    expect(step('companion', 'Upload the installer')).toContain('applications/companion/dist/latest*.yml');
  });

  it('publishes to its rolling release once the platforms are built, even when one failed, never as the latest', () => {
    expect(needsOf('companion-publish')).toBe('[gate, release, companion]');
    const cond = ifOf('companion-publish');
    expect(cond).toContain("always() && needs.release.result == 'success'");
    expect(cond).toContain("needs.gate.outputs.companion == 'true'");
    expect(cond).toContain("needs.companion.result != 'skipped'");
    expect(step('companion-publish', 'Publish')).toContain('npm run companion:release -- --from build/companion-built --publish');
    for (const name of ['companion', 'companion-publish']) {
      expect(job(name), name).not.toContain('--latest');
      expect(job(name), name).not.toContain("gh release upload 'v");
    }
  });

  it("commits the companion's version with the rest", () => {
    expect(step('release', 'Commit and tag')).toContain('applications/companion/package.json applications/companion/package-lock.json');
  });
});
