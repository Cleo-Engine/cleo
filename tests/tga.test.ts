import { describe, it, expect } from 'vitest';
import { decodeTga, isTga } from '../src/graphics/utils/tga';

// No browser decodes a TGA, and character packs often ship their textures in it: the texture manager turns one
// into a PNG with this decoder first.

/** A TGA header (18 bytes) for a `width` x `height` image. */
function header(type: number, depth: number, width: number, height: number, descriptor = 0, mapType = 0): number[] {
    return [0, mapType, type, 0, 0, 0, 0, 0, 0, 0, 0, 0, width & 255, width >> 8, height & 255, height >> 8, depth, descriptor];
}
const rgba = (image: ReturnType<typeof decodeTga>, x: number, y: number) =>
    Array.from(image!.pixels.subarray((y * image!.width + x) * 4, (y * image!.width + x) * 4 + 4));

describe('TGA', () => {
    it('reads true colour stored bottom row first, BGR, into RGBA rows top first', () => {
        // 2 x 2: bottom row red, green; top row blue, white.
        const bytes = Uint8Array.from([...header(2, 24, 2, 2), 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255]);
        const image = decodeTga(bytes)!;
        expect([image.width, image.height]).toEqual([2, 2]);
        expect(rgba(image, 0, 0)).toEqual([0, 0, 255, 255]);     // top-left: blue
        expect(rgba(image, 1, 0)).toEqual([255, 255, 255, 255]);
        expect(rgba(image, 0, 1)).toEqual([255, 0, 0, 255]);     // bottom-left: red
        expect(rgba(image, 1, 1)).toEqual([0, 255, 0, 255]);
    });

    it('reads run-length 32-bit stored top row first, alpha kept', () => {
        // 3 x 1: a run of two half-transparent reds, then one raw opaque blue.
        const bytes = Uint8Array.from([...header(10, 32, 3, 1, 0x28), 0x81, 0, 0, 255, 128, 0x00, 255, 0, 0, 255]);
        const image = decodeTga(bytes)!;
        expect(rgba(image, 0, 0)).toEqual([255, 0, 0, 128]);
        expect(rgba(image, 1, 0)).toEqual([255, 0, 0, 128]);
        expect(rgba(image, 2, 0)).toEqual([0, 0, 255, 255]);
    });

    it('reads greyscale and colour-mapped images', () => {
        const grey = decodeTga(Uint8Array.from([...header(3, 8, 1, 1), 77]))!;
        expect(rgba(grey, 0, 0)).toEqual([77, 77, 77, 255]);
        // A two-entry 24-bit map (green, red) and one 8-bit index into it.
        const mapped = Uint8Array.from([0, 1, 1, 0, 0, 2, 0, 24, 0, 0, 0, 0, 1, 0, 1, 0, 8, 0, 0, 255, 0, 0, 0, 255, 1]);
        expect(rgba(decodeTga(mapped), 0, 0)).toEqual([255, 0, 0, 255]);
    });

    it('tells a TGA from an image a browser reads, and refuses a short file', () => {
        expect(isTga(Uint8Array.from([...header(2, 24, 1, 1), 0, 0, 0]))).toBe(true);
        expect(isTga(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, ...new Array(30).fill(0)]), 'image/x-tga')).toBe(false);   // a PNG under a .tga name
        expect(isTga(Uint8Array.from([...header(2, 13, 1, 1), 0, 0]))).toBe(false);
        expect(decodeTga(Uint8Array.from([...header(2, 24, 4, 4), 0, 0, 0]))).toBeNull();
    });
});
