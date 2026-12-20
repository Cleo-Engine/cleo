// Writes the smoke applications tools/playerSmoke.mjs runs: one runnable desktop application folder per case, made the
// way Publish makes one (the prebuilt player's files for the application's parts, index.html with its preload links,
// game.bin from packGameBin, the desktop shell from app-kit/desktop/gameTemplates.js), around a tiny scene:
// a floor, a falling crate and a probe node whose script reports what ran to window.CLEO_SMOKE, plus a
// texture and a sound, to show the application read them from game.bin and kept none of their bytes.
//
// Run through vite-node with Studio's vitest config (its aliases): see playerSmoke.mjs.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
import path from 'node:path';
import { packGameBinV3, storeChunks } from '../../applications/studio/src/features/publish/pack';
import { playerFeaturesFor, playerFilesFor, withModulePreloads, type PlayerBuild } from '../../applications/studio/src/features/publish/playerManifest';
import { selectShaders } from '../../applications/studio/src/features/publish/shaderSelection';
import { collectPrograms } from '../../applications/studio/src/features/publish/collectProgramUsage';
import { programModules } from '../../src/graphics/render/programs';
import { FEATURES, FEATURE_PRESETS, enabledFeatures } from '../../src/modules/catalog';
import { featureApiNames } from 'cleo';
import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, fillGamePage } from '../../src/core/screens/cleoPage';

const ROOT = path.resolve(__dirname, '../..');
const PLAYER = path.join(ROOT, 'applications/studio/public/player');
const BRAND = path.join(ROOT, 'applications/studio/public/brand');
/** Who every smoke application is: its page's splash shows it, and the startup script reads it back. */
const GAME = { name: 'Smoke Game', version: '1.2.3' };
const require = createRequire(import.meta.url);
const templates = require(path.join(ROOT, 'applications/app-kit/desktop/gameTemplates.js'));

export interface SmokeCase {
  name: string;
  backend: 'cannon' | 'rapier' | 'jolt';
  worker: 'on' | 'off';
  /** Ship the program list publish writes (Only used shaders), so only its variants; else every variant. */
  programList: boolean;
  /** Keep the WebGL 2 shaders (WebGL 2 fallback). */
  webgl2: boolean;
  /**
   * The graphics API the application was published to run on (Options ▸ Project ▸ Published application ▸ Graphics
   * API), which the player must start the engine on. Absent: none written, as an application from before it had one.
   */
  graphics?: 'webgpu' | 'webgl2';
  /** A features preset the application is built with (Project ▸ Features): its left-out shaders are not shipped. */
  preset?: string;
  /**
   * Runs a startup script (Options ▸ Project ▸ Published application ▸ Splash and loading): it puts up a loading screen
   * of its own and plays one intro card, and the first scene must start only after the card.
   */
  startup?: boolean;
}

export const CASES: SmokeCase[] = [
  { name: 'cannon-worker', backend: 'cannon', worker: 'on', programList: true, webgl2: true, startup: true },
  { name: 'cannon-inline', backend: 'cannon', worker: 'off', programList: false, webgl2: true },
  { name: 'rapier-worker', backend: 'rapier', worker: 'on', programList: true, webgl2: true },
  { name: 'jolt-webgpu', backend: 'jolt', worker: 'on', programList: true, webgl2: false },
  // Published to run on a graphics API, its WebGL 2 shaders carried either way: it must start on that one.
  { name: 'jolt-chosen-webgpu', backend: 'jolt', worker: 'on', programList: true, webgl2: true, graphics: 'webgpu' },
  { name: 'rapier-chosen-webgl2', backend: 'rapier', worker: 'on', programList: true, webgl2: true, graphics: 'webgl2' },
  { name: 'cannon-2d-preset', backend: 'cannon', worker: 'on', programList: true, webgl2: true, preset: '2d' },
  { name: 'cannon-3d-preset', backend: 'cannon', worker: 'on', programList: true, webgl2: true, preset: '3d' },
];

const box = (w: number, h: number, d: number) => ({ type: 'box', width: w, height: h, depth: d, offset: [0, 0, 0], rotation: [0, 0, 0] });
const node = (extra: any) => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], ...extra });

/**
 * The probe: after 90 frames, what the engine ran on and where the crate is (it starts at y = 3, rests at 0.5).
 * An application asking for the physics worker waits for it (up to 900 frames): the worker can come up after the
 * first frames, which then step on the main thread.
 */
const probe = (wantWorker: boolean) => `function(__cleoImport, __cleoExports) {
  const cleo = __cleoImport('cleo');
  let frames = 0;
  let leaving = false;
  // The event system in the published player: a deferred event posted on the first frame must have reached
  // its listener by the report, delivered by the frame's own flush.
  const deferred = [];
  this.onUpdate = function () {
    if (frames === 0) {
      if (window.CLEO_SMOKE_STARTUP) window.CLEO_SMOKE_STARTUP.sceneAt = performance.now();
      cleo.Events.on('smoke:Later', (v) => deferred.push(v));
      cleo.Events.post('smoke:Later', 1);
    }
    if (leaving || ++frames < 90) return;
    const engine = cleo.CleoEngine.instance;
    const physics = engine.physics;
    if (${wantWorker} && physics.executor !== 'worker' && frames < 900) return;
    const crate = engine.scene.root.getChildByName('Crate')[0];
    const smoke = {
      frames,
      backend: physics.backend,
      fallback: physics.backendFallbackReason,
      executor: physics.executor,
      crateY: crate ? crate.worldPosition[1] : null,
      graphics: engine.renderer && engine.renderer.backend ? engine.renderer.backend : null,
      // What the startup script saw and its screen was told (STARTUP_SCRIPT), when the game has one.
      startup: window.CLEO_SMOKE_STARTUP ? JSON.parse(JSON.stringify(window.CLEO_SMOKE_STARTUP)) : null,
      // The texture and sound the game read from game.bin, and how it read it (gameSource.ts).
      texture: (() => { const t = cleo.TextureManager.Instance.getTexture("smoke-checker.png"); return t ? { width: t.width, height: t.height, released: t.released } : null; })(),
      pendingTextures: cleo.TextureManager.Instance.pendingLoads,
      sound: (() => { const s = cleo.AudioManager.Instance.getSound("smoke-tone.wav"); return s ? { kept: !!s.source } : null; })(),
      source: window.CLEO_GAME_SOURCE ? { ...window.CLEO_GAME_SOURCE } : null,
      // The optional features' nodes, each parsed by its feature's chunk, and what a script reading a
      // left-out feature's name gets.
      decals: engine.scene.decals.size,
      fogVolumes: engine.scene.volumetricFogs.size,
      absent: (() => { try { void cleo.DecalNode; return null; } catch (e) { return String(e && e.message); } })(),
      // The script decorators, from their own module, applied the way a published script's lowered class
      // applies them: 'ok', or what went wrong.
      decorators: (() => {
        try {
          const { onAction } = __cleoImport('cleo/decorators');
          const Probe = class { jump() {} };
          cleo.applyScriptDecorators(Probe, [[[onAction('Jump')], 'method', 'jump', 0]]);
          const m = cleo.scriptMembersOf(Probe);
          return m.length === 1 && m[0].kind === 'action' && m[0].action === 'Jump' ? 'ok' : JSON.stringify(m);
        } catch (e) { return String(e && e.message); }
      })(),
      // The event system: a method decorated with @eventDispatch sends its result at a node, which bubbles to
      // an ancestor's listener and then the channel's; and the deferred event posted on the first frame arrived.
      events: (() => {
        try {
          const { eventDispatch } = __cleoImport('cleo/decorators');
          const Probe = class { fire() { return 7; } };
          cleo.applyScriptDecorators(Probe, [[[eventDispatch('smoke:Shot', 'extra')], 'method', 'fire', 0]]);
          const parent = new cleo.Node('smokeParent'), child = new cleo.Node('smokeChild');
          parent.addChild(child);
          const heard = [];
          const offAt = parent.addEventListener('smoke:Shot', (v, x) => heard.push('parent ' + v + ' ' + x));
          const offOn = cleo.Events.on('smoke:Shot', (v) => heard.push('channel ' + v));
          const result = Probe.prototype.fire.call(child);
          offAt(); offOn();
          const ok = result === 7 && heard.join('|') === 'parent 7 extra|channel 7' && deferred.join() === '1';
          return ok ? 'ok' : JSON.stringify({ result, heard, deferred });
        } catch (e) { return String(e && e.message); }
      })(),
    };
    // Then leave this scene for an empty one, and report once it is collected (see SCENE_WATCH). This node
    // stays referenced on purpose, as a script callback never removed keeps its node: the scene must go anyway
    // (Scene.dispose cuts its node graph), keeping only this node.
    leaving = true;
    window.CLEO_SMOKE_KEEP = this;
    // First a save, through the desktop shell's bridge into a file (gamePreload.js, gameSaves.js). \`before\` is
    // what the slots were when this game started: a case after the first finds the save an earlier game wrote.
    const saves = cleo.SaveGame;
    (async () => {
      try {
        const before = (await saves.list()).map(s => s.slot);
        saves.set('smokeRun', Date.now());
        const info = await saves.save('smoke', { label: 'Smoke' });
        const listed = (await saves.list()).map(s => s.slot);
        smoke.saves = { bridge: !!window.cleoSaves, before, slot: info.slot, size: info.size, listed };
      } catch (e) { smoke.saves = { error: String((e && e.message) || e) }; }
      window.CLEO_SMOKE_WATCH(new WeakRef(engine.scene), smoke, cleo.App.loadScene('Second'));
    })();
  };
}`;

/**
 * The startup script, as Publish writes a script module: it runs before anything has loaded, reads the application's
 * name and version, puts up a loading screen of its own (recording what the engine tells it) and plays one intro card.
 */
const STARTUP_SCRIPT = `function(__cleoImport, __cleoExports) {
  const cleo = __cleoImport('cleo');
  const report = { ranAt: performance.now(), identity: cleo.gameIdentity(), opened: [], updates: 0, backwards: 0, last: 0, closed: false, sceneAt: null };
  window.CLEO_SMOKE_STARTUP = report;
  cleo.LoadingScreen.use(function (container, info) {
    report.opened.push(info.kind + ':' + info.game.name + ' (' + info.game.version + ')');
    container.style.background = '#102030';
    return {
      update: function (fraction) { report.updates++; if (fraction < report.last) report.backwards++; report.last = fraction; },
      close: function () { report.closed = true; },
    };
  });
  cleo.Splash.atStart([{ text: 'Smoke card', seconds: 1, fade: 0.1 }]);
}`;

/**
 * Watches the scene the probe left: once collected, nothing may still hold it (a closure the UI made, a
 * React fiber, an engine list), or every mesh of a level stays in memory after the application moves on. Top-level in
 * game.scripts.js, not inside the probe: a closure made in a node script keeps that script's `cleo` import,
 * which keeps its node (and so the scene) alive. A frame at a time for up to two seconds, since the switch
 * itself holds the old scene for a few frames. `sceneFreed` is null when the page cannot collect on demand.
 */
const SCENE_WATCH = `window.CLEO_SMOKE_WATCH = function (left, smoke, loading) {
  // deref() only here, never in the async function below: a suspended async function keeps its temporaries,
  // and one holding deref()'s result would keep the scene alive across every await.
  const stillThere = () => left.deref() !== undefined;
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
  loading.then(async () => {
    let waited = 0;
    if (typeof gc === 'function') while (waited < 120 && stillThere()) { await nextFrame(); gc(); waited++; }
    smoke.sceneFreed = typeof gc === 'function' ? !stillThere() : null;
    smoke.sceneFreedFrames = waited;
    window.CLEO_SMOKE = smoke;
  }, e => { smoke.sceneFreed = 'loadScene failed: ' + (e && e.message); window.CLEO_SMOKE = smoke; });
};`;

/** A PNG of `w` x `h` RGBA pixels, built by hand (signature, IHDR, IDAT, IEND). */
function png(w: number, h: number): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (bytes: Uint8Array) => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(Buffer.from(type, 'ascii'), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, w);
  new DataView(ihdr.buffer).setUint32(4, h);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace
  const rows = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set((x + y) % 2 ? [255, 255, 255, 255] : [200, 30, 30, 255], y * (1 + w * 4) + 1 + x * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array(0))]);
}

/** A tenth of a second of an 8-bit mono 8 kHz tone, as a WAV file. */
function wav(): Uint8Array {
  const samples = 800;
  const out = new Uint8Array(44 + samples);
  const v = new DataView(out.buffer);
  out.set(Buffer.from('RIFF'), 0); v.setUint32(4, 36 + samples, true); out.set(Buffer.from('WAVEfmt '), 8);
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  out.set(Buffer.from('data'), 36); v.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) out[44 + i] = 128 + Math.round(60 * Math.sin(i / 4));
  return out;
}

function gameData(c: SmokeCase, enabled: ReadonlySet<string>) {
  return {
    textureBytes: [{ id: 'smoke-checker.png', bytes: png(2, 2), mime: 'image/png', config: {} }],
    soundBytes: [{ id: 'smoke-tone.wav', bytes: wav(), mime: 'audio/wav', settings: { preload: true } }],
    // What the main scene needs loaded with it (layout version 3), as a publish lists it: the player loads these with
    // the scene and lets them go when a scene that needs none of them takes its place.
    deps: { boot: {}, scenes: { main: { textures: ['smoke-checker.png'], sounds: ['smoke-tone.wav'] } } },
    version: 2,
    entry: 'main',
    scenes: {
      main: {
        name: 'Main',
        scene: node({
          name: 'root', type: 'node', id: 'root',
          children: [
            node({ type: 'collider', name: 'Floor', id: 'floor', position: [0, -0.5, 0], collider: { mass: 0, shapes: [box(20, 1, 20)] } }),
            node({ type: 'collider', name: 'Crate', id: 'crate', position: [0, 3, 0], collider: { mass: 1, shapes: [box(1, 1, 1)] } }),
            node({ type: 'node', name: 'Probe', id: 'probe' }),
            // As Publish strips them, only those of the features the application is built with.
            ...(enabled.has('decals') ? [node({ type: 'decal', name: 'Scorch', id: 'scorch' })] : []),
            ...(enabled.has('volumetricFog') ? [node({ type: 'volumetricFog', name: 'Mist', id: 'mist' })] : []),
          ],
        }),
      },
      // Where the probe goes once it has reported, to show the scene it left is freed.
      second: { name: 'Second', scene: node({ name: 'root', type: 'node', id: 'root-second', children: [node({ type: 'node', name: 'Empty', id: 'empty' })] }) },
    },
    config: {
      graphics: { clearColor: [0.1, 0.1, 0.12, 1], ...(c.webgl2 ? {} : { webgl2: false }), ...(c.graphics ? { backend: c.graphics } : {}) } as Record<string, any>,
      render: { exposure: 1 },
      physics: { gravity: [0, -9.81, 0], backend: c.backend, worker: c.worker },
    },
  };
}

/** Write every case's application folder under `out`; returns each folder with the player files and bytes it ships. */
export async function writeSmokeGames(out: string) {
  const build: PlayerBuild = JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8'));
  const indexHtml = readFileSync(path.join(PLAYER, 'index.html'), 'utf8');
  const library = JSON.parse(readFileSync(path.join(PLAYER, build.shaders!.file), 'utf8')).modules;
  rmSync(out, { recursive: true, force: true });
  return Promise.all(CASES.map(async c => {
    const dir = path.join(out, c.name);
    mkdirSync(dir, { recursive: true });
    const enabled = enabledFeatures(FEATURE_PRESETS.find(p => p.id === c.preset)?.disabled ?? []);
    const data: any = gameData(c, enabled);
    // What Publish does (buildMultiSceneGameData, publishClient): the program list, then the shaders for it.
    if (c.programList) data.config.graphics.programs = collectPrograms(data, data.config.render);
    if (c.startup) data.startupScript = '/Boot/Smoke';
    // What buildMultiSceneGameData and publishClient do with the features the application is built without.
    data.config.features = [...enabled].sort();
    const absentApi: Record<string, string> = {};
    for (const f of FEATURES) if (!enabled.has(f.id)) for (const name of featureApiNames(f.id)) absentApi[name] = f.label;
    if (Object.keys(absentApi).length) data.config.absentApi = absentApi;
    const leaveOut = new Set(FEATURES.filter(f => !enabled.has(f.id)).flatMap(f => f.shaderModules ?? []));
    data.shaderLibrary = selectShaders(library, {
      programs: data.config.graphics.programs, programModules: programModules(), webgl2: c.webgl2, leaveOut,
    });
    const parts = playerFeaturesFor(data.config, build);
    const files = playerFilesFor(build, parts);
    let bytes = 0;
    for (const f of files) {
      const text = readFileSync(path.join(PLAYER, f));
      bytes += text.byteLength;
      mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      writeFileSync(path.join(dir, f), text);
    }
    // The page as Publish writes it: the application's splash in it, and Cleo's logo beside it.
    writeFileSync(path.join(dir, 'index.html'), fillGamePage(withModulePreloads(indexHtml, build, files), GAME));
    mkdirSync(path.join(dir, 'cleo'), { recursive: true });
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logo), readFileSync(path.join(BRAND, 'logo.png')));
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logoPixels), readFileSync(path.join(BRAND, 'logo-pixel.png')));
    writeFileSync(path.join(dir, CLEO_BRAND_FONT.font), readFileSync(path.join(BRAND, 'outfit.ttf')));
    writeFileSync(path.join(dir, CLEO_BRAND_FONT.license), readFileSync(path.join(BRAND, 'outfit-OFL.txt')));
    // Packed as a publish packs it (layout version 3), into small packs so a read crosses from one into the next.
    const packed = await packGameBinV3(data, storeChunks, { maxPack: 64 * 1024 });
    const bin = Buffer.from(packed.buffer);
    bytes += bin.byteLength;
    writeFileSync(path.join(dir, 'game.bin'), bin);
    for (const p of packed.packs) {
      mkdirSync(path.dirname(path.join(dir, p.file)), { recursive: true });
      writeFileSync(path.join(dir, p.file), p.bytes);
      bytes += p.bytes.byteLength;
    }
    writeFileSync(path.join(dir, 'game.scripts.js'),
      `window.CLEO_GAME_SCRIPTS = {};\nwindow.CLEO_GAME_MODULES = {};\n${SCENE_WATCH}\nwindow.CLEO_GAME_SCRIPTS['probe'] = ${probe(c.worker === 'on')};\n`
      + (c.startup ? `window.CLEO_GAME_MODULES['/Boot/Smoke'] = ${STARTUP_SCRIPT};\n` : ''));
    // The shell Publish writes. The harness passes --user-data-dir, which wins over the data folder, so every case
    // shares one profile (and its shader cache) and its saves land in <profile>/saves.
    templates.writeDesktopShell(dir, { window: { title: `smoke ${c.name}`, width: 640, height: 360 }, savesFolder: 'Cleo Smoke' });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: `cleo-smoke-${c.name}`, version: '0.0.0', main: 'main.js' }));
    return { ...c, dir, files: files.length, bytes, decals: enabled.has('decals'), fog: enabled.has('volumetricFog'),
             parts: parts.filter(id => !id.startsWith('physics-')) };
  }));
}

// vite-node runs this file as the script.
const out = process.argv[2];
if (out) writeFileSync(path.join(out, '..', 'smoke-cases.json'), JSON.stringify(await writeSmokeGames(out), null, 2));
