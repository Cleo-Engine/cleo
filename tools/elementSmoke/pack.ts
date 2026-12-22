// Makes what tools/elementSmoke.mjs shows: `buildings` synthetic buildings of `elements` elements each
// (tests/helpers/syntheticBuilding.ts, boxes of SMOKE_SEGMENTS x SMOKE_SEGMENTS quads a face, 4 by default), or the real
// models SMOKE_MODEL names (tools/elementSmoke/models.ts), as Element Model nodes side by side, each coloured by a Data
// Binding matching its elements by GlobalId to a live source the driver feeds at `rate` records a second, published
// into a small web application. The driver sets each view's camera, shading and ghosts as the runner asks, and
// reports the frame's draws and what the models hold on the GPU.
//
// Run through vite-node with Studio's vitest config (its aliases): see elementSmoke.mjs.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { packDataBinForPlay, packDataBinV3 } from '../../applications/studio/src/features/publish/pack';
import { encodeChunk } from '../../applications/studio/src/features/publish/chunkCodec';
import { playerFeaturesFor, playerFilesFor, withModulePreloads, type PlayerBuild } from '../../applications/studio/src/features/publish/playerManifest';
import { selectShaders } from '../../applications/studio/src/features/publish/shaderSelection';
import { collectPrograms } from '../../applications/studio/src/features/publish/collectProgramUsage';
import { programModules } from '../../src/graphics/render/programs';
import { enabledFeatures } from '../../src/modules/catalog';
import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, fillAppPage } from '../../src/core/screens/cleoPage';
import { syntheticBuilding, syntheticElementData } from '../../tests/helpers/syntheticBuilding';
import { batchesOfElementData } from '../../src/elements/fromBatches';
import { batchVertexCount } from '../../src/elements/batchGeometry';
import { parseGeometry } from '../../src/graphics/model';
import { writeElementFile } from '../../src/elements/elementFile';
import { serializeElementModelData, type ElementModelData } from '../../src/elements/elementData';
import { loadElementModel, modelFiles } from './models';

const ROOT = path.resolve(__dirname, '../..');
const PLAYER = path.join(ROOT, 'applications/studio/public/player');
const BRAND = path.join(ROOT, 'applications/studio/public/brand');
/** Metres between two buildings' centres (each is 120 m a side). */
export const SPACING = 140;

const node = (extra: any) => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], variables: {}, ...extra });

/**
 * Feeds the live source (window.ELEMENT_RATE records a second, spread over every element), applies the view the
 * runner asks for (window.ELEMENT_VIEW: camera, shading, ghosts, heat on or off), and reports the last frame.
 */
/** The stream node's binding: each record's asset shown progressively. */
const PROGRESSIVE = `function(__cleoImport, __cleoExports) {
  this.onRecord = function (record, binding) {
    binding.request({ asset: record.values.asset, options: { reveal: 'progressive' } }).catch(function () {});
  };
}`;

/** The box `data`'s batches fill, in its own frame. */
function boundsOf(data: ElementModelData): { min: number[]; max: number[] } {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const m of data.models) {
        const p = parseGeometry({ ...m.geometry, noTangents: true }).positions;
        for (let i = 0; i < p.length; i++) { const a = i % 3; if (p[i] < min[a]) min[a] = p[i]; if (p[i] > max[a]) max[a] = p[i]; }
    }
    return { min, max };
}

const driver = (ids: string[][]) => `function(__cleoImport, __cleoExports) {
  const cleo = __cleoImport('cleo');
  const IDS = ${JSON.stringify(ids)};
  let seed = 7;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  // An old-style script's handlers take the node first, then the frame's seconds.
  this.onUpdate = function (_self, dt) {
    try { this.step(dt); } catch (e) { window.ELEMENT_ERROR = String(e && e.stack || e); }
  };
  this.step = function (dt) {
    const scene = this.scene, view = window.ELEMENT_VIEW, cam = scene.getNodeById('camera');
    const models = IDS.map((_, i) => scene.getNodeById('b' + i));
    if (view && view !== this.seen) {
      this.seen = view;
      const d = [0, 1, 2].map(i => view.target[i] - view.position[i]), l = Math.hypot(...d);
      cam.setPosition(view.position);
      cam.setRotation([-Math.asin(d[1] / l) * 180 / Math.PI, Math.atan2(d[0], d[2]) * 180 / Math.PI, 0]);
      for (let i = 0; i < models.length; i++) {
        const m = models[i];
        m.clearLooks();
        m.shading = view.shading || 'shaded';
        m.ghostHidden = !!view.ghosts;
        // Ghosts: the upper half of every building's storeys hidden (drawn as ghosts).
        if (view.ghosts) { const top = m.elements.storeys.length / 2; m.setVisible(m.elementsWhere(e => m.elements.storey[e.index] >= top), false); }
        const b = scene.getNodeById('b' + i + 'Binding');
        if (b) { b.enabled = !!view.heat; b.refresh(); }
      }
    }
    // A view that streams: the content source names the element file (and the IFC file) the bound nodes show.
    if (view && view.stream && !this.streamed) {
      this.streamed = true;
      this.streamAt = performance.now();
      cleo.Data.push('Content', [{ id: 'stream', asset: './content/building.cleoelements' }, { id: 'ifc', asset: './content/twoWalls.ifc' }]);
    }
    const stream = scene.getNodeById('stream'), ifc = scene.getNodeById('ifc');
    if (stream && this.streamAt) {
      const batches = stream.children.filter(c => c.name.startsWith('__element_chunk__') && !c.name.includes('ghost')).length;
      if (batches > 0 && !this.firstBatchMs) this.firstBatchMs = performance.now() - this.streamAt;
      const st = stream.boundAssetState;
      if (st && st.phase === 'ready' && !this.readyMs) this.readyMs = performance.now() - this.streamAt;
      window.ELEMENT_STREAM = { phase: st ? st.phase : null, message: st ? st.message : null, batches, elements: stream.elementCount,
        firstBatchMs: this.firstBatchMs || null, readyMs: this.readyMs || null,
        ifc: ifc ? { phase: ifc.boundAssetState ? ifc.boundAssetState.phase : null, message: ifc.boundAssetState ? ifc.boundAssetState.message : null, elements: ifc.elementCount } : null };
    }
    const rate = view && view.heat ? (window.ELEMENT_RATE || 0) : 0;
    this.owed = (this.owed || 0) + rate * dt;
    if (this.owed >= 1) {
      const n = Math.floor(this.owed);
      this.owed -= n;
      const records = [];
      for (let i = 0; i < n; i++) { const b = IDS[Math.floor(rand() * IDS.length)]; records.push({ id: b[Math.floor(rand() * b.length)], temp: 15 + 15 * rand() }); }
      cleo.Data.push('Twin', records);
      this.pushed = (this.pushed || 0) + n;
    }
    const s = cleo.frameStats;
    const coloured = models.reduce((a, m) => { let c = 0; if (m) for (let i = 0; i < m.elementCount; i += 97) if (m.elementColor(i)) c++; return a + c; }, 0);
    const b0 = scene.getNodeById('b0Binding');
    const memory = performance.memory;
    window.ELEMENT_STATS = { gpuMB: +(models.reduce((a, m) => a + (m ? m.gpuBytes : 0), 0) / 1e6).toFixed(1),
      heapMB: memory ? +(memory.usedJSHeapSize / 1e6).toFixed(1) : null, pushed: this.pushed || 0, status: cleo.Data.status('Twin'), binding: b0 ? { enabled: b0.enabled, written: b0.written.size } : null, coloured, error: window.ELEMENT_ERROR || null, draws: s.drawCalls, shadowDraws: s.shadowDraws, culled: s.culledObjects, cpuMs: s.frameMs, ready: models.every(m => m && m.elementCount > 0), elements: models.reduce((a, m) => a + (m ? m.elementCount : 0), 0) };
  };
}`;

/** The models a smoke run shows: SMOKE_MODEL's files, else `buildings` synthetic buildings of `elements` elements. */
async function smokeModels(buildings: number, elements: number) {
    if (process.env.SMOKE_MODEL) {
        const loaded = [];
        for (const file of modelFiles(process.env.SMOKE_MODEL)) loaded.push(await loadElementModel(file));
        return loaded.map(l => ({ name: l.name, data: l.data, fileMB: +(l.fileBytes / 1e6).toFixed(2), savedMB: +(l.savedBytes / 1e6).toFixed(2) }));
    }
    const segments = Number(process.env.SMOKE_SEGMENTS ?? 4);
    return Array.from({ length: buildings }, (_, i) => ({ name: `Building ${i}`, data: syntheticElementData(syntheticBuilding(elements, i + 1), { segments }), fileMB: 0, savedMB: 0 }));
}

/** Write the application into `out/app`. */
export async function writeElementSmoke(out: string, buildings: number, elements: number, backend?: 'webgl2' | 'webgpu') {
    const t0 = performance.now();
    const build: PlayerBuild = JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8'));
    const library = JSON.parse(readFileSync(path.join(PLAYER, build.shaders!.file), 'utf8')).modules;
    const dir = path.join(out, 'app');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const ids: string[][] = [];
    let vertices = 0, batches = 0;
    const shown = await smokeModels(buildings, elements);
    // Synthetic buildings side by side along X, SPACING apart (each 120 m a side), as they were measured before; real
    // models on a grid of cells as large as the largest of them, so one view frames them all. Each centred on its cell.
    const boxes = shown.map(m => boundsOf(m.data));
    const widest = Math.max(...boxes.map(b => Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2])), 1);
    const gap = process.env.SMOKE_MODEL ? widest * 1.15 : SPACING;
    const columns = process.env.SMOKE_MODEL ? Math.ceil(Math.sqrt(shown.length)) : shown.length;
    const rows = Math.ceil(shown.length / columns);
    const placed = boxes.map((b, i) => {
        const col = i % columns, row = Math.floor(i / columns);
        return [(col - (columns - 1) / 2) * gap - (b.min[0] + b.max[0]) / 2, -b.min[1], (row - (rows - 1) / 2) * gap - (b.min[2] + b.max[2]) / 2];
    });
    // The box every model stands in, for the runner's cameras.
    const all = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    boxes.forEach((b, i) => { for (let a = 0; a < 3; a++) { all.min[a] = Math.min(all.min[a], b.min[a] + placed[i][a]); all.max[a] = Math.max(all.max[a], b.max[a] + placed[i][a]); } });
    // The streamed building: written as an element file beside the application, shown by a bound Element Model far
    // behind; the first real model's own, when there are real models.
    const content = path.join(dir, 'content');
    mkdirSync(content, { recursive: true });
    const streamed = process.env.SMOKE_MODEL ? shown[0].data : syntheticElementData(syntheticBuilding(elements, 99), { segments: Number(process.env.SMOKE_SEGMENTS ?? 4) });
    const file = writeElementFile(batchesOfElementData(streamed), streamed.elements, [0, 0, 0], streamed.source);
    writeFileSync(path.join(content, 'building.cleoelements'), file);
    writeFileSync(path.join(content, 'twoWalls.ifc'), readFileSync(path.join(ROOT, 'applications/studio/tests/fixtures/twoWalls.ifc')));
    // The streamed model behind the row, the IFC file's in front: 400 m and 200 m from synthetic buildings, as measured
    // before; past the real models' box by their own size.
    const streamedBox = boundsOf(streamed);
    const streamAt = process.env.SMOKE_MODEL
        ? [-(streamedBox.min[0] + streamedBox.max[0]) / 2, -streamedBox.min[1], all.min[2] - gap - streamedBox.max[2]]
        : [0, 0, -400];
    const ifcAt = process.env.SMOKE_MODEL ? [0, 0, all.max[2] + gap * 0.25] : [0, 0, 200];
    const bound = (id: string) => [node({ type: 'dataBinding', name: 'Model', id: `${id}Binding`, source: 'Content', key: id, field: 'asset', mode: 'asset' })];
    let triangles = 0;
    const models = shown.map(({ name, data }, i) => {
        ids.push(data.elements.globalIds);
        batches += data.models.length;
        for (const m of data.models) { vertices += batchVertexCount(m.geometry); triangles += m.geometry.indices.length / 3; }
        return node({
            // Saved as a published application gets it: its property sets each written once.
            type: 'elementModel', name, id: `b${i}`, position: placed[i], elementModel: serializeElementModelData(data),
            children: [node({
                type: 'dataBinding', name: 'Temperatures', id: `b${i}Binding`, source: 'Twin', field: 'temp', target: 'match',
                matchIn: 'elements', matchBy: 'globalId', property: 'color', enabled: false,
                mapping: { kind: 'gradient', inMin: 15, inMax: 30 },
            })],
        });
    });
    const data: any = {
        version: 2, entry: 'main',
        scenes: { main: { name: 'Main', scene: node({ name: 'root', type: 'node', id: 'root', children: [
            node({ type: 'camera', name: 'Camera', id: 'camera', position: [0, 120, 400], rotation: [-15, 180, 0], active: true,
                camera: { type: 'perspective', fov: 60, near: 0.5, far: 5000 } }),
            node({ type: 'node', name: 'Driver', id: 'driver' }),
            node({ type: 'light', name: 'Sun', id: 'sun', rotation: [50, 150, 0], lightType: 'directional', castShadows: true,
                light: { unit: 'photometric', color: [1, 1, 1], intensity: 20000 } }),
            ...models,
            node({ type: 'elementModel', name: 'Streamed', id: 'stream', position: streamAt, children: bound('stream') }),
            node({ type: 'elementModel', name: 'IFC', id: 'ifc', position: ifcAt, children: bound('ifc') }),
        ] }) } },
        config: {
            graphics: { clearColor: [0.35, 0.4, 0.48, 1], ...(backend ? { backend } : {}) },
            render: { exposure: 1 },
            physics: { gravity: [0, -9.81, 0], backend: 'cannon', worker: 'off' },
            features: [...enabledFeatures([])].sort(),
            data: { sources: [{ id: 'twin', name: 'Twin', transport: 'page', key: 'id' }, { id: 'content', name: 'Content', transport: 'page', key: 'id' }] },
        },
    };
    // The programs the application draws with, worked out from its scene, settings and scripts as a publish works them
    // out (buildMultiSceneAppData): the player builds those at boot and the variants of no others ship. Without a list
    // it built every variant there is, and on WebGL 2 waited a minute for PBR's Extras ones that nothing here draws.
    const programs = collectPrograms({ scenes: data.scenes }, data.config.render, [driver(ids), PROGRESSIVE]);
    data.config.graphics.programs = programs;
    data.shaderLibrary = selectShaders(library, { programs, programModules: programModules(), webgl2: true, leaveOut: new Set() });
    const parts = playerFeaturesFor(data.config, build);
    const files = playerFilesFor(build, parts);
    for (const f of files) {
        mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        writeFileSync(path.join(dir, f), readFileSync(path.join(PLAYER, f)));
    }
    writeFileSync(path.join(dir, 'index.html'), fillAppPage(withModulePreloads(readFileSync(path.join(PLAYER, 'index.html'), 'utf8'), build, files), { name: 'Element Smoke', version: '1.0.0' }));
    mkdirSync(path.join(dir, 'cleo'), { recursive: true });
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logo), readFileSync(path.join(BRAND, 'logo.png')));
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logoPixels), readFileSync(path.join(BRAND, 'logo-pixel.png')));
    writeFileSync(path.join(dir, CLEO_BRAND_FONT.font), readFileSync(path.join(BRAND, 'outfit.ttf')));
    // What a published web application ships for the same data: compressed, in packs, as Publish writes it (the
    // application here is packed for Play, uncompressed, one file). Packing takes the data apart: a copy of it.
    const published = await packDataBinV3(structuredClone(data), encodeChunk);
    const shippedBytes = published.buffer.byteLength + published.packs.reduce((n, p) => n + p.bytes.byteLength, 0);
    const packed = await packDataBinForPlay(data);
    writeFileSync(path.join(dir, 'data.bin'), new Uint8Array(packed.buffer));
    writeFileSync(path.join(dir, 'app.scripts.js'), `window.CLEO_APP_SCRIPTS = { driver: ${driver(ids)}, streamBinding: ${PROGRESSIVE} };\nwindow.CLEO_APP_MODULES = {};\n`);
    return {
        programs: programs.length, buildings: shown.length, elements: Math.round(ids.reduce((n, l) => n + l.length, 0) / shown.length), batches, vertices, triangles,
        models: shown.map((m, i) => ({ name: m.name, elements: ids[i].length, fileMB: m.fileMB, savedMB: m.savedMB })),
        bounds: all, firstBounds: { min: boxes[0].min.map((v, a) => v + placed[0][a]), max: boxes[0].max.map((v, a) => v + placed[0][a]) },
        streamBounds: { min: streamedBox.min.map((v, a) => v + streamAt[a]), max: streamedBox.max.map((v, a) => v + streamAt[a]) },
        streamedMB: +(file.byteLength / 1e6).toFixed(1), dataMB: +(packed.buffer.byteLength / 1e6).toFixed(1), shippedMB: +(shippedBytes / 1e6).toFixed(1),
        packS: +((performance.now() - t0) / 1000).toFixed(1),
    };
}

// vite-node runs this file as the script: <out> <buildings> <elements> <backend>
const [out, buildings, elements, backend] = process.argv.slice(2);
if (out && buildings)
    console.log('MADE ' + JSON.stringify(await writeElementSmoke(out, Number(buildings), Number(elements), backend === 'webgpu' || backend === 'webgl2' ? backend : undefined)));
