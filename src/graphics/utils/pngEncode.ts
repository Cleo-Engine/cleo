// RGBA8 pixels encoded as PNG bytes, with whatever canvas is at hand: an OffscreenCanvas (a worker, or a page), else
// a document canvas. How an image no browser decodes (a TGA, a KTX2) becomes one it does before a texture keeps it.
//
// A 2D canvas stores premultiplied alpha, so colour under partial alpha comes back rounded (exact where alpha is 0
// or 255). Good enough for an imported texture; not a lossless round trip of arbitrary data in alpha.

/** `pixels` (rows top-down, `width` x `height`) as PNG bytes, or null when there is no canvas to encode with. */
export async function rgbaToPng(pixels: Uint8ClampedArray, width: number, height: number): Promise<Uint8Array | null> {
    const data = new ImageData(pixels as unknown as Uint8ClampedArray<ArrayBuffer>, width, height);
    if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.putImageData(data, 0, 0);
        return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    }
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.putImageData(data, 0, 0);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}
