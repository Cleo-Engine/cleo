// Makes what tools/scanSmoke.mjs shows: a synthetic site survey (a .las of `points` million points: rolling ground,
// buildings, trees, at survey coordinates half a million metres from zero) and a synthetic capture (a splat .ply of
// `splats` thousand splats with third degree harmonics), taken through the import's own steps (probe, octree, splat
// parts) and published into a small web application beside a mesh and a pane of glass.
//
// Every file is made here: nothing is downloaded and nothing is kept in the repository.
//
// Run through vite-node with Studio's vitest config (its aliases): see scanSmoke.mjs.
import { closeSync, existsSync, mkdirSync, openAsBlob, openSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { packDataBinForPlay } from '../../applications/studio/src/features/publish/pack';
import { playerFeaturesFor, playerFilesFor, withModulePreloads, type PlayerBuild } from '../../applications/studio/src/features/publish/playerManifest';
import { selectShaders } from '../../applications/studio/src/features/publish/shaderSelection';
import { probeScan } from '../../applications/studio/src/utils/scans/probe';
import { buildPointCloud } from '../../applications/studio/src/utils/scans/octreeBuild';
import { buildSplats } from '../../applications/studio/src/utils/scans/splatEncode';
import { scanChecks } from '../../applications/studio/src/utils/scans/checks';
import { programModules } from '../../src/graphics/render/programs';
import { enabledFeatures } from '../../src/modules/catalog';
import { Geometry } from '../../src/core/geometry';
import { Material } from '../../src/graphics/material';
import { serializeGeometry } from '../../src/graphics/model';
import { SH_C0 } from '../../src/splats/sh';
import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, fillAppPage } from '../../src/core/screens/cleoPage';

const ROOT = path.resolve(__dirname, '../..');
const PLAYER = path.join(ROOT, 'applications/studio/public/player');
const BRAND = path.join(ROOT, 'applications/studio/public/brand');

/** A cheap repeatable random sequence. */
function random(seed: number): () => number {
    let s = seed >>> 0;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

const SIZE = 300; // metres a side
const height = (x: number, y: number) => 4 * Math.sin(x * 0.025) * Math.cos(y * 0.02) + 1.5 * Math.sin(x * 0.07 + y * 0.05);
const BUILDINGS = [[40, 60, 30, 20, 14], [110, 50, 24, 40, 22], [200, 90, 36, 26, 10], [80, 180, 50, 18, 16], [210, 210, 22, 22, 30]];

/** A LAS 1.4 (format 7: colour, 36 bytes a point) survey, Z up, written a block at a time. */
export function writeSurvey(file: string, count: number): void {
    const HEAD = 375, REC = 36, scale = 0.001, offset = [500000, 4100000, 0];
    const head = new DataView(new ArrayBuffer(HEAD));
    'LASF'.split('').forEach((c, i) => head.setUint8(i, c.charCodeAt(0)));
    head.setUint8(24, 1); head.setUint8(25, 4);
    head.setUint16(94, HEAD, true); head.setUint32(96, HEAD, true); head.setUint32(100, 0, true);
    head.setUint8(104, 7); head.setUint16(105, REC, true);
    for (let a = 0; a < 3; a++) { head.setFloat64(131 + a * 8, scale, true); head.setFloat64(155 + a * 8, offset[a], true); }
    const max = [offset[0] + SIZE, offset[1] + SIZE, 60], min = [offset[0], offset[1], -10];
    for (let a = 0; a < 3; a++) { head.setFloat64(179 + a * 16, max[a], true); head.setFloat64(187 + a * 16, min[a], true); }
    head.setUint32(247, count, true);
    const fd = openSync(file, 'w');
    writeSync(fd, new Uint8Array(head.buffer));
    const r = random(7), BLOCK = 200_000;
    const trees = Array.from({ length: 160 }, () => [r() * SIZE, r() * SIZE, 2 + r() * 3, 5 + r() * 6]);
    for (let done = 0; done < count; done += BLOCK) {
        const n = Math.min(BLOCK, count - done);
        const v = new DataView(new ArrayBuffer(n * REC));
        for (let i = 0; i < n; i++) {
            let x = r() * SIZE, y = r() * SIZE, z = 0, c: number[], cls = 2, k = r();
            if (k < 0.55) { z = height(x, y); const g = 0.8 + 0.2 * r(); c = x % 60 < 5 ? [95 * g, 95 * g, 100 * g] : [120 * g, 105 * g, 70 * g]; if (x % 60 < 5) cls = 11; }
            else if (k < 0.85) {
                const b = BUILDINGS[Math.floor(r() * BUILDINGS.length)], side = r();
                const base = height(b[0] + b[2] / 2, b[1] + b[3] / 2);
                cls = 6;
                if (side < 0.35) { x = b[0] + r() * b[2]; y = b[1] + r() * b[3]; z = base + b[4]; c = [170, 80, 60]; }
                else {
                    const u = r() * 2 * (b[2] + b[3]);
                    if (u < b[2]) { x = b[0] + u; y = b[1]; } else if (u < b[2] + b[3]) { x = b[0] + b[2]; y = b[1] + u - b[2]; }
                    else if (u < 2 * b[2] + b[3]) { x = b[0] + u - b[2] - b[3]; y = b[1] + b[3]; } else { x = b[0]; y = b[1] + u - 2 * b[2] - b[3]; }
                    z = base + r() * b[4];
                    // Windows, so the walls carry detail to look for up close.
                    const window = z % 3.2 > 1.2 && (x + y) % 3 > 1.4;
                    c = window ? [60, 80, 110] : [205, 195, 175];
                }
            } else {
                const t = trees[Math.floor(r() * trees.length)], th = r() * Math.PI * 2, ph = Math.acos(2 * r() - 1);
                x = Math.min(SIZE, Math.max(0, t[0] + t[2] * Math.sin(ph) * Math.cos(th)));
                y = Math.min(SIZE, Math.max(0, t[1] + t[2] * Math.sin(ph) * Math.sin(th)));
                z = height(t[0], t[1]) + t[3] + t[2] * Math.cos(ph);
                cls = 5; c = [50 + 40 * r(), 110 + 50 * r(), 45];
            }
            const o = i * REC;
            v.setInt32(o, Math.round(x / scale), true); v.setInt32(o + 4, Math.round(y / scale), true); v.setInt32(o + 8, Math.round(z / scale), true);
            v.setUint16(o + 12, Math.round(8000 + 40000 * r()), true);
            v.setUint8(o + 16, cls);
            for (let a = 0; a < 3; a++) v.setUint16(o + 30 + a * 2, Math.round(c![a]) * 257, true);
        }
        writeSync(fd, new Uint8Array(v.buffer));
    }
    closeSync(fd);
}

/**
 * A capture as photographs give one: Y down, log scales, logit opacities, third degree harmonics. A 1 m ball of flat
 * splats lying on its surface, its harmonics a red sheen toward +X and a blue one away from it, over a disc of ground.
 */
export function writeCapture(file: string, count: number): void {
    const rest = 45, names = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', ...Array.from({ length: rest }, (_, i) => `f_rest_${i}`),
        'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
    const head = `ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${names.map(n => `property float ${n}\n`).join('')}end_header\n`;
    const fd = openSync(file, 'w');
    writeSync(fd, head);
    const r = random(11), W = names.length, BLOCK = 50_000;
    for (let done = 0; done < count; done += BLOCK) {
        const n = Math.min(BLOCK, count - done);
        const f = new Float32Array(n * W);
        for (let i = 0; i < n; i++) {
            const o = i * W, ball = r() < 0.7;
            let p: number[], normal: number[], color: number[];
            if (ball) {
                const u = 2 * r() - 1, th = r() * Math.PI * 2, s = Math.sqrt(1 - u * u);
                normal = [s * Math.cos(th), u, s * Math.sin(th)];
                p = normal; // 1 m radius, centre at the origin
                const check = (Math.floor(th / Math.PI * 8) + Math.floor((u + 1) * 5)) % 2;
                color = check ? [0.85, 0.8, 0.7] : [0.25, 0.4, 0.35];
            } else {
                const a = r() * Math.PI * 2, d = 2.2 * Math.sqrt(r());
                p = [d * Math.cos(a), 1.02, d * Math.sin(a)]; // Y down: the ground is below, at +1
                normal = [0, 1, 0];
                color = (Math.floor(p[0] * 2) + Math.floor(p[2] * 2)) & 1 ? [0.45, 0.42, 0.38] : [0.6, 0.57, 0.5];
            }
            f.set(p, o);
            for (let c = 0; c < 3; c++) f[o + 3 + c] = (color[c] - 0.5) / SH_C0;
            // Coefficient 3 (x) of band 1, channel-major: red up and blue down toward +X. A little of band 3, so every band is used.
            if (ball) { f[o + 6 + 2] = -0.5; f[o + 6 + 30 + 2] = 0.5; f[o + 6 + 14] = 0.1; }
            const at = o + 6 + rest;
            f[at] = 3; // about 0.95
            const size = Math.sqrt((4 * Math.PI) / (count * 0.7)) * 0.9;
            f[at + 1] = Math.log(size); f[at + 2] = Math.log(size); f[at + 3] = Math.log(size * 0.08);
            // The quaternion that turns +Z onto the normal (the flat axis).
            const q = [1 + normal[2], -normal[1], normal[0], 0], l = Math.hypot(...q) || 1;
            f.set(l < 1e-4 ? [0, 1, 0, 0] : q.map(v => v / l), at + 4);
        }
        writeSync(fd, new Uint8Array(f.buffer));
    }
    closeSync(fd);
}

const node = (extra: any) => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], ...extra });

/** Moves the camera where the runner asks (window.SCAN_VIEW), sets what it asks on the nodes, and reports the streaming. */
const DRIVER = `function(__cleoImport, __cleoExports) {
  const cleo = __cleoImport('cleo');
  this.onUpdate = function () {
    // SMOKE_SPLAT_SORT=worker: the splats sorted in the worker even where the GPU could, to compare the two.
    cleo.SplatSorter.gpu = window.SCAN_SORT !== 'worker';
    const scene = this.scene, view = window.SCAN_VIEW, cam = scene.getNodeById('camera');
    const site = scene.getNodeById('site'), room = scene.getNodeById('room');
    if (view && view !== this.seen) {
      this.seen = view;
      const d = [0, 1, 2].map(i => view.target[i] - view.position[i]), l = Math.hypot(...d);
      cam.setPosition(view.position);
      cam.setRotation([-Math.asin(d[1] / l) * 180 / Math.PI, Math.atan2(d[0], d[2]) * 180 / Math.PI, 0]);
      Object.assign(site, view.site || {});
      Object.assign(room, view.room || {});
    }
    window.SCAN_STATS = { drawn: site.drawnPoints, loaded: site.loadedPoints, pending: site.pendingNodes + room.pendingNodes + room.stream.pending,
      nodes: site.drawn.length, splats: room.drawnSplats, splatNodes: room.drawnNodes.length, splatsLoaded: room.loadedSplats,
      sortedBy: room.sorter.order ? 'worker' : 'gpu', reads: room.stream.reads, evictions: room.stream.evictions,
      held: room.stream._held, capacity: room.stream.capacity, want: room.stream.selection.want.length, keep: room.stream.selection.keep.length, status: [site.stream.status, room.stream.status, site.stream.message, room.stream.message] };
  };
}`;

/** Write the application into `out/app`; `points` in millions, `splats` in thousands. Returns what it made. */
export async function writeScanSmoke(out: string, points: number, splats: number, backend?: 'webgl2' | 'webgpu') {
    mkdirSync(out, { recursive: true });
    const timings: Record<string, number> = {};
    const timed = async <T>(name: string, run: () => Promise<T> | T): Promise<T> => {
        const t = performance.now();
        const value = await run();
        timings[name] = Math.round(performance.now() - t) / 1000;
        return value;
    };
    const las = path.join(out, `survey-${points}m.las`), ply = path.join(out, `capture-${splats}k.ply`);
    if (!existsSync(las)) await timed('write survey', () => writeSurvey(las, Math.round(points * 1e6)));
    if (!existsSync(ply)) await timed('write capture', () => writeCapture(ply, Math.round(splats * 1e3)));
    const lasBlob = await openAsBlob(las), plyBlob = await openAsBlob(ply);

    const siteProbe = await timed('probe survey', () => probeScan(lasBlob, { name: 'survey.las' }));
    const siteChoice = { kind: 'pointCloud' as const, up: siteProbe.defaultUp, units: siteProbe.unitsHint ?? 'm' as const, centre: true, maxPoints: null, minOpacity: 0 };
    const site = await timed('build octree', () => buildPointCloud(lasBlob, siteProbe, siteChoice));
    const roomProbe = await timed('probe capture', () => probeScan(plyBlob, { name: 'capture.ply' }));
    const roomChoice = { kind: 'splats' as const, up: roomProbe.defaultUp, units: 'm' as const, centre: false, maxPoints: null, minOpacity: 1 / 255 };
    const room = await timed('build splats', () => buildSplats(plyBlob, roomProbe, roomChoice));

    const build: PlayerBuild = JSON.parse(readFileSync(path.join(PLAYER, 'build.json'), 'utf8'));
    const library = JSON.parse(readFileSync(path.join(PLAYER, build.shaders!.file), 'utf8')).modules;
    const dir = path.join(out, 'app');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const model = (material: any, geometry = Geometry.Cube(1, 1, 1)) => ({ geometry: serializeGeometry(geometry), material: material.serialize() });
    // The capture stands well above the site, so each is looked at on its own.
    const data: any = {
        version: 2, entry: 'main',
        scenes: { main: { name: 'Main', scene: node({ name: 'root', type: 'node', id: 'root', children: [
            node({ type: 'camera', name: 'Camera', id: 'camera', position: [0, 60, 200], rotation: [0, 180, 0], active: true,
                camera: { type: 'perspective', fov: 60, near: 0.1, far: 2000 } }),
            node({ type: 'node', name: 'Driver', id: 'driver' }),
            node({ type: 'light', name: 'Sun', id: 'sun', rotation: [40, 150, 0], lightType: 'directional', castShadows: false,
                light: { unit: 'photometric', color: [1, 1, 1], intensity: 20000 } }),
            node({ type: 'pointCloud', name: 'Site', id: 'site', pointCloudId: 'survey' }),
            // A red block half sunk in the cloud: each must hide the other where it is nearer.
            node({ type: 'model', name: 'Block', id: 'block', position: [-60, 8, 40], scale: [20, 20, 20], model: model(Material.PBR({ baseColor: [0.8, 0.1, 0.1], roughness: 0.8 })) }),
            node({ type: 'splats', name: 'Room', id: 'room', position: [0, 400, 0], splatsId: 'capture' }),
            // A block behind half the ball, and a pane of green glass in front of the other half.
            node({ type: 'model', name: 'Post', id: 'post', position: [-0.9, 400, 0.9], scale: [0.5, 1.6, 0.1], model: model(Material.PBR({ baseColor: [0.9, 0.8, 0.1], roughness: 0.8 })) }),
            node({ type: 'model', name: 'Pane', id: 'pane', position: [0.9, 400, 1.6], scale: [1, 1.6, 0.02],
                model: model(Material.PBR({ baseColor: [0.1, 0.9, 0.3], roughness: 0.4, opacity: 0.4 } as any, { transparent: true })) }),
        ] }) } },
        config: {
            graphics: { clearColor: [0.35, 0.4, 0.48, 1], ...(backend ? { backend } : {}) },
            render: { exposure: 1 },
            physics: { gravity: [0, -9.81, 0], backend: 'cannon', worker: 'off' },
            features: [...enabledFeatures([])].sort(),
        },
        scans: [{ kind: 'pointCloud', id: 'survey', blob: site.blob }, { kind: 'splats', id: 'capture', blob: room.blob }],
        shaderLibrary: selectShaders(library, { programs: undefined, programModules: programModules(), webgl2: true, leaveOut: new Set() }),
    };
    const parts = playerFeaturesFor(data.config, build);
    const files = playerFilesFor(build, parts);
    for (const f of files) {
        mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        writeFileSync(path.join(dir, f), readFileSync(path.join(PLAYER, f)));
    }
    writeFileSync(path.join(dir, 'index.html'), fillAppPage(withModulePreloads(readFileSync(path.join(PLAYER, 'index.html'), 'utf8'), build, files), { name: 'Scan Smoke', version: '1.0.0' }));
    mkdirSync(path.join(dir, 'cleo'), { recursive: true });
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logo), readFileSync(path.join(BRAND, 'logo.png')));
    writeFileSync(path.join(dir, CLEO_LOGO_FILES.logoPixels), readFileSync(path.join(BRAND, 'logo-pixel.png')));
    writeFileSync(path.join(dir, CLEO_BRAND_FONT.font), readFileSync(path.join(BRAND, 'outfit.ttf')));
    const packed = await timed('pack', () => packDataBinForPlay(data));
    writeFileSync(path.join(dir, 'data.bin'), new Uint8Array(packed.buffer));
    writeFileSync(path.join(dir, 'app.scripts.js'), `window.CLEO_APP_SCRIPTS = { driver: ${DRIVER} };\nwindow.CLEO_APP_MODULES = {};\n`);
    const header = site.header;
    return {
        survey: { count: siteProbe.count, fileMB: Math.round(statSync(las).size / 1e6), origin: header.origin, up: siteProbe.defaultUp, nodes: header.nodes.count.length,
                  largest: Math.max(...header.nodes.count), storedMB: Math.round(site.blob.size / 1e6), classes: header.classes, checks: scanChecks(siteProbe, siteChoice) },
        capture: { count: room.header.count, degree: room.header.shDegree, up: roomProbe.defaultUp, storedMB: Math.round(room.blob.size / 1e6), checks: scanChecks(roomProbe, roomChoice) },
        dataMB: Math.round(packed.buffer.byteLength / 1e6), timings, peakMB: Math.round(process.memoryUsage().rss / 1e6),
    };
}

// vite-node runs this file as the script: <out> <points M> <splats k> <backend>
const [out, points, splats, backend] = process.argv.slice(2);
// Only when run as the script (tools/remoteSmoke/pack.ts imports the writers).
if (out && points && /scanSmoke[\\/]pack/.test(process.argv[1] ?? '')) console.log('MADE ' + JSON.stringify(await writeScanSmoke(out, Number(points), Number(splats), backend === 'webgpu' || backend === 'webgl2' ? backend : undefined)));
