import { describe, it, expect, beforeEach } from 'vitest';
import {
    setPayloadResolver, payloadSource, resetPayloadSources, resetPayloadSource, payloadSourcesVersion, memoryPayloadSource,
} from '../src/core/assets/payloadSources';
import { encodeContainer, openContainer, containerPayloadSource, bytesRangeReader, blobRangeReader } from '../src/core/assets/payloadContainer';

const concat = (pieces: Uint8Array[]) => {
    const out = new Uint8Array(pieces.reduce((n, p) => n + p.byteLength, 0));
    let at = 0;
    for (const p of pieces) { out.set(p, at); at += p.byteLength; }
    return out;
};

describe('payload sources', () => {
    beforeEach(() => { setPayloadResolver('test', null); resetPayloadSources(); });

    it('resolves an id once and shares the source', async () => {
        let calls = 0;
        setPayloadResolver('test', async id => { calls++; return memoryPayloadSource({ id }, [new Uint8Array([1, 2])]); });
        const [a, b] = await Promise.all([payloadSource('test', 'x'), payloadSource('test', 'x')]);
        expect(a).toBe(b);
        expect(calls).toBe(1);
        expect((a!.header as any).id).toBe('x');
        expect([...await a!.read(0)]).toEqual([1, 2]);
        await expect(a!.read(3)).rejects.toThrow(/No part 3/);
    });

    it('asks again after a reset, and bumps the version readers compare', async () => {
        let calls = 0;
        setPayloadResolver('test', async () => { calls++; return memoryPayloadSource({}, []); });
        await payloadSource('test', 'x');
        const before = payloadSourcesVersion();
        resetPayloadSource('test', 'x');
        expect(payloadSourcesVersion()).toBeGreaterThan(before);
        await payloadSource('test', 'x');
        expect(calls).toBe(2);
    });

    it('is null with no resolver, and forgets a failed resolve', async () => {
        expect(await payloadSource('none', 'x')).toBeNull();
        let fail = true;
        setPayloadResolver('test', async () => { if (fail) throw new Error('offline'); return memoryPayloadSource({}, []); });
        await expect(payloadSource('test', 'x')).rejects.toThrow('offline');
        fail = false;
        expect(await payloadSource('test', 'x')).not.toBeNull();
    });
});

describe('the payload container', () => {
    const parts = [new Uint8Array([1, 2, 3]), new Uint8Array(0), new Uint8Array([9, 8, 7, 6, 5])];

    it('round-trips a header and its parts through a range reader', async () => {
        const file = concat(encodeContainer('TESTKIND', { hello: 'there', n: 3 }, parts));
        const opened = await openContainer<{ hello: string }>('TESTKIND', bytesRangeReader(file));
        expect(opened.header.hello).toBe('there');
        expect(opened.header.parts.l).toEqual([3, 0, 5]);
        expect(opened.partsStart % 8).toBe(0);
        const source = await containerPayloadSource('TESTKIND', bytesRangeReader(file));
        expect([...await source.read(0)]).toEqual([1, 2, 3]);
        expect([...await source.read(1)]).toEqual([]);
        expect([...await source.read(2)]).toEqual([9, 8, 7, 6, 5]);
    });

    it('reads a Blob a range at a time', async () => {
        const blob = new Blob(encodeContainer('TESTKIND', {}, parts) as BlobPart[]);
        const source = await containerPayloadSource('TESTKIND', blobRangeReader(blob));
        expect([...await source.read(2)]).toEqual([9, 8, 7, 6, 5]);
    });

    it('refuses another kind', async () => {
        const file = concat(encodeContainer('TESTKIND', {}, parts));
        await expect(openContainer('OTHERKND', bytesRangeReader(file))).rejects.toThrow(/Not a OTHERKND/);
    });
});
