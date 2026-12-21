import { describe, it, expect } from 'vitest';
import {
    TEXTURE_FORMAT_INFO, COMPRESSED_TEXTURE_FORMATS, isCompressedFormat, compressedLevelLayout, compressedSizeError,
    textureByteSize, TextureUsage,
} from '../src/graphics/rhi/types';
import type { TextureFormat } from '../src/graphics/rhi/types';
import { glTextureFormat, GL_COMPRESSION_EXTENSIONS, GL_ENUMS } from '../src/graphics/rhi/webgl2/glEnums';
import { enableCompressedFormats } from '../src/graphics/rhi/webgl2/capabilities';
import { gpuTextureFormat, COMPRESSION_FEATURES } from '../src/graphics/rhi/webgpu/webgpuEnums';
import { compressedFamilies, type DeviceCapabilities } from '../src/graphics/rhi/device';
import { NullDevice } from '../src/graphics/rhi/null/nullDevice';

/**
 * Block-compressed texture formats in the RHI: the table, the byte arithmetic a streamer budgets with, and the
 * mapping onto each backend. The GL enum values are the extension specs', written out by hand so a typo in
 * glEnums.ts cannot agree with itself.
 */

const SPEC_GL: Record<string, number> = {
    'bc1-rgba-unorm': 0x83F1, 'bc3-rgba-unorm': 0x83F3, 'bc4-r-unorm': 0x8DBB, 'bc5-rg-unorm': 0x8DBD,
    'bc6h-rgb-ufloat': 0x8E8F, 'bc7-rgba-unorm': 0x8E8C, 'etc2-rgb8unorm': 0x9274, 'etc2-rgba8unorm': 0x9278,
    'eac-r11unorm': 0x9270, 'eac-rg11unorm': 0x9272, 'astc-4x4-unorm': 0x93B0,
};

describe('compressed formats in the table', () => {
    it('lists exactly the formats with a block', () => {
        expect([...COMPRESSED_TEXTURE_FORMATS].sort()).toEqual(Object.keys(SPEC_GL).sort());
        for (const format of COMPRESSED_TEXTURE_FORMATS) expect(isCompressedFormat(format)).toBe(true);
        for (const format of ['rgba8unorm', 'rgba16float', 'depth24plus'] as const) expect(isCompressedFormat(format)).toBe(false);
    });

    it('never renders into a compressed format, and filters every one', () => {
        for (const format of COMPRESSED_TEXTURE_FORMATS) {
            const info = TEXTURE_FORMAT_INFO[format];
            expect(info.renderable).toBe(false);
            expect(info.filterable).toBe(true);
            expect(info.aspect).toBe('color');
            // The average a budget uses agrees with the block.
            expect(info.bytesPerTexel).toBe(info.block!.bytes / (info.block!.width * info.block!.height));
        }
    });

    it('sizes BC1 and BC7 as the GPU allocates them', () => {
        // 2048² BC7 with a full chain: 4 MiB at level 0, the mips a third more, and the tail rounded up to blocks.
        expect(textureByteSize('bc7-rgba-unorm', 2048, 2048)).toBe(2048 * 2048);
        expect(textureByteSize('bc1-rgba-unorm', 2048, 2048)).toBe(2048 * 2048 / 2);
        const fullChain = textureByteSize('bc7-rgba-unorm', 2048, 2048, 1, 12);
        expect(fullChain / (1024 * 1024)).toBeCloseTo(5.33, 2);
        // A 4x4 texture's 2x2 and 1x1 levels still cost a whole block each.
        expect(textureByteSize('bc7-rgba-unorm', 4, 4, 1, 3)).toBe(16 * 3);
        expect(textureByteSize('bc1-rgba-unorm', 8, 4, 1, 4)).toBe(16 + 8 + 8 + 8);
    });
});

describe('compressedLevelLayout', () => {
    it('packs whole blocks per row', () => {
        expect(compressedLevelLayout('bc7-rgba-unorm', 256, 128)).toEqual({
            blocksWide: 64, blocksHigh: 32, bytesPerRow: 64 * 16, byteLength: 64 * 32 * 16,
            physicalWidth: 256, physicalHeight: 128,
        });
    });

    it('rounds a level smaller than a block up to one block', () => {
        const tail = compressedLevelLayout('etc2-rgb8unorm', 256, 256, 7); // 2x2
        expect(tail).toMatchObject({ blocksWide: 1, blocksHigh: 1, byteLength: 8, physicalWidth: 4, physicalHeight: 4 });
        const last = compressedLevelLayout('astc-4x4-unorm', 256, 64, 8); // 1x1 (height ran out first)
        expect(last).toMatchObject({ blocksWide: 1, blocksHigh: 1, byteLength: 16 });
    });

    it('refuses an uncompressed format', () => {
        expect(() => compressedLevelLayout('rgba8unorm', 4, 4)).toThrow(/not a block-compressed/);
    });
});

describe('compressedSizeError', () => {
    it('accepts whole blocks and refuses anything else', () => {
        expect(compressedSizeError('bc7-rgba-unorm', 1024, 512)).toBeNull();
        expect(compressedSizeError('bc7-rgba-unorm', 1023, 512)).toMatch(/whole 4x4 blocks/);
        expect(compressedSizeError('bc7-rgba-unorm', 0, 0)).toMatch(/needs a size/);
        expect(compressedSizeError('rgba8unorm', 4, 4)).toMatch(/not a block-compressed/);
    });
});

describe('WebGL2 mapping', () => {
    it('maps every compressed format to its extension enum, with no pixel format', () => {
        for (const format of COMPRESSED_TEXTURE_FORMATS) {
            expect(glTextureFormat(format)).toEqual({ internalFormat: SPEC_GL[format], format: 0, type: 0, compressed: true });
        }
        expect(GL_ENUMS.COMPRESSED_RGBA_BPTC_UNORM_EXT).toBe(0x8E8C);
    });

    it('names each format under exactly one extension', () => {
        const named = Object.values(GL_COMPRESSION_EXTENSIONS).flat();
        expect([...named].sort()).toEqual([...COMPRESSED_TEXTURE_FORMATS].sort());
    });

    it('enables the formats of the extensions the context grants', () => {
        const asked: string[] = [];
        const granted = new Set(['WEBGL_compressed_texture_s3tc', 'EXT_texture_compression_bptc']);
        const gl = { getExtension: (name: string) => { asked.push(name); return granted.has(name) ? {} : null; } };
        const formats = enableCompressedFormats(gl as unknown as WebGL2RenderingContext);
        expect([...formats].sort()).toEqual(['bc1-rgba-unorm', 'bc3-rgba-unorm', 'bc6h-rgb-ufloat', 'bc7-rgba-unorm']);
        // Every extension is asked for: asking is what enables it.
        expect(asked.sort()).toEqual(Object.keys(GL_COMPRESSION_EXTENSIONS).sort());
    });
});

describe('WebGPU mapping', () => {
    it('spells every compressed format as WebGPU does', () => {
        for (const format of COMPRESSED_TEXTURE_FORMATS) expect(gpuTextureFormat(format)).toBe(format);
    });

    it('names the feature for each family', () => {
        expect(COMPRESSION_FEATURES).toEqual({
            bc: 'texture-compression-bc', etc2: 'texture-compression-etc2', astc: 'texture-compression-astc',
        });
    });
});

describe('capabilities', () => {
    it('summarises the families a device enabled', () => {
        const caps = { compressedFormats: new Set<TextureFormat>(['bc7-rgba-unorm', 'bc1-rgba-unorm', 'astc-4x4-unorm']) };
        expect(compressedFamilies(caps as unknown as DeviceCapabilities)).toBe('bc+astc');
        expect(compressedFamilies({} as DeviceCapabilities)).toBe('');
    });
});

describe('null device', () => {
    const create = (format: TextureFormat) => new NullDevice().createTexture({
        label: 't', format, width: 0, height: 0, usage: TextureUsage.TEXTURE_BINDING | TextureUsage.COPY_DST,
    });

    it('allocates, checks and records compressed levels', () => {
        const texture = create('bc7-rgba-unorm') as ReturnType<typeof create> & { writtenLevels: Set<number> };
        texture.allocateCompressed(16, 8, 5);
        expect(texture.mipLevelCount).toBe(5);
        expect(texture.byteSize).toBe(textureByteSize('bc7-rgba-unorm', 16, 8, 1, 5));
        texture.writeCompressedLevel(4, new Uint8Array(16));
        texture.writeCompressedLevel(0, new Uint8Array(4 * 2 * 16));
        expect([...texture.writtenLevels].sort()).toEqual([0, 4]);
        expect(() => texture.writeCompressedLevel(0, new Uint8Array(16))).toThrow(/is 128 bytes, not 16/);
        expect(() => texture.writeCompressedLevel(5, new Uint8Array(16))).toThrow(/no mip 5/);
    });

    it('refuses storage that is not whole blocks', () => {
        expect(() => create('astc-4x4-unorm').allocateCompressed(30, 30, 1)).toThrow(/whole 4x4 blocks/);
    });
});
