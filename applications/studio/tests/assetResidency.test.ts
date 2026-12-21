import { describe, it, expect, afterEach, vi } from 'vitest';
import { Residency } from '../src/player/assetResidency';
import { urlPacks } from '../src/player/dataBinSource';

/**
 * What a published application holds, and for whom (player/assetResidency.ts): a scene's textures, sounds and clips
 * load with it and go once no scene alive, and not the boot set, needs them. And the pack files a packed data.bin
 * keeps its data in, read over HTTP (player/dataBinSource.ts urlPacks).
 */

function tracker() {
  const loaded: string[] = [];
  const released: string[] = [];
  const pending = new Map<string, () => void>();
  const residency = new Residency({
    load: key => { loaded.push(key); return new Promise<void>(resolve => pending.set(key, resolve)); },
    release: key => { released.push(key); },
  });
  const finish = (key: string) => { pending.get(key)?.(); pending.delete(key); };
  return { residency, loaded, released, finish, pending };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('holding what scenes need', () => {
  it('loads each key once, however many hold it, and resolves once it is in', async () => {
    const { residency, loaded, finish } = tracker();
    let done = false;
    void residency.hold('a', ['t1', 't2']).then(() => { done = true; });
    void residency.hold('b', ['t2']);
    expect(loaded).toEqual(['t1', 't2']);
    finish('t1');
    await settle();
    expect(done).toBe(false);
    finish('t2');
    await settle();
    expect(done).toBe(true);
  });

  it('lets go of what nobody holds any more, and keeps what another owner does', async () => {
    const { residency, released, finish } = tracker();
    void residency.hold('boot', ['ui']);
    void residency.hold('scene:a', ['ui', 'rock', 'grass']);
    void residency.hold('scene:b', ['grass']);
    for (const k of ['ui', 'rock', 'grass']) finish(k);
    await settle();
    expect(residency.drop('scene:a').sort()).toEqual(['rock']);
    expect(released).toEqual(['rock']);
    expect(residency.holds('grass')).toBe(true);
    expect(residency.holds('ui')).toBe(true);
  });

  it('loads a key again once it was let go of', async () => {
    const { residency, loaded, finish } = tracker();
    void residency.hold('a', ['t']);
    finish('t');
    await settle();
    residency.drop('a');
    void residency.hold('b', ['t']);
    expect(loaded).toEqual(['t', 't']);
  });

  it('releases a key let go of while it loaded, once its load ends, unless held again', async () => {
    const { residency, released, finish } = tracker();
    void residency.hold('a', ['t', 'u']);
    residency.drop('a');
    expect(released).toEqual([]);
    void residency.hold('b', ['u']);
    finish('t');
    finish('u');
    await settle();
    expect(released).toEqual(['t']);
    expect(residency.holds('u')).toBe(true);
  });

  it('tries a failed load again on the next hold', async () => {
    let fail = true;
    const loads: string[] = [];
    const residency = new Residency({
      load: async key => { loads.push(key); if (fail) throw new Error('no'); },
      release: () => {},
    });
    await residency.hold('a', ['t']);
    fail = false;
    await residency.hold('b', ['t']);
    expect(loads).toEqual(['t', 't']);
  });

  it('hands what one owner holds to another, and counts what was loaded another way', async () => {
    const { residency, released, finish } = tracker();
    void residency.hold('prepared', ['t']);
    finish('t');
    await settle();
    residency.transfer('prepared', 'scene:b');
    expect([...residency.ownersOf('t')]).toEqual(['scene:b']);
    residency.adopt('scene:b', 'late', Promise.resolve());
    await settle();
    expect(residency.drop('scene:b').sort()).toEqual(['late', 't']);
    expect(released.sort()).toEqual(['late', 't']);
  });
});

describe('pack files over HTTP', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Two pack files served at /app/packs/, with Range or without. */
  function host(ranges: boolean) {
    const files: Record<string, Uint8Array> = {
      '/app/packs/aaaaaaaaaaaaaaaaaaaa.bin': new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]),
      '/app/packs/bbbbbbbbbbbbbbbbbbbb.bin': new Uint8Array([8, 9, 10, 11]),
    };
    const asked: string[] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const bytes = files[path];
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      asked.push(`${path.split('/').pop()} ${range ?? 'whole'}`);
      if (!bytes) return new Response('no', { status: 404 });
      const m = range && /bytes=(\d+)-(\d+)/.exec(range);
      if (!ranges || !m) return new Response(bytes.slice(), { status: 200, headers: { 'Content-Length': String(bytes.length) } });
      const start = Number(m[1]), end = Math.min(Number(m[2]), bytes.length - 1);
      return new Response(bytes.slice(start, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}`, ETag: '"x"' } });
    });
    return { fetchFn, asked };
  }

  const packs = [
    { file: 'packs/aaaaaaaaaaaaaaaaaaaa.bin', start: 0, length: 8 },
    { file: 'packs/bbbbbbbbbbbbbbbbbbbb.bin', start: 8, length: 4 },
  ];

  it('reads by range inside each pack, and a read across two packs from both, joined', async () => {
    const { fetchFn, asked } = host(true);
    vi.stubGlobal('fetch', fetchFn);
    const source = urlPacks('https://game.test/app/data.bin', packs);
    expect(source.size).toBe(12);
    expect([...await source.read(2, 3)]).toEqual([2, 3, 4]);
    expect([...await source.read(6, 4)]).toEqual([6, 7, 8, 9]);
    const [x, y] = await source.readMany([{ o: 0, l: 2 }, { o: 10, l: 2 }]);
    expect([...x]).toEqual([0, 1]);
    expect([...y]).toEqual([10, 11]);
    // A probe of one byte per pack, then ranges.
    expect(asked.filter(a => a.endsWith('bytes=0-0'))).toHaveLength(2);
    expect(asked).toContain('aaaaaaaaaaaaaaaaaaaa.bin bytes=2-4');
    expect(source.partsOf!(6, 4)).toEqual([
      { url: 'https://game.test/app/packs/aaaaaaaaaaaaaaaaaaaa.bin', o: 6, l: 2 },
      { url: 'https://game.test/app/packs/bbbbbbbbbbbbbbbbbbbb.bin', o: 0, l: 2 },
    ]);
  });

  it('reads a pack whole, once, where its host ignores Range, and hands out bytes of their own', async () => {
    const { fetchFn, asked } = host(false);
    vi.stubGlobal('fetch', fetchFn);
    const source = urlPacks('https://game.test/app/data.bin', packs);
    const a = await source.read(1, 2);
    const b = await source.read(1, 2);
    expect([...a]).toEqual([1, 2]);
    a[0] = 99;
    expect([...b]).toEqual([1, 2]);
    expect(asked.filter(x => x.startsWith('aaaa'))).toHaveLength(1);
  });

  it('says which pack is missing', async () => {
    const { fetchFn } = host(true);
    vi.stubGlobal('fetch', fetchFn);
    const source = urlPacks('https://game.test/app/data.bin', [{ file: 'packs/cccccccccccccccccccc.bin', start: 0, length: 4 }]);
    await expect(source.read(0, 1)).rejects.toThrow(/cccccccccccccccccccc/);
  });
});
