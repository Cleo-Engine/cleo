import { describe, it, expect, beforeEach, vi } from 'vitest';

// Animation assets are stored ONE RECORD PER KEY (`p:<project>:cleo_animation:<id>`), as models are. The whole library
// used to be one value, and long motion capture made it larger than IndexedDB stores: from then on no write landed,
// and every clip imported after that point was gone on the next reload.
//
// What these pin: the pre-sharding array migrates without loss, a write costs only the clips that changed, the store's
// ids come from its keys (migrating first), and a prefix scan never reaches the fields library, whose key starts the same.

const kv = new Map<string, any>();
const writes: string[] = [];

vi.mock('@cleo/app-kit/utils/idb', () => ({
  idbGet: async (key: string) => (kv.has(key) ? kv.get(key) : null),
  idbSet: async (key: string, value: any) => { writes.push(key); kv.set(key, value) },
  idbDelete: async (key: string) => { kv.delete(key) },
  idbKeysByPrefix: async (prefix: string) => [...kv.keys()].filter(k => k.startsWith(prefix)),
}));
vi.mock('cleo', () => ({ Logger: { info: () => {}, warn: () => {}, error: () => {} } }));
vi.mock('../src/utils/projectScope', () => ({
  scoped: (name: string, projectId?: string) => `p:${projectId ?? 'open'}:${name}`,
}));

const { readAnimationLibrary, writeAnimationLibrary, animationLibraryIds, replaceAnimationLibrary, typedAnimationKeys } = await import('../src/utils/animationStore');

const anim = (id: string, extra: any = {}) => ({ id, name: id, clips: [], sourceSkin: null, ...extra }) as any;

beforeEach(() => { kv.clear(); writes.length = 0 });

describe('the animation library, one record per clip asset', () => {
  it('migrates the single array into records, in order, and drops the array', async () => {
    kv.set('p:open:cleo_animations', [anim('walk'), anim('run'), anim('idle')]);
    kv.set('p:open:cleo_animations:migrated', 4);
    kv.set('p:open:cleo_animation_fields', [{ id: 'field' }]);
    const read = await readAnimationLibrary();
    expect(read.map(a => a.id)).toEqual(['walk', 'run', 'idle']);
    expect(kv.has('p:open:cleo_animations')).toBe(false);
    // Read back from the records, in the same order, without the store's `order`.
    const again = await readAnimationLibrary();
    expect(again.map(a => a.id)).toEqual(['walk', 'run', 'idle']);
    expect('order' in again[0]).toBe(false);
    // Keys that only START like the shards' are not shards.
    expect(kv.get('p:open:cleo_animations:migrated')).toBe(4);
    expect(kv.get('p:open:cleo_animation_fields')).toEqual([{ id: 'field' }]);
  });

  it('writes only the clips that changed, and deletes the ones removed', async () => {
    const walk = anim('walk'), run = anim('run'), idle = anim('idle');
    await replaceAnimationLibrary([walk, run, idle]);
    writes.length = 0;
    const renamed = { ...run, name: 'Sprint' };
    await writeAnimationLibrary([walk, renamed], [walk, run, idle]);
    expect(writes).toEqual(['p:open:cleo_animation:run']);
    expect(kv.has('p:open:cleo_animation:idle')).toBe(false);
    expect((await readAnimationLibrary()).map(a => a.name)).toEqual(['walk', 'Sprint']);
  });

  it('lists its ids from its keys, migrating a project still on the array first', async () => {
    kv.set('p:p2:cleo_animations', [anim('a'), anim('b')]);
    expect((await animationLibraryIds('p2')).sort()).toEqual(['a', 'b']);
    expect(kv.has('p:p2:cleo_animations')).toBe(false);
    expect(await animationLibraryIds('p3')).toEqual([]);
  });

  // A library of long motion capture is the editor's largest holding: held as plain arrays, every number sat on the
  // JavaScript heap, whose limit a large project ran into. The library holds long keyframe runs in typed arrays, the
  // narrowest that keeps every value exactly; what they hold must not change at all.
  it('reads long keyframe runs back as typed arrays of the very same numbers', async () => {
    const times = Array.from({ length: 200 }, (_, i) => Math.fround(i / 30))   // single precision, as mocap is
    const values = Array.from({ length: 800 }, (_, i) => Math.sin(i) * 0.5)    // full double precision
    const weights = times.map(t => t * 2)
    const clip = { name: 'Take', samplers: [{ input: times, output: values, interpolation: 'LINEAR' }], channels: [],
                   curves: [{ name: 'w', input: times, output: weights, interpolation: 'LINEAR' }] }
    kv.set('p:open:cleo_animation:take', structuredClone({ ...anim('take', { clips: [clip] }), order: 0 }))
    const [read] = await readAnimationLibrary()
    const s = (read.clips[0] as any).samplers[0]
    expect(s.input).toBeInstanceOf(Float32Array)
    expect(s.output).toBeInstanceOf(Float64Array)
    expect(Array.from(s.input)).toEqual(times)
    expect(Array.from(s.output)).toEqual(values)
    // Morph curves stay plain arrays: the face editors edit them with array methods.
    const c = (read.clips[0] as any).curves[0]
    expect(Array.isArray(c.input) && Array.isArray(c.output)).toBe(true)
    expect(c.output).toEqual(weights)
  })

  // Every bone of a take has the same key times. A file stores them once, but each sampler read back held its own copy.
  it('holds equal runs once, and only equal ones', () => {
    const times = Array.from({ length: 300 }, (_, i) => i / 30)
    const nearly = times.map((t, i) => (i === 100 ? t + 1e-9 : t))   // same ends and middle shape, one key apart
    const out = (k: number) => Array.from({ length: 1200 }, (_, i) => Math.fround(Math.sin(i + k)))
    const asset = anim('take', { clips: [
      { name: 'a', channels: [], samplers: [
        { input: [...times], output: out(0), interpolation: 'LINEAR' },
        { input: [...times], output: out(1), interpolation: 'LINEAR' },
        { input: nearly, output: out(0), interpolation: 'LINEAR' },
      ] },
      { name: 'b', channels: [], samplers: [{ input: new Float64Array(times), output: out(2), interpolation: 'LINEAR' }] },
    ] })
    const [a0, a1, a2] = typedAnimationKeys(asset).clips[0].samplers as any[]
    const [b0] = asset.clips[1].samplers as any[]
    expect(a1.input).toBe(a0.input)
    expect(b0.input).toBe(a0.input)
    expect(a2.input).not.toBe(a0.input)
    expect(a2.input[100]).toBe(nearly[100])
    expect(a2.output).toBe(a0.output)
    expect(a1.output).not.toBe(a0.output)
  })

  it('leaves short runs, values that are not numbers and anything that is not keyframes alone', () => {
    const tiny = [0, 1]
    const holed = Array.from({ length: 100 }, (_, i) => (i === 50 ? null : i / 7))  // a NaN a JSON file wrote as null
    const asset = anim('a', { clips: [{ name: 'c', samplers: [
      { input: tiny, output: tiny, interpolation: 'STEP' },
      { input: holed, output: holed, interpolation: 'LINEAR' },
    ], channels: [] }] })
    const [short, nulls] = typedAnimationKeys(asset).clips[0].samplers as any[]
    expect(short.input).toBe(tiny)
    expect(Array.isArray(nulls.input) && nulls.input[50] === null).toBe(true)
    expect(typedAnimationKeys(anim('b')).clips).toEqual([])
  })
});
