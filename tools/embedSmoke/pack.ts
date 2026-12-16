// Writes the game and the page tools/embedSmoke.mjs serves: a tiny web game published with embedding on (the way
// Publish writes one: the prebuilt player's files for its parts, cleo-embed.js beside them, index.html with its
// preload links, game.bin from packGameBin), and a page that embeds it from another origin, drives it through
// cleo-embed.js and writes what happened to window.EMBED_RESULT.
//
// Run through vite-node with Studio's vitest config (its aliases): see embedSmoke.mjs.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { packGameBin } from '../../applications/studio/src/features/publish/pack';
import { playerFeaturesFor, playerFilesFor, withModulePreloads, type PlayerBuild } from '../../applications/studio/src/features/publish/playerManifest';
import { selectShaders } from '../../applications/studio/src/features/publish/shaderSelection';
import { programModules } from '../../src/graphics/render/programs';
import { enabledFeatures } from '../../src/modules/catalog';
import { Geometry } from '../../src/core/geometry';
import { Material } from '../../src/graphics/material';
import { serializeGeometry } from '../../src/graphics/model';
import { encodeRanges } from '../../src/elements/elementData';
import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, fillGamePage } from '../../src/core/screens/cleoPage';

const ROOT = path.resolve(__dirname, '../..');
const PLAYER = path.join(ROOT, 'applications/studio/public/player');
const BRAND = path.join(ROOT, 'applications/studio/public/brand');

const node = (extra: any) => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], ...extra });

/** Two parts, A and B, each a 1 x 1 quad facing +Z, on either side of the box: one batch, one range each. */
function plant() {
    const quad = (x0: number) => [x0, 0, 0.6, x0 + 1, 0, 0.6, x0 + 1, 1, 0.6, x0, 1, 0.6];
    const positions = new Float32Array([...quad(-1.6), ...quad(0.6)]);
    const normals = new Float32Array(24).map((_, i) => (i % 3 === 2 ? 1 : 0));
    const indices = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    return node({
        type: 'elementModel', name: 'Plant', id: 'plant',
        elementModel: {
            models: [{ geometry: { positions, normals, texCoords: new Float32Array(16), indices }, material: Material.PBR({ baseColor: [0.6, 0.6, 0.6], roughness: 0.9 }).serialize() }],
            ranges: [encodeRanges(new Uint32Array([0, 0, 6, 1, 6, 6]))],
            origin: [0, 0, 0],
            elements: { globalIds: ['A', 'B'], names: ['Part A', 'Part B'], types: ['IfcWall', 'IfcPump'], storey: [0, 0], storeys: ['Ground'], properties: [null, { Pset_Pump: { Tag: 'P-1' } }] },
        },
    });
}

/** The game's one script: it answers the page's Ping with a Pong, on the page channel. */
const RELAY = `function(__cleoImport, __cleoExports) {
  const cleo = __cleoImport('cleo');
  this.onStart = function () {
    cleo.Events.on('page:Ping', function (payload) { cleo.Events.emit('page:Pong', { got: payload, from: 'relay' }); });
  };
}`;

/** The page: embeds the game from another origin, drives it, and reports each step. */
function hostPage(gameUrl: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Embed smoke</title>
<style>html,body{margin:0;background:#222}#game{width:640px;height:360px}</style></head>
<body><div id="game"></div>
<script type="module">
  const result = { steps: {} };
  const step = (name, value) => { result.steps[name] = value; };
  try {
    const { CleoPlayer } = await import('${gameUrl}cleo-embed.js');
    const player = await CleoPlayer.mount(document.getElementById('game'), { src: '${gameUrl}index.html', timeoutMs: 150000 });
    step('ready', { scenes: player.info.scenes, scene: player.info.scene, contract: player.info.contract });
    step('find', await player.find({ group: 'boxes' }));
    await player.set('Box', 'position', [0, 0.5, 0]);
    step('get', await player.get('Box', 'position', 'name'));
    step('camera', await player.camera.set({ position: [0, 1.5, 5], target: [0, 0.5, 0] }));
    await new Promise(r => setTimeout(r, 300));
    // The middle of the frame, where the box now is.
    step('pick', await player.pick(320, 180));
    step('pickMiss', await player.pick(5, 5));
    const pong = new Promise(resolve => player.on('Pong', resolve));
    await player.emit('Ping', { n: 7 });
    step('pong', await Promise.race([pong, new Promise(r => setTimeout(() => r('no answer'), 5000))]));
    const shot = await player.capture({ maxSize: 256, format: 'png' });
    step('capture', { width: shot.width, height: shot.height, bytes: shot.data.length });
    try { await player.get('Nowhere', 'name'); step('refusal', 'none'); } catch (e) { step('refusal', String(e.message)); }
    await player.setVisible('Box', false);
    step('hidden', await player.pick(320, 180));
    // Live data: the page feeds a source, and the Data Binding under the box moves it.
    await player.data.push('Feed', [{ id: 'box', pos: [0, 2, 0] }]);
    await new Promise(r => setTimeout(r, 300));
    step('data', await player.get('Box', 'position'));

    // An Element Model: find its parts, pick one, colour it and see the colour drawn, then hide it.
    step('elements', await player.elements.find('Plant'));
    let at = null;
    for (let x = 330; x < 470 && !at; x += 6) {
      const hit = await player.pick(x, 200);
      if (hit && hit.element && hit.element.globalId === 'B') at = { x, hit };
    }
    step('elementPick', at && { x: at.x, node: at.hit.node.name, element: at.hit.element });
    const pixel = async () => {
      const shot = await player.capture({ maxSize: 640, format: 'png' });
      const img = new Image();
      img.src = 'data:image/png;base64,' + shot.data;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const k = img.width / 640;
      return Array.from(ctx.getImageData(Math.round(at.x * k), Math.round(200 * k), 1, 1).data);
    };
    if (at) {
      const before = await pixel();
      await player.elements.color('Plant', ['B'], [0, 1, 0]);
      await new Promise(r => setTimeout(r, 300));
      const after = await pixel();
      step('elementColor', { before, after });
      await player.elements.setVisible('Plant', ['B'], false);
      await new Promise(r => setTimeout(r, 300));
      const hidden = await player.pick(at.x, 200);
      step('elementHidden', hidden && hidden.element ? hidden.element.globalId : null);
    }
    result.ok = true;
  } catch (e) {
    result.error = String(e && e.message || e);
  }
  window.EMBED_RESULT = result;
</script></body></html>`;
}

/** Write the game into `out/game` and the page into `out/page`; `gameUrl` is where the page will find the game. */
export function writeEmbedSmoke(out: string, gameUrl: string, pageOrigin: string, backend?: 'webgl2' | 'webgpu') {
  const build: PlayerBuild = JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8'));
  const indexHtml = readFileSync(path.join(PLAYER, 'index.html'), 'utf8');
  const library = JSON.parse(readFileSync(path.join(PLAYER, build.shaders!.file), 'utf8')).modules;
  rmSync(out, { recursive: true, force: true });
  const dir = path.join(out, 'game');
  mkdirSync(dir, { recursive: true });

  const box = {
    geometry: serializeGeometry(Geometry.Cube(1, 1, 1)),
    material: Material.PBR({ baseColor: [0.8, 0.3, 0.2] }).serialize(),
  };
  const enabled = enabledFeatures([]);
  const data: any = {
    version: 2,
    entry: 'main',
    scenes: {
      main: {
        name: 'Main',
        scene: node({
          name: 'root', type: 'node', id: 'root',
          children: [
            node({ type: 'model', name: 'Box', id: 'box', position: [3, 0.5, 0], groups: ['boxes'], model: box, children: [
                node({ type: 'dataBinding', name: 'Binding', id: 'binding', source: 'feed', field: 'pos', key: 'box', property: 'position' }),
            ] }),
            node({ type: 'camera', name: 'Camera', id: 'camera', position: [0, 1, 6], rotation: [0, 180, 0],
              camera: { type: 'perspective', fov: 60, near: 0.1, far: 100 }, active: true }),
            node({ type: 'node', name: 'Relay', id: 'relay' }),
            // A sun from behind the camera, so the parts' colours show.
            node({ type: 'light', name: 'Sun', id: 'sun', rotation: [30, 160, 0], lightType: 'directional',
                light: { unit: 'photometric', color: [1, 1, 1], intensity: 20000 }, castShadows: false }),
            plant(),
          ],
        }),
      },
      site: { name: 'Site', scene: node({ name: 'root', type: 'node', id: 'root-site', children: [] }) },
    },
    config: {
      graphics: { clearColor: [0.1, 0.1, 0.12, 1], ...(backend ? { backend } : {}) },
      render: { exposure: 1 },
      physics: { gravity: [0, -9.81, 0], backend: 'cannon', worker: 'off' },
      features: [...enabled].sort(),
      data: { sources: [{ id: 'feed', name: 'Feed', transport: 'page', key: 'id' }] },
      embed: { enabled: true, allowedOrigins: [pageOrigin], permissions: { scenes: true, write: true, camera: true, events: true, data: true, capture: true } },
    },
  };
  data.shaderLibrary = selectShaders(library, { programs: undefined, programModules: programModules(), webgl2: true, leaveOut: new Set() });
  const parts = playerFeaturesFor(data.config, build);
  if (!parts.includes('embed')) throw new Error('The player build has no embed part: run "npm run build:player".');
  const files = [...playerFilesFor(build, parts), 'cleo-embed.js'];
  for (const f of files) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), readFileSync(path.join(PLAYER, f)));
  }
  writeFileSync(path.join(dir, 'index.html'), fillGamePage(withModulePreloads(indexHtml, build, files.filter(f => f !== 'cleo-embed.js')), { name: 'Embed Smoke', version: '1.0.0' }));
  mkdirSync(path.join(dir, 'cleo'), { recursive: true });
  writeFileSync(path.join(dir, CLEO_LOGO_FILES.logo), readFileSync(path.join(BRAND, 'logo.png')));
  writeFileSync(path.join(dir, CLEO_LOGO_FILES.logoPixels), readFileSync(path.join(BRAND, 'logo-pixel.png')));
  writeFileSync(path.join(dir, CLEO_BRAND_FONT.font), readFileSync(path.join(BRAND, 'outfit.ttf')));
  writeFileSync(path.join(dir, 'game.bin'), Buffer.from(packGameBin(data).buffer));
  writeFileSync(path.join(dir, 'game.scripts.js'), `window.CLEO_GAME_SCRIPTS = { relay: ${RELAY} };\nwindow.CLEO_GAME_MODULES = {};\n`);

  mkdirSync(path.join(out, 'page'), { recursive: true });
  writeFileSync(path.join(out, 'page', 'index.html'), hostPage(gameUrl));
  return { parts, files: files.length };
}

// vite-node runs this file as the script: <out> <gameUrl> <pageOrigin>
const [out, gameUrl, pageOrigin, backend] = process.argv.slice(2);
if (out && gameUrl && pageOrigin) console.log(JSON.stringify(writeEmbedSmoke(out, gameUrl, pageOrigin, backend === 'webgpu' || backend === 'webgl2' ? backend : undefined)));
