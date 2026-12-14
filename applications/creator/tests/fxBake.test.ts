import { describe, it, expect } from 'vitest';
import { blackbodyRgb } from '../src/fx/blackbody';
import { FluidCpu, fluidDims } from '../src/fx/fluidCpu';
import { DEFAULT_FX, FX_SCHEMA, isMultiView, normaliseFx, type FxParams } from '../src/fx/fxParams';
import { BAKE_PRESETS } from '../src/fx/fxPresets';
import { bakeFrame, exportFx, generateFx, litFrom } from '../src/fx/generateFx';
import { bakeFireLut, renderTile, viewBasis } from '../src/fx/volumeRender';
import { planViewAtlas } from '../src/fx/flipbook';

// The research pass: physical fire colour, the Nguyen temperature model, chromatic extinction, and the
// Bake tab's extra outputs (six-way lightmaps, motion vectors, emission).

const small = (p: Partial<FxParams> = {}): FxParams =>
  normaliseFx({ ...DEFAULT_FX, regionSize: [2, 2, 2], voxelSize: 0.1, pressureIterations: 12, ...p });

/** A ball of still smoke in the middle of the grid. */
const smokeBall = (p: FxParams) => {
  const f = new FluidCpu(fluidDims(p));
  const { nx, ny, nz } = f.dims;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const r = Math.hypot(x - (nx - 1) / 2, y - (ny - 1) / 2, z - (nz - 1) / 2);
    if (r < nx * 0.35) f.density[f.index(x, y, z)] = 1.5;
  }
  return f;
};
const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe('physical blackbody', () => {
  it('reads white at the adapted white point and red when cool, brightening with temperature', () => {
    const white = blackbodyRgb(1800, 1800);
    expect(Math.abs(white[0] - white[2])).toBeLessThan(0.05);
    expect(lum(white)).toBeCloseTo(1, 1);
    const cool = blackbodyRgb(900, 1800);
    expect(cool[0]).toBeGreaterThan(cool[1] * 1.5);
    expect(cool[1]).toBeGreaterThan(cool[2]);
    let last = 0;
    for (let k = 800; k <= 1800; k += 100) { const l = lum(blackbodyRgb(k, 1800)); expect(l).toBeGreaterThan(last); last = l; }
  });

  it('bakes the LUT from it: dark red at the bottom, pale yellow at the top, orange between, never pink', () => {
    const lut = bakeFireLut({ ...DEFAULT_FX, fireColorMode: 'blackbody', blackbodyMin: 900, blackbodyMax: 1800 });
    expect(lut[0]).toBeGreaterThan(lut[2]);
    const at = (i: number) => [lut[i * 4], lut[i * 4 + 1], lut[i * 4 + 2]];
    // The eye adapts to a white hotter than the flame (FIRE_WHITE_SCALE): the hottest is warm, not white.
    const top = at(255);
    expect(top[0]).toBeCloseTo(1, 6);
    expect(top[1]).toBeGreaterThan(0.7);
    expect(top[2]).toBeLessThan(top[1]);
    // Orange through the body: blue well below green (adapted to the hottest alone, it read pink).
    for (const i of [128, 192]) { const c = at(i); expect(c[0]).toBeGreaterThan(c[1]); expect(c[2]).toBeLessThan(c[1] * 0.75); }
  });
});

describe('Nguyen temperature model', () => {
  it('never heats past the maximum temperature', () => {
    const p = small({ maxTemperature: 1.2, heatRelease: 6, burnRate: 6, fuel: 4, heat: 0 });
    const f = new FluidCpu(fluidDims(p));
    for (let i = 0; i < 20; i++) f.step(p, p.frameTime / p.substeps);
    expect(Math.max(...Array.from(f.temperature))).toBeLessThanOrEqual(1.2 + 1e-4 + p.heat);
  });
});

describe('shading', () => {
  it('a white absorption colour renders exactly like scalar extinction', () => {
    const p = small();
    const f = smokeBall(p);
    const lut = bakeFireLut(p);
    const a = new Uint8Array(32 * 32 * 4), b = new Uint8Array(32 * 32 * 4);
    renderTile(f, { ...p, absorptionColor: [1, 1, 1, 1] }, a, 32, lut);
    renderTile(f, { ...p, absorptionColor: undefined as unknown as FxParams['absorptionColor'] }, b, 32, lut);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('a warm absorption colour lets red through thin smoke more than blue', () => {
    const p = small({ smokeColor: [1, 1, 1, 1], ambient: 1 });
    const f = smokeBall(p);
    const out = new Uint8Array(32 * 32 * 4);
    renderTile(f, { ...p, absorptionColor: [0.425, 0.36, 0.3, 1] }, out, 32, bakeFireLut(p));
    let r = 0, b = 0;
    for (let i = 0; i < 32 * 32; i++) if (out[i * 4 + 3] > 10) { r += out[i * 4]; b += out[i * 4 + 2]; }
    expect(r).toBeGreaterThan(b);
  });
});

describe('bake outputs', () => {
  it('a six-way light from the right lights the right half of the tile', () => {
    const p = small({ absorption: 3 });
    const f = smokeBall(p);
    const b = viewBasis(f.dims, p.view, p.yaw);
    const out = new Uint8Array(32 * 32 * 4);
    renderTile(f, litFrom(p, b.right), out, 32, bakeFireLut(p), 'light');
    let left = 0, right = 0;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const k = (y * 32 + x) * 4;
      if (out[k + 3] < 10) continue;
      if (x < 16) left += out[k]; else right += out[k];
    }
    expect(right).toBeGreaterThan(left * 1.3);
  });

  it('motion vectors of rising smoke read upward', () => {
    const p = small();
    const f = smokeBall(p);
    f.v.fill(20);
    const out = new Uint8Array(32 * 32 * 4);
    renderTile(f, p, out, 32, bakeFireLut(p), 'motion');
    let g = 0, n = 0;
    for (let i = 0; i < 32 * 32; i++) if (out[i * 4 + 3] > 10) { g += out[i * 4 + 1]; n++; }
    expect(n).toBeGreaterThan(0);
    expect(g / n).toBeGreaterThan(140);
  });

  it('exports every output it baked, and notes the conventions in the sidecar', async () => {
    const p = small({ frames: 2, warmup: 1, loopBlend: 0, tileSize: 64, bakeSixWay: true, bakeMotion: true, bakeEmission: true });
    const out = await generateFx(p);
    expect(Object.keys(out.outputs).sort()).toEqual(['color', 'emission', 'motion', 'sixWayNeg', 'sixWayPos']);
    const files = await exportFx(out, p, 'fire');
    const names = files.map(f => f.name);
    for (const n of ['fire_flipbook.png', 'fire_6way_pos.png', 'fire_6way_neg.png', 'fire_motion.png', 'fire_emission.png']) expect(names).toContain(n);
    const meta = JSON.parse(new TextDecoder().decode(files.find(f => f.name === 'fire.json')!.bytes));
    expect(JSON.stringify(meta)).toContain('6way_pos');
    expect(JSON.stringify(meta)).toContain('motionScale');
  });

  it('tells Studio the tile\'s size in metres and where the effect\'s foot stands in it', async () => {
    // A 1 x 2 x 1 m region from the front: a square tile framed round its height (2% spare), its floor near the bottom.
    const square = bakeFrame(small({ regionSize: [1, 2, 1], view: 'front' }), {});
    expect(square.size).toEqual([2.04, 2.04]);
    expect(square.pivot[0]).toBe(0.5);
    expect(square.pivot[1]).toBeCloseTo(0.5 - 1 / 2.04, 4);
    // A tall tile is as tall, half as wide.
    expect(bakeFrame(small({ regionSize: [1, 2, 1], view: 'front', tileAspect: 'tall' }), {}).size).toEqual([1.02, 2.04]);
    // Seen from above, the foot is the middle of the picture.
    expect(bakeFrame(small({ regionSize: [1, 2, 1], view: 'top' }), {}).pivot).toEqual([0.5, 0.5]);
    // The sidecar carries it, and whether the effect glows (a lit sprite effect casts no shadow then).
    const p = small({ frames: 1, warmup: 0, loopBlend: 0, tileSize: 64 });
    const files = await exportFx(await generateFx(p), p, 'puff');
    const meta = JSON.parse(new TextDecoder().decode(files.find(f => f.name === 'puff.json')!.bytes));
    expect(meta.output.frame).toEqual(bakeFrame(p, {}));
    expect(typeof meta.output.glows).toBe('boolean');
  });

  it('bakes only the colour flipbook by default', async () => {
    const out = await generateFx(small({ frames: 1, warmup: 0, loopBlend: 0, tileSize: 64 }));
    expect(Object.keys(out.outputs)).toEqual(['color']);
  });
});

describe('multi-view bakes', () => {
  const views = (p: Partial<FxParams> = {}) =>
    small({ frames: 2, warmup: 1, loopBlend: 0, tileSize: 64, viewRing: 4, viewTop: true, emitterPosition: [0.3, 0.4, 0.1], ...p });

  it('pack every view of every frame, view after view, and play a view\'s frames in the sidecar', async () => {
    const p = views();
    const out = await generateFx(p);
    expect(out.views).toMatchObject({ count: 5, framesPerView: 2, set: { ring: 4, ring45: false, top: true, yaw: 0 } });
    expect(out.frames).toHaveLength(10);
    expect(out.layout.columns * out.layout.rows).toBeGreaterThanOrEqual(10);
    const files = await exportFx(out, p, 'plume');
    const meta = JSON.parse(new TextDecoder().decode(files.find(f => f.name === 'plume.json')!.bytes));
    expect(meta.output.frames).toBe(2);
    expect(meta.output.particleFlipbook.frames).toBe(2);
    expect(meta.output.views).toMatchObject({ ring: 4, ring45: false, top: true, yaw: 0, count: 5, framesPerView: 2, order: 'view-major' });
  });

  it('render view 0 exactly as a one-view bake of the same camera and framing', async () => {
    const p = views({ view: 'side' });
    const out = await generateFx(p);
    const dims = fluidDims(normaliseFx(p));
    // The shared framing: the widest of the views, which every view of the bake keeps.
    const half = Math.max(...[[90, 0], [180, 0], [270, 0], [0, 0], [90, 90]].map(([yaw, pitch]) => viewBasis(dims, 'angle', yaw, 1, pitch).half));
    const one = await generateFx(small({ frames: 2, warmup: 1, loopBlend: 0, tileSize: 64, emitterPosition: [0.3, 0.4, 0.1], view: 'side', viewHalf: half }));
    expect(out.frames[0]).toEqual(one.frames[0]);
    expect(out.frames[1]).toEqual(one.frames[1]);
    // The top view is another picture of the same frame.
    expect(out.frames[8]).not.toEqual(out.frames[0]);
  });

  it('lower the tile size until the views fit one atlas, and refuse what cannot fit', () => {
    expect(planViewAtlas(1, 32, 128)).toMatchObject({ tile: 128, reduced: false });
    const nine = planViewAtlas(9, 64, 512)!;
    expect(Math.max(nine.layout.width, nine.layout.height)).toBeLessThanOrEqual(4096);
    expect(nine.reduced).toBe(true);
    // The most the Bake tab allows (17 views of 256 frames) fits at 64 px; only more could not.
    expect(planViewAtlas(17, 256, 512)).toMatchObject({ tile: 64 });
    expect(planViewAtlas(100, 256, 512)).toBeNull();
  });

  it('from every angle: N x N views over the hemisphere, framed alike, named in the sidecar for the engine to blend', async () => {
    const p = small({ frames: 1, warmup: 1, loopBlend: 0, tileSize: 64, viewOctahedral: 4, viewRing: 8, viewTop: true });
    expect(isMultiView(p)).toBe(true);
    const out = await generateFx(p);
    // The rings and the top are not baked beside it: the octahedral set is the whole of the views.
    expect(out.views).toMatchObject({ count: 16, framesPerView: 1, set: { octahedral: 4 } });
    expect(out.frames).toHaveLength(16);
    const files = await exportFx(out, p, 'puff');
    const meta = JSON.parse(new TextDecoder().decode(files.find(f => f.name === 'puff.json')!.bytes));
    expect(meta.output.views).toMatchObject({ octahedral: 4, count: 16, framesPerView: 1, order: 'view-major' });
    // A view from above is not a view from the side.
    expect(out.frames[5]).not.toEqual(out.frames[0]);
    // Gas only, and only the sides it offers.
    expect(normaliseFx({ ...DEFAULT_FX, medium: 'liquid', viewOctahedral: 6 } as FxParams).viewOctahedral).toBe(0);
    expect(normaliseFx({ ...DEFAULT_FX, viewOctahedral: 5 } as FxParams).viewOctahedral).toBe(0);
    expect(normaliseFx({ ...DEFAULT_FX, viewOctahedral: 8, tileAspect: 'tall' } as FxParams).tileAspect).toBe('square');
  });

  it('are gas only, square, and never start from the top', () => {
    const liquid = normaliseFx({ ...DEFAULT_FX, medium: 'liquid', viewRing: 8, viewTop: true } as FxParams);
    expect([liquid.viewRing, liquid.viewTop]).toEqual([1, false]);
    const gas = normaliseFx({ ...DEFAULT_FX, viewRing: 4, tileAspect: 'tall', view: 'top' } as FxParams);
    expect([gas.tileAspect, gas.view]).toEqual(['square', 'front']);
    expect(normaliseFx({ ...DEFAULT_FX, viewRing: 3 } as FxParams).viewRing).toBe(1);
  });
});

describe('the Bake tab', () => {
  it('holds the flipbook and output sections, and its presets touch only them', () => {
    const bake = FX_SCHEMA.filter(g => g.side === 'bake');
    expect(bake.map(g => g.title)).toEqual(['Flipbook', 'Outputs']);
    const keys = new Set(bake.flatMap(g => g.specs.map(s => s.key)));
    expect(keys.has('warmup')).toBe(true);
    for (const preset of BAKE_PRESETS) for (const k of Object.keys(preset.values)) expect(keys.has(k), `${preset.label}: ${k}`).toBe(true);
  });
});
