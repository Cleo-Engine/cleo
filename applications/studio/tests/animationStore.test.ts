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

const { readAnimationLibrary, writeAnimationLibrary, animationLibraryIds, replaceAnimationLibrary } = await import('../src/utils/animationStore');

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
});
