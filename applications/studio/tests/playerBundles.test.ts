import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { FEATURES } from 'cleo';
import { FEATURE_LOADERS } from 'cleo/modules/loaders';
import { playerFeaturesFor, playerFilesFor, isSafePlayerPath, withModulePreloads, type PlayerBuild } from '../src/features/publish/playerManifest';

// The published player is one ES-module build split into chunks (vite.player.config.ts): app.js, the physics
// worker's physics-worker.js, and chunks/. build.json says which files every application ships and which belong to
// each optional part (the Rapier and Jolt backends); build.report.json lists the modules in each chunk, for
// these checks. public/player/ is git-ignored and written by `npm run build:player`, so a checkout that has not
// built it skips the bundle half.

const PLAYER = path.resolve(__dirname, '../public/player');
const built = existsSync(path.join(PLAYER, 'build.json')) && existsSync(path.join(PLAYER, 'build.report.json'));

interface ReportChunk { bytes: number; isEntry: boolean; isDynamicEntry: boolean; facade: string | null; imports: string[]; dynamicImports: string[]; modules: string[] }

const BACKEND_PACKAGES = { 'physics-rapier': 'node_modules/@dimforge/rapier3d-compat/', 'physics-jolt': 'node_modules/jolt-physics/' } as const;

/** Each optional feature with code of its own (src/modules/loaders.ts), and modules only it may bring. */
const FEATURE_ROOTS: Record<string, string[]> = {
  sequencer: ['src/core/scene/nodes/sequenceNode.ts'],
  water: ['src/core/scene/nodes/waterVolumeNode.ts'],
  cloth: ['src/core/scene/nodes/clothNode.ts', 'src/physics/cloth/skinnedCloth.ts'],
  decals: ['src/core/scene/nodes/decalNode.ts', 'src/graphics/render/decals.ts'],
  fluids: ['src/core/scene/nodes/fluidVolumeNode.ts', 'src/graphics/render/fluids.ts'],
  volumetricClouds: ['src/core/scene/nodes/volumetricCloudsNode.ts', 'src/graphics/render/clouds.ts'],
  gi: ['src/core/scene/nodes/giVolumeNode.ts', 'src/graphics/render/gi/giSystem.ts'],
  volumetricFog: ['src/core/scene/nodes/volumetricFogNode.ts', 'src/graphics/render/volumetricFog.ts'],
  world2d: ['src/core/scene/nodes/tilemapNode.ts', 'src/graphics/tilemap/tilemap.ts', 'src/graphics/tilemap/tileMesh.ts'],
  physics2d: ['src/physics2d/world2d.ts', 'src/core/scene/nodes/characterBody2DNode.ts'],
  particles: ['src/graphics/particles/particleRenderer.ts', 'src/graphics/render/particlePasses.ts', 'src/particles/particleRuntime.ts'],
  weather: ['src/core/scene/nodes/weatherNode.ts', 'src/core/scene/precipitationRig.ts'],
  ribbons: ['src/core/scene/nodes/lineNode.ts', 'src/core/scene/nodes/trailNode.ts', 'src/core/scene/nodes/drawnShape2DNode.ts', 'src/graphics/render/ribbons.ts'],
  landscape: ['src/core/scene/nodes/landscapeNode.ts', 'src/terrain/terrain.ts'],
  // The foliage renderer, which a landscape's plants draw through too (Landscape depends on it).
  instancing: ['src/core/scene/nodes/instancedModelNode.ts', 'src/terrain/foliage.ts', 'src/graphics/render/foliage.ts'],
  ui: ['src/core/scene/nodes/ui/uiNode.ts', 'src/core/scene/nodes/ui/uiWidgets.ts', 'src/core/uiLayout.ts'],
  ai: ['src/core/scene/nodes/navMeshNode.ts', 'src/ai/navMesh.ts', 'src/ai/perception.ts', 'src/ai/goals.ts'],
  vehicles: ['src/core/scene/nodes/vehicleNode.ts', 'src/core/scene/nodes/wheelNode.ts', 'src/physics/vehicle.ts'],
  joints: ['src/core/scene/nodes/jointNode.ts'],
  // Live data: the hub, its transports and the MQTT link; only the seams (src/core/data/dataConfig.ts) are core.
  data: ['src/core/scene/nodes/dataBindingNode.ts', 'src/data/hub.ts', 'src/data/transports.ts', 'src/data/mqtt.ts'],
  elements: ['src/core/scene/nodes/elementModelNode.ts', 'src/elements/elementData.ts'],
  pointClouds: ['src/core/scene/nodes/pointCloudNode.ts', 'src/graphics/render/pointClouds.ts', 'src/pointClouds/streamer.ts', 'src/pointClouds/lod.ts'],
  // The sort itself (src/splats/sort.ts) is the splat sort worker's entry, so it ships with every application: a few
  // hundred bytes.
  splats: ['src/core/scene/nodes/splatNode.ts', 'src/graphics/render/splats.ts', 'src/splats/stream.ts', 'src/splats/sorter.ts'],
  volumeScans: ['src/core/scene/nodes/volumeScanNode.ts', 'src/graphics/render/volumeScans.ts', 'src/volumeScans/stream.ts', 'src/volumeScans/pick.ts'],
  mapTiles: ['src/core/scene/nodes/mapTilesNode.ts', 'src/graphics/render/mapTiles.ts', 'src/mapTiles/content.ts', 'src/mapTiles/loader.ts'],
  // The players and the cutscene, and the mixer route a video's sound takes; only where a video plays from
  // (src/core/assets/videoSources.ts, a leaf the renderer reads too) is core.
  video: ['src/core/scene/nodes/videoNode.ts', 'src/core/scene/nodes/ui/uiVideo.ts', 'src/video/playback.ts', 'src/video/cutscene.ts', 'src/audio/mediaAudio.ts'],
};

describe.skipIf(!built)('the published player build', () => {
  const build: PlayerBuild = built ? JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8')) : null as any;
  const report: Record<string, ReportChunk> = built ? JSON.parse(readFileSync(path.join(PLAYER, 'build.report.json'), 'utf8')) : {};
  const modulesOf = (files: string[]) => files.flatMap(f => report[f]?.modules ?? []);
  /** The chunks a file loads up front: itself and its static imports, transitively. */
  const staticClosure = (file: string) => {
    const seen = new Set<string>();
    const visit = (f: string) => { if (seen.has(f)) return; seen.add(f); for (const i of report[f]?.imports ?? []) visit(i); };
    visit(file);
    return [...seen];
  };

  it('lists files that exist, all of them plain module paths', () => {
    const files = [...build.core, ...Object.values(build.features).flatMap(f => f.files)];
    for (const f of files) {
      expect(existsSync(path.join(PLAYER, f)), f).toBe(true);
      expect(isSafePlayerPath(f), f).toBe(true);
    }
    expect(build.core).toContain(build.entry);
    expect(build.core).toContain(build.worker);
  });

  it('keeps React and the UI layer in the UI host part, out of the core', () => {
    const core = new Set(modulesOf(build.core));
    const host = new Set(modulesOf(build.features['ui-host']?.files ?? []));
    for (const root of ['node_modules/react-dom/', 'node_modules/react/', 'applications/studio/src/features/ui/UILayer.tsx']) {
      expect([...core].filter(m => m.includes(root)), `${root} is in the core`).toEqual([]);
      expect([...host].some(m => m.includes(root)), `${root} is not in the UI host`).toBe(true);
    }
  });

  it('keeps yuka in the AI part, out of the core', () => {
    expect(modulesOf(build.core).filter(m => m.includes('node_modules/yuka/'))).toEqual([]);
    expect(modulesOf(build.features.ai?.files ?? []).some(m => m.includes('node_modules/yuka/'))).toBe(true);
  });

  it('keeps every physics backend out of the core', () => {
    const core = modulesOf(build.core);
    for (const pkg of Object.values(BACKEND_PACKAGES))
      expect(core.filter(m => m.includes(pkg)), pkg).toEqual([]);
  });

  it('carries none of Studio tools: the full engine barrel, the model importers, the script compiler', () => {
    // The remote content worker reads the glTF files a Model node loads from a URL: the glTF reader is in it, and only
    // there (vite.player.config.ts lets that entry alone carry it).
    const worker = report['remote-content-worker.js']?.modules ?? [];
    expect(worker.some(m => m.includes('src/graphics/utils/gltfLoader.ts'))).toBe(true);
    const all = Object.entries(report).filter(([file]) => file !== 'remote-content-worker.js').flatMap(([, c]) => c.modules);
    for (const tool of [
      'src/cleo.ts', 'src/graphics/loader.ts', 'src/graphics/utils/assimpjs.js', 'src/graphics/utils/gltfLoader.ts',
      'src/sequencer/movie/', 'src/core/scripting/sucraseTranspiler.ts', 'node_modules/sucrase/',
    ]) expect(all.filter(m => m.includes(tool)), tool).toEqual([]);
    // Of meshoptimizer, only the decoder a compressed data.bin's meshes need (player/chunkDecode.ts).
    expect(all.filter(m => m.includes('node_modules/meshoptimizer/') && !m.endsWith('meshopt_decoder.mjs'))).toEqual([]);
    // Nor the inspector's declarations of the engine's nodes (src/properties): only their registry, which the
    // Sequencer's keyable list reads, and which an application leaves empty.
    expect(all.filter(m => m.includes('src/properties/') && !m.endsWith('src/properties/declare.ts'))).toEqual([]);
    // The runtime barrel is what the player's `cleo` resolves to.
    expect(all).toContain('src/cleoCore.ts');
  });

  it('keeps its shaders in the library beside it, not in its modules', () => {
    // Shader text in the chunks would be the whole engine's again: a handle per import is all they hold.
    // (Custom materials assemble GLSL from templates in customShaders.ts, and the WebGPU device blits with a
    // WGSL program of its own; those stay.)
    const library = JSON.parse(readFileSync(path.join(PLAYER, build.shaders!.file), 'utf8')).modules;
    const samples = ['wgsl/pbr.wgsl', 'wgsl/deferredLighting.wgsl', 'wgsl/particleSim.wgsl']
      .flatMap(id => [library[id].base.wgsl, library[id].base.fragment ?? ''])
      .map((text: string) => text.slice(text.length / 2, text.length / 2 + 300)).filter(Boolean);
    for (const f of Object.keys(report)) {
      const code = readFileSync(path.join(PLAYER, f), 'utf8');
      for (const sample of samples) expect(code.includes(JSON.stringify(sample).slice(1, -1)), `${f} carries shader text`).toBe(false);
    }
    // All the engine's code, with no shader text: the boot chunk alone was 19 MB with it. The ceiling is about shader
    // text, not a budget the code grows against: 4 MB was crossed by the animator's motion matching (2026-12-14), 4.25 MB
    // by content read from a URL (2026-12-16), 4.5 MB by loading each scene's assets with it from pack files (2026-12-20).
    // Nor the remote content worker, started only by a node that reads a capture or model file from a URL: it carries
    // the scan builders and the LAZ decompressor's WebAssembly inline.
    const remoteWorker = report['remote-content-worker.js']?.bytes ?? 0;
    // Nor the IFC reader that worker loads for an Element Model bound to an IFC file (its own part, 'ifc-reader': web-ifc
    // and its WebAssembly inline), past what it shares with the elements feature.
    const shared = new Set(build.features['elements']?.files ?? []);
    const ifcReader = (build.features['ifc-reader']?.files ?? []).filter(f => !shared.has(f)).reduce((sum, f) => sum + (report[f]?.bytes ?? 0), 0);
    // Nor the KTX2 transcoder (its own part, 'ktx2-transcoder': the Basis transcoder and its WebAssembly inline).
    const ktx2Transcoder = build.features['ktx2-transcoder']?.bytes ?? 0;
    const codeBytes = Object.values(report).reduce((sum, c) => sum + c.bytes, 0) - build.features['physics-rapier'].bytes - build.features['physics-jolt'].bytes
      - remoteWorker - ifcReader - ktx2Transcoder;
    expect(codeBytes).toBeLessThan(4.75e6);
    expect(Object.keys(library).length).toBeGreaterThan(100);
    expect(Object.keys(build.shaders!.modules).sort()).toEqual(Object.keys(library).sort());
    expect(library['wgsl/pbr.wgsl'].variants.pcf.wgsl).toMatch(/@fragment/);
  });

  it('keeps each optional feature out of the core, in a part of its own', () => {
    const core = new Set(modulesOf(build.core));
    for (const [id, roots] of Object.entries(FEATURE_ROOTS)) {
      expect(build.features[id], `no "${id}" part`).toBeDefined();
      const part = new Set(modulesOf(build.features[id].files));
      for (const root of [`src/modules/${id}/index.ts`, ...roots]) {
        expect(core.has(root), `${root} is in the core`).toBe(false);
        expect(part.has(root), `${root} is not in the ${id} part`).toBe(true);
      }
    }
  });

  it('gives each feature part only the parts its feature depends on', () => {
    for (const id of Object.keys(FEATURE_ROOTS)) {
      const allowed = new Set(FEATURES.find(f => f.id === id)?.dependsOn ?? []);
      for (const dep of build.features[id].deps) expect(allowed.has(dep), `${id} loads ${dep}`).toBe(true);
    }
  });

  it('carries each backend once, in its own part, for the page and the worker alike', () => {
    for (const [feature, pkg] of Object.entries(BACKEND_PACKAGES)) {
      expect(modulesOf(build.features[feature].files).some(m => m.includes(pkg)), feature).toBe(true);
      const holders = Object.entries(report).filter(([, c]) => c.modules.some(m => m.includes(pkg))).map(([f]) => f);
      expect(holders, `${pkg} is in more than one chunk`).toHaveLength(1);
    }
  });

  it('starts the physics worker without the renderer, React or howler', () => {
    const worker = modulesOf(staticClosure(build.worker));
    expect(worker.some(m => m.includes('src/physics/worker/physicsWorker'))).toBe(true);
    for (const banned of ['src/graphics/renderer.ts', 'node_modules/react/', 'node_modules/react-dom/', 'node_modules/howler/'])
      expect(worker.filter(m => m.includes(banned)), banned).toEqual([]);
  });

  it('emits no stylesheet and nothing outside the listed files', () => {
    const listed = new Set([...build.core, ...Object.values(build.features).flatMap(f => f.files)]);
    for (const f of Object.keys(report)) expect(listed.has(f), `${f} is in no part`).toBe(true);
    expect(existsSync(path.join(PLAYER, 'assets'))).toBe(false);
  });
});

describe('choosing the player files a game ships', () => {
  const build: PlayerBuild = {
    contract: 0, builtAt: '', entry: 'app.js', worker: 'physics-worker.js',
    core: ['app.js', 'physics-worker.js', 'chunks/shared-1.js'], coreBytes: 0,
    features: {
      'physics-rapier': { files: ['chunks/rapier-2.js'], bytes: 0, deps: [] },
      'physics-jolt': { files: ['chunks/jolt-3.js', 'chunks/helper-4.js'], bytes: 0, deps: [] },
      'needs-jolt': { files: ['chunks/helper-4.js', 'chunks/extra-5.js'], bytes: 0, deps: ['physics-jolt'] },
    },
  };

  it('picks the part for the physics backend the game was made with', () => {
    expect(playerFeaturesFor({ physics: { backend: 'rapier' } })).toEqual(['physics-rapier']);
    expect(playerFeaturesFor({ physics: { backend: 'jolt' } })).toEqual(['physics-jolt']);
    expect(playerFeaturesFor({ physics: { backend: 'cannon' } })).toEqual([]);
    // Naming none, or one there is no such backend as, runs on the default: Jolt.
    expect(playerFeaturesFor(undefined)).toEqual(['physics-jolt']);
    expect(playerFeaturesFor({ physics: { backend: 'havok' } })).toEqual(['physics-jolt']);
  });

  it('adds the parts of the features the game was built with that have code in this player', () => {
    // `ssr` has no code of its own (shaders and settings only), so no part; `decals` is not in this build.
    const withFeatures = { ...build, features: { ...build.features, sequencer: { files: ['chunks/sequencer-6.js'], bytes: 0, deps: [] } } };
    expect(playerFeaturesFor({ physics: { backend: 'jolt' }, features: ['sequencer', 'ssr', 'decals'] }, withFeatures))
      .toEqual(['physics-jolt', 'sequencer']);
    // Without the build to check against, only the backend.
    expect(playerFeaturesFor({ physics: { backend: 'cannon' }, features: ['sequencer'] })).toEqual([]);
    // UI brings the UI layer that draws it.
    const withHost = { ...build, features: { ...build.features, ui: { files: ['chunks/ui-7.js'], bytes: 0, deps: [] }, 'ui-host': { files: ['chunks/ui-host-8.js'], bytes: 0, deps: [] } } };
    expect(playerFeaturesFor({ physics: { backend: 'cannon' }, features: ['ui'] }, withHost)).toEqual(['ui', 'ui-host']);
  });

  it('names a part for every feature the engine can load as a chunk', () => {
    expect(Object.keys(FEATURE_LOADERS).sort()).toEqual(Object.keys(FEATURE_ROOTS).sort());
    for (const id of Object.keys(FEATURE_LOADERS)) expect(FEATURES.some(f => f.id === id), id).toBe(true);
  });

  it('ships the core and each part with what it loads, once each', () => {
    expect(playerFilesFor(build, [])).toEqual(build.core);
    expect(playerFilesFor(build, ['physics-rapier'])).toEqual([...build.core, 'chunks/rapier-2.js']);
    expect(playerFilesFor(build, ['needs-jolt']).sort()).toEqual([...build.core, 'chunks/extra-5.js', 'chunks/helper-4.js', 'chunks/jolt-3.js'].sort());
  });

  it('refuses a part the player does not have', () => {
    expect(() => playerFilesFor(build, ['physics-havok'])).toThrow(/no "physics-havok" part/);
  });

  it('preloads every module but the two entries', () => {
    const html = withModulePreloads('<head><!--CLEO_PRELOADS--></head>', build, playerFilesFor(build, ['physics-rapier']));
    expect(html).toContain('<link rel="modulepreload" href="chunks/shared-1.js">');
    expect(html).toContain('<link rel="modulepreload" href="chunks/rapier-2.js">');
    expect(html).not.toContain('href="app.js"');
    expect(html).not.toContain('href="physics-worker.js"');
  });

  it('ships the IFC reader with the CAD & BIM feature, and never preloads it', () => {
    const real: PlayerBuild = JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8'))
    const parts = playerFeaturesFor({ features: ['elements'] }, real)
    expect(parts).toContain('ifc-reader')
    const files = playerFilesFor(real, parts)
    const html = withModulePreloads('<head><!--CLEO_PRELOADS--></head>', real, files)
    const own = real.features['ifc-reader'].files.filter(f => !real.features['elements'].files.includes(f))
    expect(own.length).toBeGreaterThan(0)
    for (const f of own) { expect(files).toContain(f); expect(html).not.toContain(`href="${f}"`) }
    for (const f of real.features['elements'].files) expect(html).toContain(`href="${f}"`)
  });

  it('ships the KTX2 transcoder only with textures encoded for the GPU, and preloads it', () => {
    const real: PlayerBuild = JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8'))
    expect(playerFeaturesFor({}, real)).not.toContain('ktx2-transcoder')
    const parts = playerFeaturesFor({}, real, { ktx2: true })
    expect(parts).toContain('ktx2-transcoder')
    const files = playerFilesFor(real, parts)
    const html = withModulePreloads('<head><!--CLEO_PRELOADS--></head>', real, files)
    // The boot waits on it, so it is fetched with the core rather than after.
    for (const f of real.features['ktx2-transcoder'].files) { expect(files).toContain(f); expect(html).toContain(`href="${f}"`) }
    expect(real.core.some(f => real.features['ktx2-transcoder'].files.includes(f))).toBe(false)
  });

  it('accepts only plain relative module paths', () => {
    expect(isSafePlayerPath('app.js')).toBe(true);
    expect(isSafePlayerPath('chunks/jolt-physics.wasm-compat-B-Q70r9y.js')).toBe(true);
    for (const bad of ['../app.js', 'chunks/../../x.js', '/abs.js', 'C:/x.js', 'chunks\\x.js', '.hidden.js', 'chunks/x.json', 'x.js\n'])
      expect(isSafePlayerPath(bad), bad).toBe(false);
  });
});
