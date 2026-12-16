// ---------------------------------------------------------------------------------------------------
// TGA, decoded in JavaScript: no browser decodes it, and character packs often ship their textures in it. The
// texture manager turns one into a PNG before decoding it, so the texture keeps PNG bytes from then on and a saved
// project or a published application never meets a TGA again.
//
// Image types 1/2/3 (colour-mapped, true-colour, greyscale) and their run-length versions 9/10/11, at 8, 15, 16,
// 24 and 32 bits a pixel, either origin. GPU-free (tests/tga.test.ts).
// ---------------------------------------------------------------------------------------------------

/** Whether `bytes` start with the signature of an image a browser decodes itself (PNG, JPEG, GIF, WebP, BMP). */
function browserImage(bytes: Uint8Array): boolean {
    const b = bytes;
    if (b.length < 4) return false;
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true;              // PNG
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;                                 // JPEG
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return true;                                 // GIF
    if (b[0] === 0x42 && b[1] === 0x4d) return true;                                                  // BMP
    if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
        && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return true;           // WebP
    return false;
}

/**
 * Whether `bytes` are a TGA. A TGA has no signature at its start, so: not an image a browser knows, a `mime` or name
 * that says TGA, or a header that holds together (a known image type, a pixel size it allows, a size that fits).
 */
export function isTga(bytes: Uint8Array, mimeOrName = ''): boolean {
    if (bytes.length < 18 || browserImage(bytes)) return false;
    const type = bytes[2], depth = bytes[16], mapType = bytes[1];
    const width = bytes[12] | (bytes[13] << 8), height = bytes[14] | (bytes[15] << 8);
    const plausible = [1, 2, 3, 9, 10, 11].includes(type) && [8, 15, 16, 24, 32].includes(depth)
        && (mapType === 0 || mapType === 1) && width > 0 && height > 0;
    if (!plausible) return false;
    return /tga|targa/i.test(mimeOrName) || (mapType === 1) === (type === 1 || type === 9);
}

/** A TGA as RGBA rows, top row first, or null when it cannot be read. */
export function decodeTga(bytes: Uint8Array): { width: number; height: number; pixels: Uint8ClampedArray } | null {
    if (bytes.length < 18) return null;
    const idLength = bytes[0], mapType = bytes[1], type = bytes[2];
    const mapFirst = bytes[3] | (bytes[4] << 8), mapLength = bytes[5] | (bytes[6] << 8), mapDepth = bytes[7];
    const width = bytes[12] | (bytes[13] << 8), height = bytes[14] | (bytes[15] << 8);
    const depth = bytes[16], descriptor = bytes[17];
    if (!width || !height || ![1, 2, 3, 9, 10, 11].includes(type)) return null;
    const rle = type >= 9, mapped = type === 1 || type === 9, grey = type === 3 || type === 11;
    const size = Math.ceil(depth / 8);
    let at = 18 + idLength;

    // The colour map: entries as RGBA.
    let palette: Uint8Array | null = null;
    if (mapType === 1) {
        const entrySize = Math.ceil(mapDepth / 8);
        palette = new Uint8Array((mapFirst + mapLength) * 4);
        for (let i = 0; i < mapLength; i++) readColour(bytes, at + i * entrySize, mapDepth, false, palette, (mapFirst + i) * 4);
        at += mapLength * entrySize;
    }
    if (mapped && !palette) return null;

    const count = width * height;
    const raw = new Uint8ClampedArray(count * 4);
    const pixel = (offset: number, out: number) => {
        if (mapped) {
            const index = size === 1 ? bytes[offset] : bytes[offset] | (bytes[offset + 1] << 8);
            const p = index * 4;
            raw[out] = palette![p]; raw[out + 1] = palette![p + 1]; raw[out + 2] = palette![p + 2]; raw[out + 3] = palette![p + 3];
        } else readColour(bytes, offset, depth, grey, raw, out);
    };
    if (!rle) {
        if (at + count * size > bytes.length) return null;
        for (let i = 0; i < count; i++) pixel(at + i * size, i * 4);
    } else {
        let i = 0;
        while (i < count) {
            if (at >= bytes.length) return null;
            const head = bytes[at++], run = (head & 0x7f) + 1;
            if (head & 0x80) {
                if (at + size > bytes.length) return null;
                for (let k = 0; k < run && i < count; k++, i++) pixel(at, i * 4);
                at += size;
            } else {
                if (at + run * size > bytes.length) return null;
                for (let k = 0; k < run && i < count; k++, i++) pixel(at + k * size, i * 4);
                at += run * size;
            }
        }
    }

    // Stored bottom row first unless the descriptor says top; right to left when it says so.
    const fromTop = (descriptor & 0x20) !== 0, fromRight = (descriptor & 0x10) !== 0;
    if (fromTop && !fromRight) return { width, height, pixels: raw };
    const pixels = new Uint8ClampedArray(count * 4);
    for (let y = 0; y < height; y++) {
        const row = fromTop ? y : height - 1 - y;
        for (let x = 0; x < width; x++) {
            const col = fromRight ? width - 1 - x : x;
            const src = (row * width + col) * 4, dst = (y * width + x) * 4;
            pixels[dst] = raw[src]; pixels[dst + 1] = raw[src + 1]; pixels[dst + 2] = raw[src + 2]; pixels[dst + 3] = raw[src + 3];
        }
    }
    return { width, height, pixels };
}

/** One colour of `depth` bits at `offset` (BGR(A) order, or grey) into `out` as RGBA. */
function readColour(bytes: Uint8Array, offset: number, depth: number, grey: boolean, out: Uint8Array | Uint8ClampedArray, at: number): void {
    if (grey) {
        const y = bytes[offset];
        out[at] = out[at + 1] = out[at + 2] = y;
        out[at + 3] = depth === 16 ? bytes[offset + 1] : 255;
        return;
    }
    if (depth === 15 || depth === 16) {
        const v = bytes[offset] | (bytes[offset + 1] << 8);
        out[at] = ((v >> 10) & 0x1f) * 255 / 31;
        out[at + 1] = ((v >> 5) & 0x1f) * 255 / 31;
        out[at + 2] = (v & 0x1f) * 255 / 31;
        out[at + 3] = 255;   // the attribute bit is rarely an alpha anyone meant
        return;
    }
    if (depth === 8) { out[at] = out[at + 1] = out[at + 2] = bytes[offset]; out[at + 3] = 255; return; }
    out[at] = bytes[offset + 2];
    out[at + 1] = bytes[offset + 1];
    out[at + 2] = bytes[offset];
    out[at + 3] = depth === 32 ? bytes[offset + 3] : 255;
}

/** A TGA re-encoded as PNG bytes, or null when it cannot be read (or no canvas is at hand to encode with). */
export async function tgaToPng(bytes: Uint8Array): Promise<Uint8Array | null> {
    const image = decodeTga(bytes);
    if (!image) return null;
    const data = new ImageData(image.pixels as unknown as Uint8ClampedArray<ArrayBuffer>, image.width, image.height);
    if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.putImageData(data, 0, 0);
        return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    }
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.putImageData(data, 0, 0);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}
