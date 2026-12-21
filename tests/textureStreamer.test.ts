import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { readKtx2Index } from '../src/graphics/ktx2/ktx2Index';
import { createInlineTranscoder, type BasisModule, type Ktx2Transcoder } from '../src/graphics/ktx2/transcoder';
import type { TextureFormat } from '../src/graphics/rhi/types';
import { NullDevice } from '../src/graphics/rhi/null/nullDevice';
import { device, setDevice } from '../src/graphics/rhi/deviceHandle';
import { TextureManager } from '../src/graphics/systems/textureManager';
import { Texture } from '../src/graphics/texture';
import { TextureStreamer, type Ktx2RangeSource } from '../src/graphics/streaming/textureStreamer';

/**
 * Streaming KTX2 levels without a GPU: the preview read first as one prefix of the file, then the whole chain; the
 * budget, and textures out of view giving their levels back to one in view. On the null device, with the vendored
 * Basis transcoder run on this thread. The fixture is 256x128 with 9 levels (tests/fixtures/ktx2/README.md): its
 * preview (at most 128 texels a side) starts at level 1.
 */

const FIXTURE = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'ktx2', 'gradient-uastc.ktx2')));
const INDEX = readKtx2Index(FIXTURE);
const BC7 = { format: 'bc7-rgba-unorm' as TextureFormat, target: 'BC7_RGBA' as const };

/** The fixture as a range source, recording each read. */
function memorySource(bytes = FIXTURE): Ktx2RangeSource & { reads: [number, number][] } {
    const reads: [number, number][] = [];
    return { reads, read: async (offset, length) => { reads.push([offset, length]); return bytes.slice(offset, offset + length); } };
}

/** Pump `streamer` a frame at a time, letting reads and transcodes settle between frames. */
async function pump(streamer: TextureStreamer, frames: number, from = 0, each?: (frame: number) => void): Promise<number> {
    let frame = from;
    for (let i = 0; i < frames; i++, frame++) {
        each?.(frame);
        streamer.update(frame);
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    return frame;
}

let transcoder: Ktx2Transcoder;
const before = { device: undefined as unknown };
beforeAll(async () => {
    const dir = path.join(__dirname, '..', 'src', 'graphics', 'ktx2', 'basis');
    const BASIS = createRequire(__filename)(path.join(dir, 'basis_transcoder.js')) as (o: object) => Promise<BasisModule>;
    const basis = await BASIS({ wasmBinary: fs.readFileSync(path.join(dir, 'basis_transcoder.wasm')) });
    basis.initializeBasis();
    transcoder = createInlineTranscoder(basis);
    before.device = device;
    const bcDevice = new NullDevice();
    Object.defineProperty(bcDevice, 'capabilities', {
        value: { ...bcDevice.capabilities, compressedFormats: new Set<TextureFormat>(['bc1-rgba-unorm', 'bc3-rgba-unorm', 'bc7-rgba-unorm']) },
    });
    setDevice(bcDevice);
    TextureManager.Instance.setTranscoder(transcoder);
});
afterAll(() => {
    TextureManager.Instance.setTranscoder(null);
    setDevice(before.device as never);
});

const bc7Texture = () => new Texture({ format: 'bc7-rgba-unorm', mipMap: true, flipY: true });

describe('TextureManager.addStreamedTexture', () => {
    it('registers at once, draws its preview from one prefix read, then takes its whole chain', async () => {
        const source = memorySource();
        const { id, loaded } = TextureManager.Instance.addStreamedTexture(INDEX, source, { wrapping: 'repeat' }, 'streamed');
        const texture = TextureManager.Instance.getTexture(id)!;
        expect(texture.format).toBe('bc7-rgba-unorm');
        let preview: { base: number; width: number } | null = null;
        void loaded.then(() => { preview = { base: texture.chainBase, width: texture.width }; });
        const streamer = TextureManager.Instance.streamer;
        await pump(streamer, 12);
        expect(await loaded).toBe(true);
        // The preview: levels 1 and coarser (128x64), read with the metadata in one request from the file's start.
        expect(preview).toEqual({ base: 1, width: 128 });
        expect(source.reads[0][0]).toBe(0);
        expect(source.reads[0][1]).toBe(INDEX.levels[1].offset + INDEX.levels[1].length);
        // Then the whole chain, which read only level 0 more.
        expect(texture.chainBase).toBe(0);
        expect(texture.width).toBe(256);
        expect(texture.rhiTexture.mipLevelCount).toBe(9);
        expect(source.reads).toHaveLength(2);
        expect(source.reads[1]).toEqual([INDEX.levels[0].offset, INDEX.levels[0].length]);
        expect(streamer.stats().residentBytes).toBe(texture.byteSize);
        // Held afterwards: the preview's levels alone, what it would go back to.
        const previewBytes = INDEX.levels.slice(1).reduce((sum, level) => sum + level.length, 0);
        expect(streamer.stats().heldBytes).toBe(previewBytes);

        TextureManager.Instance.removeTexture(id);
        expect(streamer.has(texture)).toBe(false);
        expect(streamer.stats().textures).toBe(0);
    });

    it('drops a texture whose file cannot be read, and says so once', async () => {
        const failing: Ktx2RangeSource = { read: async () => { throw new Error('gone'); } };
        const { id, loaded } = TextureManager.Instance.addStreamedTexture(INDEX, failing, undefined, 'streamed-gone');
        await pump(TextureManager.Instance.streamer, 4);
        expect(await loaded).toBe(false);
        expect(TextureManager.Instance.getTexture(id)).toBeUndefined();
        expect(TextureManager.Instance.streamer.stats().textures).toBe(0);
    });

    it('stops streaming a texture replaced under its id', async () => {
        const { id } = TextureManager.Instance.addStreamedTexture(INDEX, memorySource(), undefined, 'streamed-replaced');
        const first = TextureManager.Instance.getTexture(id)!;
        TextureManager.Instance.addTexture(bc7Texture(), id);
        await pump(TextureManager.Instance.streamer, 3);
        expect(TextureManager.Instance.streamer.has(first)).toBe(false);
        TextureManager.Instance.removeTexture(id);
    });
});

describe('TextureStreamer budget', () => {
    const full = () => {
        const t = bc7Texture();
        t.setCompressedChain(INDEX.width, INDEX.height, 0, Array.from({ length: 9 }, (_, i) =>
            new Uint8Array(Math.ceil(Math.max(1, 256 >> i) / 4) * Math.ceil(Math.max(1, 128 >> i) / 4) * 16)));
        return t.byteSize;
    };

    it('gives the whole chain to the texture in view when only one fits, the other waiting at its preview', async () => {
        const fullBytes = full();
        const streamer = new TextureStreamer(() => transcoder, { budget: Math.floor(fullBytes * 1.5), handheld: false });
        const inView = bc7Texture(), away = bc7Texture();
        streamer.add('away', away, INDEX, memorySource(), BC7, () => {});
        streamer.add('inView', inView, INDEX, memorySource(), BC7, () => {});
        // With room for one whole chain, the first added takes it while nothing is drawn; then the one in view
        // takes it from the one never drawn.
        await pump(streamer, 16, 0, frame => { inView.lastDrawn = frame; });
        expect(inView.chainBase).toBe(0);
        expect(away.chainBase).toBe(1);
        expect(streamer.stats().residentBytes).toBeLessThanOrEqual(streamer.budget);
    });

    it('takes levels back from a texture out of view for a while, for one that comes into view', async () => {
        const fullBytes = full();
        const streamer = new TextureStreamer(() => transcoder, { budget: Math.floor(fullBytes * 1.5), handheld: false });
        const first = bc7Texture(), second = bc7Texture();
        streamer.add('first', first, INDEX, memorySource(), BC7, () => {});
        streamer.add('second', second, INDEX, memorySource(), BC7, () => {});
        let frame = await pump(streamer, 12, 0, f => { first.lastDrawn = f; });
        expect([first.chainBase, second.chainBase]).toEqual([0, 1]);
        // Seen a moment ago, the first keeps its levels: the second waits.
        frame = await pump(streamer, 8, frame, f => { second.lastDrawn = f; });
        expect([first.chainBase, second.chainBase]).toEqual([0, 1]);
        // Long out of view, the first gives them back, and the second takes its whole chain.
        frame = await pump(streamer, 20, frame + 400, f => { second.lastDrawn = f; });
        expect([first.chainBase, second.chainBase]).toEqual([1, 0]);
        expect(streamer.stats().evictions).toBe(1);
        expect(streamer.stats().residentBytes).toBeLessThanOrEqual(streamer.budget);
    });

    it('streams to RGBA8 where the device has no block format for the file, one level at a time', async () => {
        // No ImageData in node: a stand-in carrying the pixels, which the null device takes.
        const globals = globalThis as Record<string, unknown>;
        const saved = globals.ImageData;
        globals.ImageData ??= class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} };
        const streamer = new TextureStreamer(() => transcoder, { handheld: false });
        const texture = new Texture({ mipMap: true, flipY: true, precision: 'low', channels: 'rgba' });
        let firstWidth = 0;
        streamer.add('rgba', texture, INDEX, memorySource(), { format: null, target: 'RGBA32' }, () => { firstWidth = texture.width; });
        await pump(streamer, 10);
        expect(firstWidth).toBe(128);
        expect(texture.width).toBe(256);
        expect(texture.format).toBe('rgba8unorm');
        globals.ImageData = saved;
    });

    it('reads previews alone while asked to, and the whole chains once let', async () => {
        const streamer = new TextureStreamer(() => transcoder, { handheld: false });
        streamer.previewsOnly = true;
        const texture = bc7Texture();
        const source = memorySource();
        streamer.add('booting', texture, INDEX, source, BC7, () => {});
        await pump(streamer, 8);
        expect(texture.chainBase).toBe(1);
        expect(source.reads).toHaveLength(1);
        streamer.previewsOnly = false;
        await pump(streamer, 8, 8);
        expect(texture.chainBase).toBe(0);
    });

    it('never reads levels larger than its size cap', async () => {
        const streamer = new TextureStreamer(() => transcoder, { handheld: false });
        const texture = bc7Texture();
        const source = memorySource();
        streamer.add('capped', texture, INDEX, source, BC7, () => {}, { maxSize: 64 });
        await pump(streamer, 10);
        // 64 texels a side is level 2 (64x32); the preview (level 1) is larger, so the cap wins over it too.
        expect(texture.chainBase).toBe(2);
        expect(texture.width).toBe(64);
        expect(source.reads.every(([offset]) => offset < INDEX.levels[1].offset)).toBe(true);
        expect(streamer.stats().wantedBytes).toBe(streamer.stats().residentBytes);
    });

    it('holds read levels within its budget, keeping the metadata', async () => {
        const streamer = new TextureStreamer(() => transcoder, { heldBudget: 0, handheld: false });
        const texture = bc7Texture();
        const source = memorySource();
        streamer.add('held', texture, INDEX, source, BC7, () => {});
        await pump(streamer, 10);
        expect(texture.chainBase).toBe(0);
        expect(streamer.stats().heldBytes).toBe(0);
    });
});
