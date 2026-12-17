// Makes what tools/remoteSmoke.mjs shows: a small published web application whose Point Cloud, Gaussian Splats and
// Model nodes show what a Data Binding child asks for: content at URLs on another origin, named by records the page
// hands a `page` data source. Each kind once waits until its content is complete (ready) and once shows it as it
// streams in (progressive, chosen by its binding's script), and the content files themselves: a Cleo-built splat file and point cloud
// file, the raw capture and survey they were built from (built again by the player), and a small .glb.
//
// Every file is made here (the synthetic survey and capture of tools/scanSmoke/pack.ts): nothing is downloaded and
// nothing is kept in the repository.
//
// Run through vite-node with Studio's vitest config (its aliases): see remoteSmoke.mjs.
import { existsSync, mkdirSync, openAsBlob, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { packGameBinForPlay } from '../../applications/studio/src/features/publish/pack';
import { playerFeaturesFor, playerFilesFor, withModulePreloads, type PlayerBuild } from '../../applications/studio/src/features/publish/playerManifest';
import { selectShaders } from '../../applications/studio/src/features/publish/shaderSelection';
import { probeScan } from '../../applications/studio/src/utils/scans/probe';
import { buildPointCloud } from '../../applications/studio/src/utils/scans/octreeBuild';
import { buildSplats } from '../../applications/studio/src/utils/scans/splatEncode';
import { programModules } from '../../src/graphics/render/programs';
import { enabledFeatures } from '../../src/modules/catalog';
import { Geometry } from '../../src/core/geometry';
import { Material } from '../../src/graphics/material';
import { serializeGeometry } from '../../src/graphics/model';
import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, fillGamePage } from '../../src/core/screens/cleoPage';
import { writeCapture, writeSurvey } from '../scanSmoke/pack';

const ROOT = path.resolve(__dirname, '../..');
const PLAYER = path.join(ROOT, 'applications/studio/public/player');
const BRAND = path.join(ROOT, 'applications/studio/public/brand');

/** A .glb: a cube with a checker image embedded, and a plain box beside it (two meshes, two nodes). */
function boxesGlb(): Uint8Array {
    const P: number[] = [], N: number[] = [], U: number[] = [], I: number[] = [];
    const faces = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
                   [[0, -1, 0], [0, 0, -1], [1, 0, 0]], [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]];
    for (const [n, up, right] of faces) {
        const base = P.length / 3;
        for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
            const su = u * 2 - 1, sv = v * 2 - 1;
            for (let a = 0; a < 3; a++) P.push(0.5 * (n[a] + right[a] * su + up[a] * sv));
            N.push(...n); U.push(u, 1 - v);
        }
        I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    // A 2x2 checker as an uncompressed BMP: no encoder needed, and every browser decodes it.
    const bmp = new Uint8Array(54 + 16);
    const bv = new DataView(bmp.buffer);
    bmp[0] = 0x42; bmp[1] = 0x4d; bv.setUint32(2, bmp.length, true); bv.setUint32(10, 54, true); bv.setUint32(14, 40, true);
    bv.setInt32(18, 2, true); bv.setInt32(22, 2, true); bv.setUint16(26, 1, true); bv.setUint16(28, 32, true);
    [[40, 90, 200, 255], [230, 120, 40, 255], [230, 120, 40, 255], [40, 90, 200, 255]].forEach(([r, g, b, a], i) => bmp.set([b, g, r, a], 54 + i * 4));
    const pieces = [new Float32Array(P), new Float32Array(N), new Float32Array(U), new Uint16Array(I), bmp].map(a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    const views: { buffer: number; byteOffset: number; byteLength: number }[] = [];
    let at = 0;
    for (const p of pieces) { views.push({ buffer: 0, byteOffset: at, byteLength: p.byteLength }); at = Math.ceil((at + p.byteLength) / 4) * 4; }
    const bin = new Uint8Array(at);
    pieces.forEach((p, i) => bin.set(p, views[i].byteOffset));
    const json = {
        asset: { version: '2.0' }, buffers: [{ byteLength: bin.byteLength }], bufferViews: views,
        accessors: [
            { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
            { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
            { bufferView: 2, componentType: 5126, count: 24, type: 'VEC2' },
            { bufferView: 3, componentType: 5123, count: 36, type: 'SCALAR' },
        ],
        images: [{ bufferView: 4, mimeType: 'image/bmp' }],
        samplers: [{ magFilter: 9728, minFilter: 9728 }],
        textures: [{ source: 0, sampler: 0 }],
        materials: [
            { name: 'Checker', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.6 } },
            { name: 'Plain', pbrMetallicRoughness: { baseColorFactor: [0.2, 0.7, 0.3, 1], metallicFactor: 0, roughnessFactor: 0.4 } },
        ],
        meshes: [
            { name: 'Textured', primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] },
            { name: 'Green', primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 1 }] },
        ],
        nodes: [{ name: 'Textured', mesh: 0, translation: [-0.8, 0.5, 0] }, { name: 'Green', mesh: 1, translation: [0.8, 0.5, 0], scale: [0.6, 1, 0.6] }],
        scenes: [{ nodes: [0, 1] }], scene: 0,
    };
    let text = new TextEncoder().encode(JSON.stringify(json));
    const padded = new Uint8Array(Math.ceil(text.byteLength / 4) * 4).fill(0x20);
    padded.set(text);
    text = padded;
    const total = 12 + 8 + text.byteLength + 8 + bin.byteLength;
    const out = new Uint8Array(total), v = new DataView(out.buffer);
    v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, total, true);
    v.setUint32(12, text.byteLength, true); v.setUint32(16, 0x4e4f534a, true); out.set(text, 20);
    const b = 20 + text.byteLength;
    v.setUint32(b, bin.byteLength, true); v.setUint32(b + 4, 0x004e4942, true); out.set(bin, b + 8);
    return out;
}

const node = (extra: any) => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], ...extra });

/** The nodes shown, and whether each shows its content progressively. */
const SHOWN: Record<string, boolean> = { splatsBuilt: false, splatsRaw: true, cloudBuilt: false, cloudRaw: true, modelWait: false, modelShow: true };

/** A binding's script that asks for its record's asset to show as it arrives. */
const PROGRESSIVE = `function(__cleoImport, __cleoExports) {
  this.onRecord = function (record, binding) {
    binding.request({ asset: record.values.asset, options: { reveal: 'progressive' } }).catch(function () {});
  };
}`;

/**
 * Hands the content source its records once (the page's part), and watches every bound node each frame: reports, for
 * each, whether it was ever drawn before its content was complete.
 */
const driver = (assets: Record<string, string>) => `function(__cleoImport, __cleoExports) {
  this.onUpdate = function () {
    if (!this.fed) { this.fed = true; __cleoImport('cleo').Data.push('Content', ${JSON.stringify(Object.entries(assets).map(([id, asset]) => ({ id, asset })))}); }
    const scene = this.scene, view = window.REMOTE_VIEW, cam = scene.getNodeById('camera');
    if (view && view !== this.seen) {
      this.seen = view;
      const d = [0, 1, 2].map(i => view.target[i] - view.position[i]), l = Math.hypot(...d);
      cam.setPosition(view.position);
      cam.setRotation([-Math.asin(d[1] / l) * 180 / Math.PI, Math.atan2(d[0], d[2]) * 180 / Math.PI, 0]);
    }
    const stats = window.REMOTE_STATS ??= {};
    const shown = ${JSON.stringify(SHOWN)};
    for (const id of Object.keys(shown)) {
      const n = scene.getNodeById(id);
      if (!n) continue;
      const s = stats[id] ??= { earlyDraw: false, partialDraw: false, frames: 0 };
      s.frames++;
      const revealed = n.contentReveal.revealed;
      const drawn = n.boundParts ? n.boundParts.length > 0 : n.contentShown && (n.drawnSplats ?? n.drawnPoints ?? 0) > 0;
      if (drawn && !revealed) { s.partialDraw = true; if (!shown[id]) s.earlyDraw = true; }
      const state = n.boundAssetState, load = n.contentLoad;
      Object.assign(s, { revealed, show: shown[id], phase: state ? state.phase : null, load: load ? load.phase : null,
        message: state && state.message || (n.stream && n.stream.message) || null,
        parts: n.boundParts ? n.boundParts.length : undefined, drawnSplats: n.drawnSplats, drawnPoints: n.drawnPoints });
    }
  };
}`;

/** Write the application into `out/game` and the content files into `out/content`, served from `contentUrl`. */
export async function writeRemoteSmoke(out: string, contentUrl: string, backend?: 'webgl2' | 'webgpu') {
    const content = path.join(out, 'content');
    mkdirSync(content, { recursive: true });
    const las = path.join(content, 'survey.las'), ply = path.join(content, 'capture.ply');
    if (!existsSync(las)) writeSurvey(las, 600_000);
    if (!existsSync(ply)) writeCapture(ply, 120_000);
    const lasBlob = await openAsBlob(las), plyBlob = await openAsBlob(ply);
    const siteProbe = await probeScan(lasBlob, { name: 'survey.las' });
    const site = await buildPointCloud(lasBlob, siteProbe, { kind: 'pointCloud', up: siteProbe.defaultUp, units: siteProbe.unitsHint ?? 'm', centre: true, maxPoints: null, minOpacity: 0 });
    writeFileSync(path.join(content, 'survey.cgpts'), new Uint8Array(await site.blob.arrayBuffer()));
    const roomProbe = await probeScan(plyBlob, { name: 'capture.ply' });
    const room = await buildSplats(plyBlob, roomProbe, { kind: 'splats', up: roomProbe.defaultUp, units: 'm', centre: true, maxPoints: null, minOpacity: 0.004 });
    writeFileSync(path.join(content, 'capture.cgspl'), new Uint8Array(await room.blob.arrayBuffer()));
    writeFileSync(path.join(content, 'boxes.glb'), boxesGlb());

    const build: PlayerBuild = JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8'));
    const library = JSON.parse(readFileSync(path.join(PLAYER, build.shaders!.file), 'utf8')).modules;
    const dir = path.join(out, 'game');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const placeholder = { geometry: serializeGeometry(new Geometry()), material: Material.Default().serialize() };
    const url = (file: string) => `${contentUrl}/${file}`;
    const assets: Record<string, string> = {
        splatsBuilt: url('capture.cgspl'), splatsRaw: url('capture.ply'), cloudBuilt: url('survey.cgpts'), cloudRaw: url('survey.las'),
        modelWait: url('boxes.glb'), modelShow: url('boxes.glb?show'),
    };
    // Each content node's Data Binding: the content source's record for the node, by its id.
    const bound = (id: string) => [node({ type: 'dataBinding', name: 'Content', id: `${id}Binding`, source: 'Content', key: id, field: 'asset', mode: 'asset' })];
    // Six nodes side by side, the site's centred cloud far behind them (300 m wide).
    const data: any = {
        version: 2, entry: 'main',
        scenes: { main: { name: 'Main', scene: node({ name: 'root', type: 'node', id: 'root', children: [
            node({ type: 'camera', name: 'Camera', id: 'camera', position: [0, 3, 14], rotation: [0, 180, 0], active: true, camera: { type: 'perspective', fov: 60, near: 0.1, far: 3000 } }),
            node({ type: 'node', name: 'Driver', id: 'driver' }),
            node({ type: 'light', name: 'Sun', id: 'sun', rotation: [40, 150, 0], lightType: 'directional', castShadows: false, light: { unit: 'photometric', color: [1, 1, 1], intensity: 20000 } }),
            node({ type: 'splats', name: 'Splats built', id: 'splatsBuilt', position: [-6, 1, 0], children: bound('splatsBuilt') }),
            node({ type: 'splats', name: 'Splats raw', id: 'splatsRaw', position: [-2, 1, 0], children: bound('splatsRaw') }),
            node({ type: 'pointCloud', name: 'Cloud built', id: 'cloudBuilt', position: [-150, -40, -400], children: bound('cloudBuilt') }),
            node({ type: 'pointCloud', name: 'Cloud raw', id: 'cloudRaw', position: [150, -40, -400], children: bound('cloudRaw') }),
            node({ type: 'model', name: 'Model waits', id: 'modelWait', position: [2, 0, 0], model: placeholder, children: bound('modelWait') }),
            node({ type: 'model', name: 'Model shows', id: 'modelShow', position: [6, 0, 0], model: placeholder, children: bound('modelShow') }),
        ] }) } },
        config: {
            graphics: { clearColor: [0.35, 0.4, 0.48, 1], ...(backend ? { backend } : {}) },
            render: { exposure: 1 },
            physics: { gravity: [0, -9.81, 0], backend: 'cannon', worker: 'off' },
            features: [...enabledFeatures([])].sort(),
            data: { sources: [{ id: 'content', name: 'Content', transport: 'page', key: 'id' }] },
        },
        shaderLibrary: selectShaders(library, { programs: undefined, programModules: programModules(), webgl2: true, leaveOut: new Set() }),
    };
    const parts = playerFeaturesFor(data.config, build);
    const files = playerFilesFor(build, parts);
    for (const f of files) {
        mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        writeFileSync(path.join(dir, f), readFileSync(path.join(PLAYER, f)));
    }
    writeFileSync(path.join(dir, 'index.html'), fillGamePage(withModulePreloads(readFileSync(path.join(PLAYER, 'index.html'), 'utf8'), build, files), { name: 'Remote Smoke', version: '1.0.0' }));
    mkdirSync(path.join(dir, 'cleo'), { recursive: true });
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logo), readFileSync(path.join(BRAND, 'logo.png')));
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logoPixels), readFileSync(path.join(BRAND, 'logo-pixel.png')));
    writeFileSync(path.join(dir, CLEO_BRAND_FONT.font), readFileSync(path.join(BRAND, 'outfit.ttf')));
    const packed = await packGameBinForPlay(data);
    writeFileSync(path.join(dir, 'game.bin'), new Uint8Array(packed.buffer));
    const scripts = [`driver: ${driver(assets)}`, ...Object.keys(SHOWN).filter(id => SHOWN[id]).map(id => `${id}Binding: ${PROGRESSIVE}`)];
    writeFileSync(path.join(dir, 'game.scripts.js'), `window.CLEO_GAME_SCRIPTS = { ${scripts.join(', ')} };\nwindow.CLEO_GAME_MODULES = {};\n`);
    return { files: files.length, gameMB: +(packed.buffer.byteLength / 1e6).toFixed(2), scans: packed.manifest?.scans?.length ?? 0 };
}

// vite-node runs this file as the script: <out> <contentUrl> <backend>
const [out, contentUrl, backend] = process.argv.slice(2);
if (out && contentUrl) console.log('MADE ' + JSON.stringify(await writeRemoteSmoke(out, contentUrl, backend === 'webgpu' || backend === 'webgl2' ? backend : undefined)));
