// The prototype behind "reports/Map tiles and satellite imagery for Cleo.md": a tile map as a scene script, on the
// engine's public API with no engine change. It has the shape of tools/viewSmoke/scenes.ts. To run it, copy
// tools/viewSmoke.mjs and tools/viewSmoke/pack.ts, point them at this file, add 'basic' to the programs in pack.ts, set
// `autoExposureEnabled: false` in config.render, and give the `bound` scene its data source in config:
//
//   data: { sources: [{ id: 's2', name: 'Sentinel-2 passes', transport: 'http', pollSeconds: 3600, format: 'json',
//     records: 'features', key: 'collection', time: 'properties.datetime',
//     url: 'https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items?bbox=-112.2,36.0,-112.0,36.2&limit=1&sortby=-properties.datetime&query=%7B%22eo%3Acloud_cover%22%3A%7B%22lt%22%3A20%7D%7D',
//     fields: [{ name: 'captured', path: 'properties.datetime', type: 'string' }] }] }

export interface SmokeScene { name: string; dimension?: '2D'; children: any[]; script?: string; settle?: number }
export const node = (type: string, id: string, extra: any = {}) =>
    ({ type, name: id, id, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], variables: {}, ...extra });

/** A tile map as a scene script: what the engine's public API can do today, with no engine change. */
const MAP = (o: any) => `
const date = scene.getNodeById('map')?.getVariable('date') ?? '';
if (first || (date && date !== this.date)) {
  this.date = date; this.old = this.map && this.map.S ? this.map : null; this.swaps = (this.swaps ?? -1) + 1;
  const O = ${JSON.stringify(o)}, R = 6378137, C = 2 * Math.PI * R, rad = Math.PI / 180, k = Math.cos(O.lat * rad);
  const mx = O.lon * rad * R, my = R * Math.asinh(Math.tan(O.lat * rad)), S = { tiles: new Map(), heights: new Map(), busy: 0, fetches: 0, bytes: 0, buildMs: [], decodeMs: [], failed: 0, started: performance.now(), done: 0 };
  const T = cleo.TextureManager.Instance, N = 32, url = (t, z, x, y) => t.replace('{z}', z).replace('{x}', x).replace('{y}', y);
  const get = async u => { S.fetches++; const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u); const b = await r.blob(); S.bytes += b.size; return b; };
  const heights = (z, x, y) => { const id = z + '/' + x + '/' + y; let h = S.heights.get(id);
    if (!h) S.heights.set(id, h = get(url(O.terrain, z, x, y)).then(async b => {
      const t0 = performance.now(), bmp = await createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d', { willReadFrequently: true }); c.drawImage(bmp, 0, 0);
      const d = c.getImageData(0, 0, bmp.width, bmp.height).data, n = bmp.width, out = new Float32Array(n * n);
      for (let i = 0; i < out.length; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
      S.decodeMs.push(performance.now() - t0); return { n, out }; }));
    return h; };
  // A tile's square in the scene: metres east (x) and south (z) of the map's origin, true at its latitude.
  const square = (z, x, y) => { const s = C / 2 ** z; return { x: (-C / 2 + x * s - mx) * k, z: (my - (C / 2 - y * s)) * k, s: s * k }; };
  const mesh = (z, x, y, h) => { const q = square(z, x, y), P = [], M = [], U = [], I = [], n = N + 1, t0 = performance.now();
    const hz = Math.min(z, O.terrainMax), f = 2 ** (z - hz), ox = (x % f) / f, oy = (y % f) / f;
    const at = (u, v) => { if (!h) return 0; const a = Math.min(h.n - 1, Math.max(0, (ox + u / f) * h.n - 0.5)), b = Math.min(h.n - 1, Math.max(0, (oy + v / f) * h.n - 0.5)), i = Math.min(h.n - 2, a | 0), j = Math.min(h.n - 2, b | 0), p = a - i, r = b - j, H = h.out, w = h.n;
      return (H[j * w + i] * (1 - p) + H[j * w + i + 1] * p) * (1 - r) + (H[(j + 1) * w + i] * (1 - p) + H[(j + 1) * w + i + 1] * p) * r - O.base; };
    const e = 1 / N, step = q.s / N;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const u = i * e, v = j * e, X = (u - 0.5) * q.s, Z = (v - 0.5) * q.s, wx = X + q.x + q.s / 2, wz = Z + q.z + q.s / 2;
      P.push(X, at(u, v) - (O.curve ? (wx * wx + wz * wz) / (2 * R) : 0), Z);
      const nx = at(u - e, v) - at(u + e, v), nz = at(u, v - e) - at(u, v + e), l = Math.hypot(nx, 2 * step, nz); M.push(nx / l, 2 * step / l, nz / l); U.push(u, 1 - v); }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * n + i, b = a + n; I.push(a, b, a + 1, a + 1, b, b + 1); }
    if (O.skirts !== false && h) { const edge = (list, flip) => { const base = P.length / 3; for (const a of list) { P.push(P[a * 3], P[a * 3 + 1] - q.s * 0.06, P[a * 3 + 2]); M.push(M[a * 3], M[a * 3 + 1], M[a * 3 + 2]); U.push(U[a * 2], U[a * 2 + 1]); }
        for (let i = 0; i < N; i++) { const a = list[i], b = list[i + 1], c = base + i, d = c + 1; flip ? I.push(a, b, c, b, d, c) : I.push(a, c, b, b, c, d); } };
      const r = [...Array(n).keys()]; edge(r, true); edge(r.map(i => N * n + i), false); edge(r.map(i => i * n), false); edge(r.map(i => i * n + N), true); }
    const g = new cleo.Geometry(new Float32Array(P), new Float32Array(M), new Float32Array(U), [], [], new Uint32Array(I)); S.buildMs.push(performance.now() - t0); return { g, q }; };
  const load = async t => { t.state = 'loading'; S.busy++;
    try {
      const hz = Math.min(t.z, O.terrainMax ?? 0), f = 2 ** (t.z - hz);
      const [img0, h] = await Promise.all([get(url(O.imagery.replace('{date}', String(date).slice(0, 10)), t.z, t.x, t.y)), O.terrain ? heights(hz, Math.floor(t.x / f), Math.floor(t.y / f)) : null]);
      let img = img0;
      if (O.under) { const u = await get(url(O.under, t.z, t.x, t.y)), [a, b] = await Promise.all([createImageBitmap(u), createImageBitmap(img0)]), c = new OffscreenCanvas(256, 256), g2 = c.getContext('2d'); g2.drawImage(a, 0, 0); g2.drawImage(b, 0, 0); img = await c.convertToBlob({ type: 'image/png' }); }
      const tex = T.addTextureFromBlob(img, { wrapping: 'clamp', mipMap: true, anisotropy: 8 }); if (!await tex.loaded) throw new Error('image');
      const { g, q } = mesh(t.z, t.x, t.y, h);
      const m = new cleo.ModelNode('__tile' + t.id, new cleo.Model(g, O.lit ? cleo.Material.PBR({ baseColor: [1, 1, 1], textures: { baseColorTexture: tex.id }, roughness: 1, metallic: 0 }) : cleo.Material.Basic({ color: [1, 1, 1], texture: tex.id })));
      m.castShadows = false; m.setPosition([q.x + q.s / 2, 0, q.z + q.s / 2]); m.visible = false; scene.addNode(m); t.node = m; t.state = 'ready';
    } catch (e) { t.state = 'failed'; S.failed++; S.lastError = String(e); }
    S.busy--; };
  const tile = (z, x, y) => { const id = z + '/' + x + '/' + y; let t = S.tiles.get(id); if (!t) S.tiles.set(id, t = { id, z, x, y, state: 'new', q: square(z, x, y) }); return t; };
  const p = O.pitch * rad, tv = Math.tan(O.fov * rad / 2), th = tv * 16 / 9, F = [0, -Math.sin(p), -Math.cos(p)], Up = [0, Math.cos(p), -Math.sin(p)], E = O.eye, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const planes = [F.map((v, i) => v * tv + Up[i]), F.map((v, i) => v * tv - Up[i]), F.map((v, i) => v * th + [1, 0, 0][i]), F.map((v, i) => v * th - [1, 0, 0][i])];
  const lo = O.terrain ? O.minH - O.base : 0, hi = O.terrain ? O.maxH - O.base : 0;
  const seen = q => { const c = []; for (const X of [q.x, q.x + q.s]) for (const Y of [lo, hi]) for (const Z of [q.z, q.z + q.s]) c.push([X - E[0], Y - E[1], Z - E[2]]); return planes.every(n => c.some(v => dot(n, v) > 0)); };
  const far = q => Math.hypot(Math.max(q.x - E[0], 0, E[0] - q.x - q.s), Math.max(E[1] - hi, 0), Math.max(q.z - E[2], 0, E[2] - q.z - q.s));
  const px = 720 / (2 * tv);
  this.map = { S, tick: () => {
    const draw = [], want = [];
    const visit = t => { if (!seen(t.q)) return; const d = far(t.q); if (d > O.far) return;
      if (t.state === 'new') want.push([t, t.z, d]);
      const fine = t.z >= O.maxZ || (t.q.s / 256) * px / Math.max(d, 1) <= (O.targetPx ?? 1);
      if (fine) { if (t.state === 'ready') draw.push(t); return; }
      const kids = [0, 1, 2, 3].map(i => tile(t.z + 1, t.x * 2 + (i & 1), t.y * 2 + (i >> 1))), inView = kids.filter(c => seen(c.q) && far(c.q) <= O.far);
      // Replace: the parent stays until every child in view can be drawn.
      if (t.state !== 'ready' || inView.every(c => c.state === 'ready')) { for (const c of inView) visit(c); }
      else { draw.push(t); for (const c of inView) if (c.state === 'new') want.push([c, c.z, far(c.q)]); } };
    const z0 = O.minZ, n0 = 2 ** z0, cx = Math.floor((O.lon + 180) / 360 * n0), cy = Math.floor((1 - my / (C / 2)) / 2 * n0);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) visit(tile(z0, cx + i, cy + j));
    want.sort((a, b) => a[1] - b[1] || a[2] - b[2]); for (const [t] of want) { if (S.busy >= 12) break; if (t.state === 'new') void load(t); }
    const on = new Set(draw); for (const t of S.tiles.values()) if (t.node) t.node.visible = on.has(t);
    if (!want.length && !S.busy && draw.length) S.done ||= Math.round(performance.now() - S.started); else S.done = 0;
    return draw; } };
}
const draw = this.map.tick();
if (this.old) { if (this.map.S.done) { for (const t of this.old.S.tiles.values()) if (t.node) { const id = t.node.model.materials[0].textures.get('texture'); scene.removeNode(t.node); t.node.dispose(); cleo.TextureManager.Instance.removeTexture(id); } this.old = null; } else for (const t of draw) t.node.visible = false; }
const S = this.map.S, avg = l => l.length ? +(l.reduce((a, b) => a + b, 0) / l.length).toFixed(2) : 0;
this.report = { date: this.date, swaps: this.swaps, tiles: draw.length, zooms: draw.length ? Math.min(...draw.map(t => t.z)) + '-' + Math.max(...draw.map(t => t.z)) : '', kept: [...S.tiles.values()].filter(t => t.node).length, fetches: S.fetches, MB: +(S.bytes / 1048576).toFixed(1), meshMs: avg(S.buildMs), decodeMs: avg(S.decodeMs), failed: S.failed, lastError: S.lastError, settledMs: S.done };
`;
const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const cam = (o: any) => node('camera', 'camera', { position: o.eye, rotation: [o.pitch, 180, 0], active: true, camera: { type: 'perspective', fov: o.fov, near: o.near ?? 5, far: o.far * 1.2 } });
const sun = node('light', 'sun', { rotation: [35, 100, 0], lightType: 'directional', castShadows: false, light: { unit: 'photometric', color: [1, 0.95, 0.88], intensity: 20000 } });
const canyon = { lat: 36.06, lon: -112.14, base: 2100, minH: 650, maxH: 2800, imagery: USGS, maxZ: 16, minZ: 8, terrain: TERRARIUM, terrainMax: 14, curve: true, fov: 50, eye: [0, 1300, 3000], pitch: 18, far: 60000 };
const scene = (name: string, o: any, settle = 25): SmokeScene => ({ name, settle, script: MAP(o), children: [cam(o), sun] });
export const SCENES: SmokeScene[] = [
    scene('canyon', canyon, 14),
    scene('canyonLit', { ...canyon, lit: true }, 12),
    { name: 'bound', settle: 12, script: MAP({ lat: 36.2, lon: -112.14, imagery: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/{date}/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png', under: USGS, maxZ: 12, minZ: 8, terrain: TERRARIUM, terrainMax: 14, curve: true, base: 2100, minH: 650, maxH: 2800, fov: 50, eye: [0, 9000, 22000], pitch: 28, far: 90000 }),
        children: [cam({ eye: [0, 9000, 22000], pitch: 28, fov: 50, far: 90000 }), sun, node('node', 'map', { variables: { date: { type: 'string', value: '' } }, children: [
            node('dataBinding', 'latestPass', { source: 's2', field: 'captured', property: 'variables.date.value', target: 'parent', enabled: true, mapping: { kind: 'direct' } })] })] },
    scene('canyonNoSkirts', { ...canyon, skirts: false }),
    scene('straightDown', { ...canyon, terrain: undefined, eye: [0, 6000, 0], pitch: 89.9, far: 30000 }, 12),
    scene('dated', { lat: 36.06, lon: -112.14, imagery: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/2026-11-15/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg', maxZ: 9, minZ: 4, fov: 50, eye: [0, 500000, 300000], pitch: 50, far: 3000000, near: 1000 }, 12),
];
