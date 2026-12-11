import { describe, it, expect } from 'vitest';
// @ts-ignore -- a plain .mjs tool, no declarations
import { affected, everything, outputLines, AREAS } from '../tools/ci/affected.mjs';
// @ts-ignore
import { TOOL_SOURCES } from '../tools/examples/toolSources.mjs';

/**
 * tools/ci/affected.mjs decides what a pull request tests and what a merge ships (ci.yml, tests.yml, release.yml).
 * A wrong answer fails silently in one of two ways: a change that ships nothing (an app whose fix never deploys),
 * or every merge rebuilding everything (the cost this pipeline exists to avoid).
 */

const on = (r: Record<string, unknown>) => AREAS.filter((a: string) => r[a]);

describe('affected: which areas a change touches', () => {
  it('an engine change turns on every app and every example', () => {
    const r = affected(['src/graphics/renderer.ts']);
    expect(on(r)).toEqual(['engine', 'appkit', 'studio', 'creator', 'examples', 'prefabs']);
    expect(r.exampleSlugs).toBe('all');
    expect(r.any).toBe(true);
  });

  it('treats the root tests, tooling, config and the pipeline itself as the engine', () => {
    for (const p of ['tests/foo.test.ts', 'tools/buildDist.mjs', 'package.json', 'package-lock.json', 'vite.config.ts',
      'vitest.config.ts', 'tsconfig.json', '.nvmrc', '.github/workflows/ci.yml', 'tools/ci/affected.mjs'])
      expect(affected([p]).engine, p).toBe(true);
  });

  it('a Creator change is the Creator alone', () => {
    const r = affected(['applications/creator/src/app.tsx']);
    expect(on(r)).toEqual(['creator']);
    expect(r.exampleSlugs).toEqual([]);
  });

  it('a Studio change is Studio alone; the desktop shell, host, SDK and docs ship with it', () => {
    for (const p of ['applications/studio/src/app.tsx', 'applications/app-kit/desktop/main.js', 'applications/host/src/x.ts',
      'applications/sdk/src/x.ts', 'docs/studio/options.md'])
      expect(on(affected([p])), p).toEqual(['studio']);
  });

  it('the Cleo Companion and the agent host it ships are their own area; the tool catalog also tests Studio', () => {
    for (const p of ['applications/companion/main.js', 'applications/mcp/src/bridge.mjs', 'applications/mcp/package-lock.json', 'tools/companion/stage.mjs'])
      expect(on(affected([p])), p).toEqual(['companion']);
    for (const p of ['applications/mcp/src/catalog.mjs', 'applications/mcp/src/tools.mjs'])
      expect(on(affected([p])), p).toEqual(['studio', 'companion']);
    expect(affected(['src/core/node.ts']).companion, 'the engine is not in the companion').toBe(false);
  });

  it('the app-kit is shared: it turns on both apps', () => {
    expect(on(affected(['applications/app-kit/src/creatorLibrary/frame.ts']))).toEqual(['appkit', 'studio', 'creator']);
    expect(on(affected(['applications/package-lock.json']))).toEqual(['appkit', 'studio', 'creator']);
  });

  it('an example folder re-publishes that example only', () => {
    const r = affected(['examples/duskwell/Assets/main.scene.json', 'examples/valley/project.cleo']);
    expect(on(r)).toEqual(['examples']);
    expect(r.exampleSlugs).toEqual(['duskwell', 'valley']);
  });

  it('the shared example assets and the bundle tools re-publish every example', () => {
    for (const p of ['examples/assets/dirtmask.jpg', 'tools/examples/gallery.mjs', 'tools/exampleKit/folder.mjs'])
      expect(affected([p]).exampleSlugs, p).toBe('all');
  });

  it('the Studio codec the bundles are written with is Studio and every example', () => {
    const codec = TOOL_SOURCES.filter((f: string) => f.startsWith('applications/'));
    expect(codec.length).toBeGreaterThan(0);
    for (const p of codec) {
      const r = affected([p]);
      expect(on(r), p).toEqual(['studio', 'examples']);
      expect(r.exampleSlugs).toBe('all');
    }
  });

  it('the examples Worker is its own area', () => {
    expect(on(affected(['tools/ci/examples-worker/worker.mjs']))).toEqual(['worker']);
  });

  it('prose, the PR template and generated output ship nothing', () => {
    const r = affected(['README.md', 'CHANGELOG.md', 'CLAUDE.md', 'examples/README.md', 'applications/README.md',
      '.github/pull_request_template.md', 'graphify-out/graph.json', '.gitignore']);
    expect(on(r)).toEqual([]);
    expect(r.any).toBe(false);
  });

  it('a path no rule names is the engine, so a new folder runs everything until someone decides otherwise', () => {
    expect(affected(['newthing/x.ts']).engine).toBe(true);
  });

  it('a prefab, its tools, its docs page or Studio\'s packer ships the prefabs', () => {
    expect(on(affected(['prefabs/first-person/Assets/Prefabs/First Person/FP Player.tpl']))).toEqual(['prefabs']);
    expect(on(affected(['tools/prefabs/pack.ts']))).toEqual(['prefabs']);
    expect(on(affected(['docs/prefabs/first-person.md']))).toEqual(['studio', 'prefabs']);
    expect(on(affected(['applications/studio/src/features/prefabs/pack.ts']))).toEqual(['studio', 'prefabs']);
  });

  it('takes Windows separators and a leading ./', () => {
    expect(on(affected(['applications\\creator\\src\\a.ts', './applications/creator/b.ts']))).toEqual(['creator']);
  });

  it('writes one GITHUB_OUTPUT line per area, then any and the example slugs', () => {
    expect(outputLines(affected(['examples/duskwell/a', 'examples/sandbox/b']))).toEqual([
      'engine=false', 'appkit=false', 'studio=false', 'creator=false', 'examples=true', 'companion=false', 'worker=false',
      'prefabs=false', 'any=true', 'example_slugs=duskwell sandbox',
    ]);
    expect(outputLines(everything()).at(-1)).toBe('example_slugs=all');
  });
});
