import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { read as ktxParse } from 'ktx-parse';
import { readKtx2Index, ktx2TailRange, isKtx2, ktx2IndexBytes, fullChainLevels, Ktx2FormatError } from '../src/graphics/ktx2/ktx2Index';
import { chooseTranscodeTarget, prefersBC, RGBA8_CHOICE } from '../src/graphics/ktx2/formatSelect';
import { createInlineTranscoder, type BasisModule, type Ktx2Transcoder } from '../src/graphics/ktx2/transcoder';
import { compressedLevelLayout, type TextureFormat } from '../src/graphics/rhi/types';
import { NullDevice } from '../src/graphics/rhi/null/nullDevice';
import { device, setDevice } from '../src/graphics/rhi/deviceHandle';
import { TextureManager } from '../src/graphics/systems/textureManager';
import { GLTFLoader } from '../src/graphics/utils/gltfLoader';

/**
 * KTX2 textures end to end without a GPU: the index read from a file's front, the format chosen per device, the
 * vendored Basis transcoder (run on this thread from src/graphics/ktx2/basis/), and TextureManager filling a
 * compressed texture on the null device. Fixtures: tests/fixtures/ktx2/README.md.
 */

const FIXTURES = path.join(__dirname, 'fixtures', 'ktx2');
const fixture = (name: string) => new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
const ALL = ['gradient-uastc.ktx2', 'gradient-etc1s.ktx2', 'gradient-alpha-uastc.ktx2', 'gradient-alpha-etc1s.ktx2'];

let basis: BasisModule;
let transcoder: Ktx2Transcoder;
beforeAll(async () => {
    const dir = path.join(__dirname, '..', 'src', 'graphics', 'ktx2', 'basis');
    const BASIS = createRequire(__filename)(path.join(dir, 'basis_transcoder.js')) as (o: object) => Promise<BasisModule>;
    basis = await BASIS({ wasmBinary: fs.readFileSync(path.join(dir, 'basis_transcoder.wasm')) });
    basis.initializeBasis();
    transcoder = createInlineTranscoder(basis);
});

describe('readKtx2Index', () => {
    it('agrees with ktx-parse on every fixture', () => {
        for (const name of ALL) {
            const bytes = fixture(name);
            const index = readKtx2Index(bytes);
            const parsed = ktxParse(bytes);
            expect(index.width).toBe(parsed.pixelWidth);
            expect(index.height).toBe(parsed.pixelHeight);
            expect(index.levelCount).toBe(parsed.levels.length);
            expect(index.byteLength).toBe(bytes.byteLength);
            for (let i = 0; i < index.levelCount; i++) expect(index.levels[i].length).toBe(parsed.levels[i].levelData.byteLength);
            expect(index.levelCount).toBe(fullChainLevels(256, 128));
        }
    });

    it('tells the encoding and the alpha apart', () => {
        expect(readKtx2Index(fixture('gradient-uastc.ktx2'))).toMatchObject({ mode: 'uastc', supercompression: 'zstd', hasAlpha: false, srgb: false });
        expect(readKtx2Index(fixture('gradient-alpha-uastc.ktx2'))).toMatchObject({ mode: 'uastc', hasAlpha: true });
        expect(readKtx2Index(fixture('gradient-etc1s.ktx2'))).toMatchObject({ mode: 'etc1s', supercompression: 'basislz', hasAlpha: false });
        expect(readKtx2Index(fixture('gradient-alpha-etc1s.ktx2'))).toMatchObject({ mode: 'etc1s', hasAlpha: true });
    });

    it('reads from a prefix that ends with the metadata, and stores the levels smallest first after it', () => {
        for (const name of ALL) {
            const bytes = fixture(name);
            const whole = readKtx2Index(bytes);
            expect(ktx2IndexBytes(bytes.subarray(0, 80))).toBe(80 + whole.levelCount * 24);
            const prefix = readKtx2Index(bytes.subarray(0, whole.metadataEnd));
            expect(prefix).toEqual(whole);
            // Smallest first: each level starts after the next-smaller one, and level 0 ends the file.
            for (let i = 0; i < whole.levelCount - 1; i++) expect(whole.levels[i].offset).toBeGreaterThan(whole.levels[i + 1].offset);
            expect(whole.levels[0].offset + whole.levels[0].length).toBe(bytes.byteLength);
            for (const level of whole.levels) expect(level.offset).toBeGreaterThanOrEqual(whole.metadataEnd);
        }
    });

    it('names the one range that holds a chain tail', () => {
        const index = readKtx2Index(fixture('gradient-uastc.ktx2'));
        const tail = ktx2TailRange(index, 2);
        expect(tail.offset).toBe(index.levels[index.levelCount - 1].offset);
        expect(tail.offset + tail.length).toBe(index.levels[2].offset + index.levels[2].length);
        expect(ktx2TailRange(index, 0).length + ktx2TailRange(index, 0).offset).toBe(index.byteLength);
    });

    it('refuses what it cannot read', () => {
        expect(isKtx2(new Uint8Array(12))).toBe(false);
        expect(() => readKtx2Index(new Uint8Array(100))).toThrow(Ktx2FormatError);
        expect(() => readKtx2Index(fixture('gradient-uastc.ktx2').subarray(0, 60))).toThrow(/needs 80 bytes/);
        expect(() => readKtx2Index(fixture('gradient-uastc.ktx2').subarray(0, 100))).toThrow(/needs 296 bytes/);
    });
});

describe('chooseTranscodeTarget', () => {
    const set = (...f: TextureFormat[]) => new Set<TextureFormat>(f);
    const BC = set('bc1-rgba-unorm', 'bc3-rgba-unorm', 'bc4-r-unorm', 'bc5-rg-unorm', 'bc6h-rgb-ufloat', 'bc7-rgba-unorm');
    const MOBILE = set('etc2-rgb8unorm', 'etc2-rgba8unorm', 'eac-r11unorm', 'eac-rg11unorm', 'astc-4x4-unorm');
    const APPLE = new Set<TextureFormat>([...BC, ...MOBILE]);
    const pick = (mode: 'uastc' | 'etc1s', hasAlpha: boolean, formats: Set<TextureFormat> | undefined, preferBC = false) =>
        chooseTranscodeTarget({ mode, hasAlpha }, formats, { preferBC })?.format;

    it('puts UASTC on ASTC or BC7', () => {
        expect(pick('uastc', false, MOBILE)).toBe('astc-4x4-unorm');
        expect(pick('uastc', true, BC)).toBe('bc7-rgba-unorm');
        expect(pick('uastc', false, APPLE)).toBe('astc-4x4-unorm');
        expect(pick('uastc', false, APPLE, true)).toBe('bc7-rgba-unorm');
        expect(pick('uastc', true, set('etc2-rgba8unorm'))).toBe('etc2-rgba8unorm');
        expect(pick('uastc', false, set('bc1-rgba-unorm'))).toBe('bc1-rgba-unorm');
    });

    it('puts ETC1S on ETC2, then BC1/BC3 before BC7', () => {
        expect(pick('etc1s', false, MOBILE)).toBe('etc2-rgb8unorm');
        expect(pick('etc1s', true, MOBILE)).toBe('etc2-rgba8unorm');
        expect(pick('etc1s', false, BC)).toBe('bc1-rgba-unorm');
        expect(pick('etc1s', true, BC)).toBe('bc3-rgba-unorm');
        expect(pick('etc1s', false, APPLE, true)).toBe('bc1-rgba-unorm');
        expect(pick('etc1s', false, set('bc7-rgba-unorm'))).toBe('bc7-rgba-unorm');
    });

    it('falls back to RGBA8, except for HDR', () => {
        expect(chooseTranscodeTarget({ mode: 'uastc', hasAlpha: false }, undefined)).toBe(RGBA8_CHOICE);
        expect(chooseTranscodeTarget({ mode: 'etc1s', hasAlpha: true }, new Set())).toBe(RGBA8_CHOICE);
        expect(chooseTranscodeTarget({ mode: 'uastc-hdr', hasAlpha: false }, BC)?.format).toBe('bc6h-rgb-ufloat');
        expect(chooseTranscodeTarget({ mode: 'uastc-hdr', hasAlpha: false }, MOBILE)).toBeNull();
    });

    it('prefers BC on Linux desktops only', () => {
        expect(prefersBC('Mozilla/5.0 (X11; Linux x86_64) Chrome/156')).toBe(true);
        expect(prefersBC('Mozilla/5.0 (Linux; Android 15; Pixel 10) Chrome/156')).toBe(false);
        expect(prefersBC('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/156')).toBe(false);
        expect(prefersBC('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) Safari/605')).toBe(false);
    });
});

describe('the vendored Basis transcoder', () => {
    const TARGETS: [string, TextureFormat][] = [
        ['BC7_RGBA', 'bc7-rgba-unorm'], ['BC3_RGBA', 'bc3-rgba-unorm'], ['BC1_RGB', 'bc1-rgba-unorm'],
        ['ETC2_RGBA', 'etc2-rgba8unorm'], ['ETC1_RGB', 'etc2-rgb8unorm'], ['ASTC_4x4_RGBA', 'astc-4x4-unorm'],
    ];

    it('makes every level in the size the RHI expects', async () => {
        for (const name of ALL) {
            const index = readKtx2Index(fixture(name));
            const levels = [...Array(index.levelCount).keys()];
            for (const [target, format] of TARGETS) {
                const out = await transcoder.transcode({ file: fixture(name), levels, target: target as never });
                for (const level of out)
                    expect(level.data.byteLength, `${name} ${target} L${level.level}`).toBe(compressedLevelLayout(format, 256, 128, level.level).byteLength);
            }
            const rgba = await transcoder.transcode({ file: fixture(name), levels: [0, 8], target: 'RGBA32' });
            expect(rgba.map(l => l.data.byteLength)).toEqual([256 * 128 * 4, 4]);
        }
    });

    it('transcodes the small levels from a whole-size buffer whose large levels were never read', async () => {
        for (const name of ALL) {
            const bytes = fixture(name);
            const index = readKtx2Index(bytes);
            const partial = new Uint8Array(bytes.byteLength);
            const tail = ktx2TailRange(index, 2);
            partial.set(bytes.subarray(0, index.metadataEnd));
            partial.set(bytes.subarray(tail.offset, tail.offset + tail.length), tail.offset);
            const levels = [2, 3, 4, 5, 6, 7, 8];
            const fromWhole = await transcoder.transcode({ file: bytes, levels, target: 'BC7_RGBA' });
            const fromPartial = await transcoder.transcode({ file: partial, levels, target: 'BC7_RGBA' });
            expect(fromPartial.map(l => Array.from(l.data))).toEqual(fromWhole.map(l => Array.from(l.data)));
        }
    });

    it('keeps the image the right way up', async () => {
        // Red rises along +x and green along +y, from the first row: no flip on the way through.
        const [base] = await transcoder.transcode({ file: fixture('gradient-uastc.ktx2'), levels: [0], target: 'RGBA32' });
        const at = (x: number, y: number) => Array.from(base.data.subarray((y * 256 + x) * 4, (y * 256 + x) * 4 + 2));
        expect(at(0, 0)).toEqual([0, 0]);
        expect(at(255, 0)[0]).toBeGreaterThan(250);
        expect(at(0, 127)[1]).toBeGreaterThan(250);
    });

    it('reports a level that does not exist', async () => {
        await expect(transcoder.transcode({ file: fixture('gradient-uastc.ktx2'), levels: [9], target: 'BC7_RGBA' }))
            .rejects.toThrow(/no level 9/);
    });
});

describe('TextureManager.addCompressedTexture', () => {
    const before = { device: undefined as unknown };
    beforeAll(() => {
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

    it('registers at once and fills every level in the device format', async () => {
        const { id, loaded } = TextureManager.Instance.addCompressedTexture(fixture('gradient-alpha-uastc.ktx2'), { wrapping: 'repeat' }, 'ktx2-test');
        const texture = TextureManager.Instance.getTexture(id)!;
        expect(texture).toBeDefined();
        expect(texture.format).toBe('bc7-rgba-unorm');
        expect(texture.compressed).toBe(true);
        expect(texture.residentLevel).toBe(9);   // nothing written yet
        expect(await loaded).toBe(true);
        expect(texture.residentLevel).toBe(0);
        expect([...(texture.rhiTexture as unknown as { writtenLevels: Set<number> }).writtenLevels].sort((a, b) => a - b))
            .toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
        expect(texture.width).toBe(256);
        expect(texture.config.wrapping).toBe('repeat');
        expect(texture.data).toBeNull();
        TextureManager.Instance.removeTexture(id);
    });

    it('uses BC1/BC3 for ETC1S on a BC device', async () => {
        const opaque = TextureManager.Instance.addCompressedTexture(fixture('gradient-etc1s.ktx2'));
        const alpha = TextureManager.Instance.addCompressedTexture(fixture('gradient-alpha-etc1s.ktx2'));
        expect(TextureManager.Instance.getTexture(opaque.id)!.format).toBe('bc1-rgba-unorm');
        expect(TextureManager.Instance.getTexture(alpha.id)!.format).toBe('bc3-rgba-unorm');
        expect(await opaque.loaded).toBe(true);
        expect(await alpha.loaded).toBe(true);
        TextureManager.Instance.removeTexture(opaque.id);
        TextureManager.Instance.removeTexture(alpha.id);
    });

    it('allocates from a known index while the bytes are still on the way', async () => {
        const bytes = fixture('gradient-uastc.ktx2');
        let give!: (b: Uint8Array) => void;
        const later = new Promise<Uint8Array>(resolve => { give = resolve; });
        const { id, loaded } = TextureManager.Instance.addCompressedTexture(later, undefined, 'ktx2-later', readKtx2Index(bytes));
        const texture = TextureManager.Instance.getTexture(id)!;
        expect(texture.format).toBe('bc7-rgba-unorm');
        expect(texture.width).toBe(256);
        give(bytes);
        expect(await loaded).toBe(true);
        expect(texture.residentLevel).toBe(0);
        TextureManager.Instance.removeTexture(id);
    });

    it('refuses bytes on the way with no index to say what they are', async () => {
        const { id, loaded } = TextureManager.Instance.addCompressedTexture(Promise.resolve(fixture('gradient-uastc.ktx2')), undefined, 'ktx2-blind');
        expect(await loaded).toBe(false);
        expect(TextureManager.Instance.getTexture(id)).toBeUndefined();
    });

    it('drops a texture whose bytes never arrive', async () => {
        const index = readKtx2Index(fixture('gradient-uastc.ktx2'));
        const { id, loaded } = TextureManager.Instance.addCompressedTexture(Promise.reject(new Error('gone')), undefined, 'ktx2-gone', index);
        expect(await loaded).toBe(false);
        expect(TextureManager.Instance.getTexture(id)).toBeUndefined();
    });

    it('drops a file it cannot read, with no texture left behind', async () => {
        const { id, loaded } = TextureManager.Instance.addCompressedTexture(new Uint8Array(64), undefined, 'not-ktx2');
        expect(await loaded).toBe(false);
        expect(TextureManager.Instance.getTexture(id)).toBeUndefined();
    });
});

describe('importing a KTX2 as a PNG (Studio keeps decodable images)', () => {
    // No canvas in node: a stand-in records the pixels it is handed and "encodes" a PNG signature.
    const drawn: { width: number; height: number; data: Uint8ClampedArray }[] = [];
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const globals = globalThis as Record<string, unknown>;
    const saved = { ImageData: globals.ImageData, OffscreenCanvas: globals.OffscreenCanvas, device: undefined as unknown };
    beforeAll(() => {
        globals.ImageData = class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} };
        globals.OffscreenCanvas = class {
            constructor(public width: number, public height: number) {}
            getContext() { return { putImageData: (d: { data: Uint8ClampedArray; width: number; height: number }) => drawn.push(d) }; }
            async convertToBlob() { return new Blob([PNG]); }
        };
        TextureManager.Instance.setTranscoder(transcoder);
        saved.device = device;
        setDevice(new NullDevice());
    });
    afterAll(() => {
        setDevice(saved.device as never);
        globals.ImageData = saved.ImageData;
        globals.OffscreenCanvas = saved.OffscreenCanvas;
        TextureManager.Instance.setTranscoder(null);
    });

    it('keeps a PNG of level 0, whatever mime the importer guessed', async () => {
        const tm = TextureManager.Instance;
        // An embedded glTF image without a mimeType arrives as 'image/jpeg': the bytes say KTX2.
        const id = tm.bytesOnly(() => tm.addTextureFromBytes(fixture('gradient-alpha-uastc.ktx2'), 'image/jpeg', { wrapping: 'repeat' }))!;
        await tm.whenLoaded();
        expect(tm.getSource(id)).toEqual({ bytes: PNG, mime: 'image/png' });
        const image = drawn.at(-1)!;
        expect([image.width, image.height]).toEqual([256, 128]);
        // Top-left black and opaque-ish ramp start; the right edge red with alpha near 255: rows top-down, unflipped.
        expect(Array.from(image.data.subarray(0, 4))).toEqual([0, 0, 0, 0]);
        const right = (255) * 4;
        expect(image.data[right]).toBeGreaterThan(250);
        expect(image.data[right + 3]).toBeGreaterThan(250);
        tm.removeTexture(id);
    });

    it('decodes a PNG saved under a .ktx2 name as the PNG it is', async () => {
        const tm = TextureManager.Instance;
        const before = drawn.length;
        const id = tm.bytesOnly(() => tm.addTextureFromBytes(PNG, 'image/ktx2'))!;
        await tm.whenLoaded();
        expect(drawn.length).toBe(before);   // not transcoded
        expect(tm.getSource(id)?.mime).toBe('image/ktx2');
        tm.removeTexture(id);
    });

    it('drops it, with a warning, where there is no transcoder', async () => {
        const tm = TextureManager.Instance;
        tm.setTranscoder(null);
        const id = tm.bytesOnly(() => tm.addTextureFromBytes(fixture('gradient-etc1s.ktx2'), 'application/octet-stream'))!;
        await tm.whenLoaded();
        expect(tm.getTexture(id)).toBeUndefined();
        tm.setTranscoder(transcoder);
    });
});

describe('glTF KHR_texture_basisu', () => {
    it('takes the KTX2 only when the texture has no other image', () => {
        expect(GLTFLoader.textureSource({ extensions: { KHR_texture_basisu: { source: 3 } } })).toBe(3);
        expect(GLTFLoader.textureSource({ source: 1, extensions: { KHR_texture_basisu: { source: 3 } } })).toBe(1);
        expect(GLTFLoader.textureSource({ source: 1, extensions: { EXT_texture_webp: { source: 2 }, KHR_texture_basisu: { source: 3 } } })).toBe(2);
    });
});
