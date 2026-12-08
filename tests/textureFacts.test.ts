import { describe, expect, it } from 'vitest';
import { alphaOfFileName, alphaOfMime, coverageClassOf, footprintStats, sniffImage } from '../src/graphics/utils/textureFacts';

/** What an image says about a material (graphics/utils/textureFacts.ts): its header, and its pixels where used. */

const png = (colourType: number, chunks: string[] = []): Uint8Array => {
    const bytes = new Uint8Array(64);
    bytes.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 0);
    // IHDR: length 13, "IHDR", width, height, depth, colour type...
    bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
    bytes[25] = colourType;
    let at = 33;
    for (const c of chunks) {
        bytes.set([0, 0, 0, 0], at);
        for (let i = 0; i < 4; i++) bytes[at + 4 + i] = c.charCodeAt(i);
        at += 12;
    }
    return bytes;
};

describe('the header', () => {
    it('knows a JPEG has no alpha', () => {
        expect(sniffImage(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]))).toEqual({ format: 'jpeg', alpha: 'none' });
    });

    it('reads a PNG\'s colour type, and a tRNS chunk before its data', () => {
        expect(sniffImage(png(6)).alpha).toBe('possible');
        expect(sniffImage(png(4)).alpha).toBe('possible');
        expect(sniffImage(png(2, ['IDAT'])).alpha).toBe('none');
        expect(sniffImage(png(2, ['tRNS', 'IDAT'])).alpha).toBe('possible');
        expect(sniffImage(png(3, ['PLTE', 'IDAT', 'tRNS'])).alpha).toBe('none');
    });

    it('reads WebP\'s alpha flags', () => {
        const webp = (chunk: string, flagAt: number, flag: number) => {
            const b = new Uint8Array(32);
            for (const [i, s] of [[0, 'RIFF'], [8, 'WEBP'], [12, chunk]] as const) for (let k = 0; k < 4; k++) b[i + k] = s.charCodeAt(k);
            b[flagAt] = flag;
            return b;
        };
        expect(sniffImage(webp('VP8X', 20, 0x10)).alpha).toBe('possible');
        expect(sniffImage(webp('VP8X', 20, 0)).alpha).toBe('none');
        expect(sniffImage(webp('VP8L', 24, 0x10)).alpha).toBe('possible');
        expect(sniffImage(webp('VP8 ', 20, 0)).alpha).toBe('none');
    });

    it('falls back on the type and the file name', () => {
        expect(alphaOfMime('image/jpeg')).toBe('none');
        expect(alphaOfMime('image/png')).toBe('possible');
        expect(alphaOfFileName('glass_diff_1k.JPG')).toBe('none');
        expect(alphaOfFileName('glass_opacity_1k.png')).toBe('possible');
        expect(alphaOfFileName('glass.ktx2')).toBe('unknown');
    });
});

describe('the coverage class', () => {
    it('tells opaque, cutout and blend apart', () => {
        expect(coverageClassOf([1, 1, 1, 0.99])).toBe('opaque');
        expect(coverageClassOf([0, 0, 1, 1, 1, 0, 1, 0, 1, 1])).toBe('binary');
        expect(coverageClassOf([0.2, 0.3, 0.25, 1])).toBe('blend');
        expect(coverageClassOf([])).toBe('unknown');
    });
});

describe('the footprint', () => {
    // A 2x1 atlas: the left half metal and opaque, the right half glass, clear and dielectric.
    const atlas = new Uint8ClampedArray([200, 128, 255, 255, 10, 20, 0, 30]);
    const quad = (u0: number, u1: number) => ({ uvs: [u0, 0.2, u1, 0.2, u0, 0.8, u1, 0.8], indices: [0, 1, 2, 1, 3, 2] });

    it('measures only where the material samples', () => {
        const brass = footprintStats(atlas, 2, 1, [quad(0.05, 0.45)]);
        expect(brass.metalShare).toBe(1);
        expect(brass.alpha).toBe('opaque');
        const glass = footprintStats(atlas, 2, 1, [quad(0.55, 0.95)]);
        expect(glass.metalShare).toBe(0);
        expect(glass.alpha).toBe('blend');
        expect(glass.mean[3]).toBeCloseTo(30 / 255);
    });

    it('wraps uvs as repeat, and calls an alpha the image does not have "none"', () => {
        const wrapped = footprintStats(atlas, 2, 1, [quad(1.05, 1.45)]);
        expect(wrapped.metalShare).toBe(1);
        expect(footprintStats(atlas, 2, 1, [quad(0.55, 0.95)], false).alpha).toBe('none');
        expect(footprintStats(atlas, 2, 1, []).samples).toBe(0);
    });
});
