import { describe, it, expect } from 'vitest';
import { resolveBump, prNotes, shouldRelease, DEFAULT_LEVEL } from '../tools/release-pr.mjs';
// @ts-ignore -- plain .mjs tool, no declarations
import { addRelease, splitChangelog } from '../tools/changelog.mjs';

/**
 * The two decisions a merged pull request makes for the release pipeline: how far the version moves,
 * and what CHANGELOG.md says about it.
 *
 * Worth testing precisely because neither is observable until it is too late. A wrong level ships a
 * version number that cannot be moved once tagged, and a body that strips wrong publishes whatever a
 * PR template left behind — a checklist, a reviewer's HTML comment — into a permanent file.
 */

describe('resolveBump', () => {
    it('takes the release label over anything in the body', () => {
        expect(resolveBump(['release:feature'], 'Release: fix')).toBe('feature');
    });

    it('reads the body marker when there is no label', () => {
        expect(resolveBump([], 'Summary\n\nRelease: breaking\n')).toBe('breaking');
        expect(resolveBump(['bug', 'editor'], 'Release: feature')).toBe('feature');
    });

    it('is case-insensitive about the marker and tolerates surrounding whitespace', () => {
        expect(resolveBump([], '  release:   Feature  ')).toBe('feature');
    });

    it('ignores a marker that is not a line of its own', () => {
        // "...and we should Release: breaking soon" is a sentence, not an instruction.
        expect(resolveBump([], 'We will Release: breaking once the API settles')).toBe(DEFAULT_LEVEL);
    });

    it('defaults to fix when the PR says nothing', () => {
        expect(resolveBump([], 'Fixed the thing.')).toBe('fix');
        expect(resolveBump()).toBe('fix');
    });

    it('refuses to guess between two release labels', () => {
        // A coin toss here writes a version number that a tag then makes permanent.
        expect(() => resolveBump(['release:fix', 'release:breaking'], '')).toThrow(/more than one release label/);
    });
});

describe('shouldRelease', () => {
    it('is false only for the skip label', () => {
        expect(shouldRelease(['release:fix'])).toBe(true);
        expect(shouldRelease([])).toBe(true);
        expect(shouldRelease(['no-release'])).toBe(false);
    });
});

describe('prNotes', () => {
    it('strips HTML comments, which is most of a PR template', () => {
        const body = '<!-- Delete anything that does not apply -->\nReal notes.\n<!--\nmultiline\n-->';
        expect(prNotes(body)).toBe('Real notes.');
    });

    it('drops the Release marker line', () => {
        expect(prNotes('Release: feature\n\nWhat changed.')).toBe('What changed.');
    });

    it('demotes the headings that would compete with the version heading', () => {
        // `## v1.2.3.4` is the version heading and `#` is the file title, so a body that opened with
        // `## Summary` would render as a sibling of the release it belongs to.
        const out = prNotes('# Title\n\n## Summary\n\nText\n\n### Detail\n\n#### Deeper');
        expect(out).toContain('### Title');
        expect(out).toContain('### Summary');
        expect(out).toContain('### Detail');
        expect(out).toContain('#### Deeper');
        expect(out).not.toMatch(/^#{1,2}\s/m);
    });

    it('leaves a comment inside a fenced block alone', () => {
        const body = ['Notes.', '', '```sh', '# not a heading', 'npm run build', '```'].join('\n');
        expect(prNotes(body)).toContain('# not a heading');
    });

    it('collapses the blank runs that stripping leaves behind', () => {
        const body = 'One.\n\n<!-- gone -->\n\n<!-- also gone -->\n\nTwo.';
        expect(prNotes(body)).toBe('One.\n\nTwo.');
    });

    it('normalizes CRLF, which is what a browser textarea posts', () => {
        expect(prNotes('One.\r\n\r\nTwo.')).toBe('One.\n\nTwo.');
    });

    it('throws rather than write an empty section', () => {
        // Both cases are a mistake every time: the description was never written, or this stripped
        // everything there was. A red workflow says so; a blank changelog entry does not.
        expect(() => prNotes('')).toThrow(/empty/);
        expect(() => prNotes('<!-- template only -->\nRelease: fix\n')).toThrow(/empty/);
    });
});

describe('addRelease', () => {
    const FILE = [
        '# Changelog', '', 'Old header text.', '',
        '## Unreleased', '', 'What gathered.', '', '### Features', '', '- **Player Spawn.** A node.', '',
        '## v1.1.2.4 — 2026-09-01', '', 'Previous notes.', '',
        '## v1.1.0.0 — 2026-08-30', '', 'Older notes.', '',
    ].join('\n');
    const release = (text: string, notes = 'From the PR.') =>
        addRelease(text, '## v1.2.0.0 — 2026-11-29', (unreleased: string) => [notes, unreleased]);

    it('moves what gathered under Unreleased into the release, after the PR notes', () => {
        const out = release(FILE);
        expect(out).not.toMatch(/^## Unreleased/m);
        const section = out.slice(out.indexOf('## v1.2.0.0'), out.indexOf('## v1.1.2.4'));
        expect(section).toBe('## v1.2.0.0 — 2026-11-29\n\nFrom the PR.\n\nWhat gathered.\n\n### Features\n\n- **Player Spawn.** A node.\n\n');
    });

    it('keeps every earlier release, in order, and writes its own header', () => {
        const out = release(FILE);
        expect(out.startsWith('# Changelog\n')).toBe(true);
        expect(out).not.toContain('Old header text.');
        const at = (s: string) => out.indexOf(s);
        expect(at('## v1.2.0.0')).toBeLessThan(at('## v1.1.2.4'));
        expect(at('## v1.1.2.4')).toBeLessThan(at('## v1.1.0.0'));
        expect(out).toContain('Previous notes.');
        expect(out).toContain('Older notes.');
    });

    it('drops an empty Unreleased section rather than leave a blank block', () => {
        const out = release(FILE.replace(/## Unreleased[\s\S]*?(?=## v1\.1\.2\.4)/, '## Unreleased\n\n'));
        expect(out).not.toMatch(/^## Unreleased/m);
        expect(out).toContain('## v1.2.0.0 — 2026-11-29\n\nFrom the PR.\n\n## v1.1.2.4');
    });

    it('works on a file without an Unreleased section, and on a checkout with CRLF line endings', () => {
        const plain = FILE.replace(/## Unreleased[\s\S]*?(?=## v1\.1\.2\.4)/, '');
        expect(release(plain)).toContain('## v1.2.0.0 — 2026-11-29\n\nFrom the PR.\n\n## v1.1.2.4');
        const crlf = release(FILE.replace(/\n/g, '\r\n'));
        expect(crlf).not.toMatch(/^## Unreleased/m);
        expect(crlf).toContain('From the PR.\n\nWhat gathered.');
    });

    it('splits a file into the Unreleased body and the releases after it', () => {
        const { unreleased, releases } = splitChangelog(FILE);
        expect(unreleased).toBe('What gathered.\n\n### Features\n\n- **Player Spawn.** A node.');
        expect(releases.startsWith('## v1.1.2.4')).toBe(true);
        expect(splitChangelog('# Changelog\n\nNothing yet.\n')).toEqual({ unreleased: '', releases: '' });
    });
});
