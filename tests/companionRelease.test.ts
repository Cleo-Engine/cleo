import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
// @ts-ignore -- plain .mjs tools, no declarations
import { buildIndex, classify, collect, feedFiles, feedVersion, referencedAssets } from '../tools/companion/release.mjs';
// @ts-ignore
import { askableOriginsFrom, prunable, DEFAULT_ORIGIN } from '../tools/companion/stage.mjs';

/**
 * How the Cleo Companion ships (tools/companion): what its installer carries beside the app, and what the rolling
 * `companion` release holds. A wrong index is a web Studio offering nothing to download; a feed that names
 * another version is every installed companion updating to the wrong thing, or never.
 */

const FEED = (version: string, name: string) => `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: x\n    size: 1\npath: ${name}\nsha512: x\nreleaseDate: '2026-11-29T00:00:00.000Z'\n`;

describe('the companion release', () => {
  it('tells installers, block maps and feeds apart, by platform', () => {
    expect(classify('Cleo-Companion-Setup-1.2.5.exe')).toEqual({ os: 'windows', arch: 'x64', version: '1.2.5', kind: 'installer' });
    expect(classify('Cleo-Companion-Setup-1.2.5.exe.blockmap')?.kind).toBe('blockmap');
    expect(classify('Cleo-Companion-1.2.5-x86_64.AppImage')).toEqual({ os: 'linux', arch: 'x64', version: '1.2.5', kind: 'installer' });
    expect(classify('latest.yml')).toEqual({ os: 'windows', kind: 'feed' });
    expect(classify('latest-linux.yml')).toEqual({ os: 'linux', kind: 'feed' });
    expect(classify('Cleo-Studio-Setup-1.2.5.exe')).toBeNull();
    expect(classify('builder-debug.yml')).toBeNull();
  });

  it('reads a feed\'s version and the installers it names', () => {
    const text = FEED('1.2.5', 'Cleo-Companion-Setup-1.2.5.exe');
    expect(feedVersion(text)).toBe('1.2.5');
    expect(feedFiles(text)).toEqual(['Cleo-Companion-Setup-1.2.5.exe']);
  });

  it('keeps the last installer of a platform this run did not build, and names every asset the index needs', () => {
    const current = { version: 1, companion: { version: '1.2.4', files: [
      { os: 'linux', arch: 'x64', name: 'Cleo-Companion-1.2.4-x86_64.AppImage', bytes: 2, sha256: 'old', version: '1.2.4' },
      { os: 'windows', arch: 'x64', name: 'Cleo-Companion-Setup-1.2.4.exe', bytes: 1, sha256: 'old', version: '1.2.4' },
    ] } };
    const index = buildIndex('1.2.5', [{ os: 'windows', arch: 'x64', name: 'Cleo-Companion-Setup-1.2.5.exe', bytes: 3, sha256: 'new' }], current);
    expect(index.companion.version).toBe('1.2.5');
    expect(index.companion.files.map((f: any) => [f.os, f.name, f.version])).toEqual([
      ['linux', 'Cleo-Companion-1.2.4-x86_64.AppImage', '1.2.4'],
      ['windows', 'Cleo-Companion-Setup-1.2.5.exe', '1.2.5'],
    ]);
    expect([...referencedAssets(index)].sort()).toEqual([
      // No block map beside the AppImage: it carries its own inside.
      'Cleo-Companion-1.2.4-x86_64.AppImage',
      'Cleo-Companion-Setup-1.2.5.exe', 'Cleo-Companion-Setup-1.2.5.exe.blockmap',
      'index.json', 'latest-linux.yml', 'latest.yml',
    ]);
  });

  it('refuses a build whose feed names another version or another installer', () => {
    const dir = mkdtempSync(join(tmpdir(), 'companion-release-'));
    writeFileSync(join(dir, 'Cleo-Companion-Setup-1.2.5.exe'), 'exe');
    writeFileSync(join(dir, 'latest.yml'), FEED('1.2.4', 'Cleo-Companion-Setup-1.2.4.exe'));
    expect(() => collect(dir, '1.2.5')).toThrow(/names version 1\.2\.4/);
    writeFileSync(join(dir, 'latest.yml'), FEED('1.2.5', 'Something-else.exe'));
    expect(() => collect(dir, '1.2.5')).toThrow(/does not name Cleo-Companion-Setup-1\.2\.5\.exe/);
    writeFileSync(join(dir, 'latest.yml'), FEED('1.2.5', 'Cleo-Companion-Setup-1.2.5.exe'));
    const { built } = collect(dir, '1.2.5');
    expect(built).toEqual([{ os: 'windows', arch: 'x64', name: 'Cleo-Companion-Setup-1.2.5.exe', bytes: 3, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    expect(() => collect(mkdtempSync(join(tmpdir(), 'companion-empty-')), '1.2.5')).toThrow(/no Cleo Companion 1\.2\.5 installers/);
  });
});

describe("what the companion's installer carries", () => {
  it('lets Studio\'s site ask (https only), and more sites when the build names them', () => {
    expect(askableOriginsFrom({})).toEqual([DEFAULT_ORIGIN]);
    expect(askableOriginsFrom({ CLEO_STUDIO_ORIGIN: 'https://editor.cleo.example/', CLEO_COMPANION_ORIGINS: 'https://staging.cleo.example, ' }))
      .toEqual(['https://editor.cleo.example', 'https://staging.cleo.example']);
    expect(() => askableOriginsFrom({ CLEO_STUDIO_ORIGIN: 'http://editor.cleo.example' })).toThrow(/must be https/);
  });

  it("prunes what never runs: node-pty's sources and other platforms' binaries, TypeScript's front ends", () => {
    expect(prunable('node-pty/deps/', 'win32', 'x64')).toBe(true);
    expect(prunable('node-pty/src/', 'win32', 'x64')).toBe(true);
    expect(prunable('node-pty/prebuilds/darwin-arm64/', 'win32', 'x64')).toBe(true);
    expect(prunable('node-pty/prebuilds/win32-x64/', 'win32', 'x64')).toBe(false);
    expect(prunable('node-pty/lib/index.js', 'win32', 'x64')).toBe(false);
    expect(prunable('node-pty/build/Release/pty.node', 'linux', 'x64')).toBe(false);
    expect(prunable('typescript/lib/typescript.js')).toBe(false);
    expect(prunable('typescript/lib/tsserver.js')).toBe(true);
    expect(prunable('typescript/lib/lib.dom.d.ts')).toBe(true);
    expect(prunable('typescript/lib/zh-cn/')).toBe(true);
    expect(prunable('ws/lib/websocket.js')).toBe(false);
    expect(prunable('zod/index.js.map')).toBe(true);
  });
});
