// Makes what tools/volumeScanSmoke.mjs shows: a synthetic CT phantom (a body of soft tissue round two lungs of air, a
// spine and ribs of bone, an organ that takes contrast) with a folder of masks for its organs, taken through the volume
// import's own steps (probe, labels, build) and published into a small web application beside a block and a pane of
// glass.
//
// Every file is made here: nothing is downloaded and nothing is kept in the repository.
//
// Run through vite-node with Studio's vitest config (its aliases): see volumeScanSmoke.mjs.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { packGameBinForPlay } from '../../applications/studio/src/features/publish/pack';
import { playerFeaturesFor, playerFilesFor, withModulePreloads, type PlayerBuild } from '../../applications/studio/src/features/publish/playerManifest';
import { selectShaders } from '../../applications/studio/src/features/publish/shaderSelection';
import { buildVolume, probeVolumes } from '../../applications/studio/src/utils/scans/volume/volumeImport';
import { programModules } from '../../src/graphics/render/programs';
import { enabledFeatures } from '../../src/modules/catalog';
import { Geometry } from '../../src/core/geometry';
import { Material } from '../../src/graphics/material';
import { serializeGeometry } from '../../src/graphics/model';
import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, fillGamePage } from '../../src/core/screens/cleoPage';

const ROOT = path.resolve(__dirname, '../..');
const PLAYER = path.join(ROOT, 'applications/studio/public/player');
const BRAND = path.join(ROOT, 'applications/studio/public/brand');

/** A NIfTI-1 of int16 values (or uint8 for a mask), 1 mm voxels along the patient's axes (RAS sform). */
function nifti(dims: number[], values: Int16Array | Uint8Array, spacing: number): Uint8Array {
    const size = values instanceof Uint8Array ? 1 : 2;
    const count = dims[0] * dims[1] * dims[2];
    const out = new Uint8Array(352 + count * size);
    const v = new DataView(out.buffer);
    v.setInt32(0, 348, true);
    [3, ...dims, 1, 1, 1, 1].forEach((d, k) => v.setInt16(40 + k * 2, d, true));
    v.setInt16(70, size === 1 ? 2 : 4, true);
    v.setInt16(72, size * 8, true);
    [1, spacing, spacing, spacing, 1, 1, 1, 1].forEach((p, k) => v.setFloat32(76 + k * 4, p, true));
    v.setFloat32(108, 352, true);
    v.setFloat32(112, 1, true);
    out[123] = 2;
    v.setInt16(254, 1, true);
    // RAS: x toward the patient's right is -left; the grid's i runs toward their left, so the sform's x is negative.
    const half = dims.map(d => (d - 1) / 2 * spacing);
    [[-spacing, 0, 0, half[0]], [0, -spacing, 0, half[1]], [0, 0, spacing, -half[2]]]
        .forEach((row, r) => row.forEach((x, c) => v.setFloat32(280 + r * 16 + c * 4, x, true)));
    out.set([0x6e, 0x2b, 0x31, 0], 344);
    if (size === 1) out.set(values as Uint8Array, 352);
    else for (let i = 0; i < count; i++) v.setInt16(352 + i * 2, values[i], true);
    return out;
}

/** The phantom: `n` voxels a side of `spacing` mm. Grid i toward the patient's left, j toward their back, k toward their head. */
function phantom(n: number, spacing: number) {
    const dims = [n, n, n];
    const values = new Int16Array(n * n * n).fill(-1000);
    const masks: Record<string, Uint8Array> = { body: new Uint8Array(n * n * n), lungs: new Uint8Array(n * n * n), spine: new Uint8Array(n * n * n), liver: new Uint8Array(n * n * n) };
    const c = (n - 1) / 2;
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        // Patient-ish coordinates, -1..1.
        const x = (i - c) / c, y = (j - c) / c, z = (k - c) / c;
        const at = (k * n + j) * n + i;
        const body = (x / 0.85) ** 2 + (y / 0.6) ** 2 <= 1 && Math.abs(z) < 0.9;
        if (!body) continue;
        let v = 40 + 10 * Math.sin(i * 0.7) * Math.cos(j * 0.5); masks.body[at] = 1;
        // Two lungs, high in the body.
        if (z > -0.1 && ((((x - 0.38) / 0.28) ** 2 + ((y + 0.05) / 0.35) ** 2 + ((z - 0.35) / 0.5) ** 2 <= 1)
            || (((x + 0.38) / 0.28) ** 2 + ((y + 0.05) / 0.35) ** 2 + ((z - 0.35) / 0.5) ** 2 <= 1))) { v = -820; masks.lungs[at] = 1; masks.body[at] = 0; }
        // The spine at the back, and ribs round the chest.
        const spine = (x / 0.12) ** 2 + ((y - 0.42) / 0.12) ** 2 <= 1;
        const rib = z > -0.05 && Math.abs(Math.hypot(x / 0.85, y / 0.6) - 0.92) < 0.05 && Math.abs(((z * 6) % 1 + 1) % 1 - 0.5) < 0.18;
        if (spine || rib) { v = 700; masks.spine[at] = 1; masks.body[at] = 0; }
        // A liver low on the right, taking contrast.
        if (((x + 0.35) / 0.4) ** 2 + ((y + 0.05) / 0.35) ** 2 + ((z + 0.45) / 0.3) ** 2 <= 1) { v = 140; masks.liver[at] = 1; masks.body[at] = 0; }
        values[at] = Math.round(v);
    }
    return { dims, values, masks };
}

const node = (extra: any) => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], ...extra });

/** Moves the camera where the runner asks (window.VOL_VIEW), sets what it asks on the scan, and reports what it holds at the view's centre. */
const DRIVER = `function(__cleoImport, __cleoExports) {
  const cleo = __cleoImport('cleo');
  this.onUpdate = function () {
    const scene = this.scene, view = window.VOL_VIEW, cam = scene.getNodeById('camera'), scan = scene.getNodeById('scan');
    if (view && view !== this.seen) {
      this.seen = view;
      const d = [0, 1, 2].map(i => view.target[i] - view.position[i]), l = Math.hypot(...d);
      cam.setPosition(view.position);
      cam.setRotation([-Math.asin(d[1] / l) * 180 / Math.PI, Math.atan2(d[0], d[2]) * 180 / Math.PI, 0]);
      const base = { mode: 'tissue', colours: 'exact', volumeShown: true, labelsShown: true, labelOpacity: 0.5, unlabelledShown: true, labelLooks: {},
        sagittalShown: false, axialShown: false, coronalShown: false, cropEnabled: false };
      Object.assign(scan, base);
      if (view.preset) cleo.applyPreset(scan, cleo.VOLUME_SCAN_PRESETS, view.preset);
      Object.assign(scan, view.volume || {});
    }
    let pick = null;
    if (view) {
      const d = [0, 1, 2].map(i => view.target[i] - view.position[i]), l = Math.hypot(...d);
      const hit = scan.pickSample(view.position, d.map(x => x / l), 100);
      pick = hit ? { t: hit.t, value: Math.round(hit.sample.value), label: hit.sample.labelName } : null;
    }
    window.VOL_STATS = { status: scan.stream.status, message: scan.stream.message, progress: scan.stream.progress, complete: scan.stream.complete, pick };
  };
}`;

/** Write the application into `out/game`, the phantom `n` voxels a side. Returns what it made. */
export async function writeVolumeSmoke(out: string, n: number, backend?: 'webgl2' | 'webgpu') {
    mkdirSync(out, { recursive: true });
    const spacing = 300 / n;
    const made = phantom(n, spacing);
    const file = (bytes: Uint8Array, name: string, rel: string) => {
        const f = new File([bytes as BlobPart], name);
        Object.defineProperty(f, 'relativePath', { value: rel });
        return f;
    };
    const files = [
        file(gzipSync(nifti(made.dims, made.values, spacing)), 'ct.nii.gz', 'case/ct.nii.gz'),
        ...Object.entries(made.masks).map(([organ, mask]) => file(gzipSync(nifti(made.dims, mask, spacing)), `${organ}.nii.gz`, `case/segmentations/${organ}.nii.gz`)),
    ];
    const t0 = performance.now();
    const { probes, skipped } = await probeVolumes(files);
    if (probes.length !== 1) throw new Error(`Expected one scan, found ${probes.length}: ${skipped.join('; ')}`);
    const probe = probes[0];
    const built = await buildVolume(probe.token, { name: 'Phantom', precision: 16, shrink: [1, 1, 1], labels: true });
    const buildS = (performance.now() - t0) / 1000;

    const build: PlayerBuild = JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8'));
    const library = JSON.parse(readFileSync(path.join(PLAYER, build.shaders!.file), 'utf8')).modules;
    const dir = path.join(out, 'game');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const model = (material: any, geometry = Geometry.Cube(1, 1, 1)) => ({ geometry: serializeGeometry(geometry), material: material.serialize() });
    const data: any = {
        version: 2, entry: 'main',
        scenes: { main: { name: 'Main', scene: node({ name: 'root', type: 'node', id: 'root', children: [
            node({ type: 'camera', name: 'Camera', id: 'camera', position: [0, 0, 0.7], rotation: [0, 180, 0], active: true,
                camera: { type: 'perspective', fov: 45, near: 0.01, far: 100 } }),
            node({ type: 'node', name: 'Driver', id: 'driver' }),
            node({ type: 'light', name: 'Sun', id: 'sun', rotation: [40, 150, 0], lightType: 'directional', castShadows: false,
                light: { unit: 'photometric', color: [1, 1, 1], intensity: 20000 } }),
            node({ type: 'volumeScan', name: 'Scan', id: 'scan', volumeId: 'phantom' }),
            // A red block in front of the scan's right half: it must hide what is behind it, in Exact colours too.
            node({ type: 'model', name: 'Block', id: 'block', position: [-0.09, -0.06, 0.2], scale: [0.06, 0.06, 0.06], model: model(Material.PBR({ baseColor: [0.8, 0.1, 0.1], roughness: 0.8 })) }),
        ] }) } },
        config: {
            graphics: { clearColor: [0.08, 0.09, 0.12, 1], ...(backend ? { backend } : {}) },
            render: { exposure: 1 },
            physics: { gravity: [0, -9.81, 0], backend: 'cannon', worker: 'off' },
            features: [...new Set([...enabledFeatures([]), 'volumeScans'])].sort(),
        },
        scans: [{ kind: 'volumeScan', id: 'phantom', blob: built.blob }],
        shaderLibrary: selectShaders(library, { programs: undefined, programModules: programModules(), webgl2: true, leaveOut: new Set() }),
    };
    const parts = playerFeaturesFor(data.config, build);
    const shipped = playerFilesFor(build, parts);
    for (const f of shipped) {
        mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        writeFileSync(path.join(dir, f), readFileSync(path.join(PLAYER, f)));
    }
    writeFileSync(path.join(dir, 'index.html'), fillGamePage(withModulePreloads(readFileSync(path.join(PLAYER, 'index.html'), 'utf8'), build, shipped), { name: 'Volume Smoke', version: '1.0.0' }));
    mkdirSync(path.join(dir, 'cleo'), { recursive: true });
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logo), readFileSync(path.join(BRAND, 'logo.png')));
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logoPixels), readFileSync(path.join(BRAND, 'logo-pixel.png')));
    writeFileSync(path.join(dir, CLEO_BRAND_FONT.font), readFileSync(path.join(BRAND, 'outfit.ttf')));
    const packed = await packGameBinForPlay(data);
    writeFileSync(path.join(dir, 'game.bin'), new Uint8Array(packed.buffer));
    writeFileSync(path.join(dir, 'game.scripts.js'), `window.CLEO_GAME_SCRIPTS = { driver: ${DRIVER} };\nwindow.CLEO_GAME_MODULES = {};\n`);
    return {
        dims: built.header.dims, labels: built.header.labels.map(l => l.name), labelSource: probe.labelSource, window: built.header.defaultWindow,
        storedMB: +(built.blob.size / 1e6).toFixed(1), gameMB: +(packed.buffer.byteLength / 1e6).toFixed(1), buildS: +buildS.toFixed(1),
        warnings: probe.warnings, skipped,
    };
}

// vite-node runs this file as the script: <out> <voxels a side> <backend>
const [out, size, backend] = process.argv.slice(2);
if (out && size) console.log('MADE ' + JSON.stringify(await writeVolumeSmoke(out, Number(size), backend === 'webgpu' || backend === 'webgl2' ? backend : undefined)));
