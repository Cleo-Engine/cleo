// A tile's file into what is drawn: a picture the GPU takes, or a terrain tile's heights. The browser's own decoders do
// the work, off the main thread; only reading a terrain tile's pixels back is done here, and a view needs few of those
// (mapTiles/content.ts).

import { decodeHeights, type HeightTile } from "./heights";
import type { TileContent } from "./loader";
import type { MapHeightEncoding } from "./sources";

/** A picture ready to upload, rows from the north, its colours multiplied by its alpha where it is see-through. */
export type TilePicture = ImageBitmap | ImageData;

/** The file as it was written: no colour conversion, which would change a terrain tile's metres, and nothing multiplied. */
const AS_WRITTEN: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };

function pixelsOf(bitmap: ImageBitmap): ImageData {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, bitmap.width, bitmap.height);
}

/** GPU bytes of a picture with its smaller copies. */
const pictureBytes = (width: number, height: number) => Math.ceil((width * height * 4 * 4) / 3);

export async function decodePicture(file: Blob): Promise<TileContent<TilePicture>> {
    const bitmap = await createImageBitmap(file, AS_WRITTEN);
    const bytes = pictureBytes(bitmap.width, bitmap.height);
    if (/jpe?g/i.test(file.type)) return { content: bitmap, bytes };
    // A picture that is see-through in places (a satellite's pass, where it did not look): the colours of its
    // see-through pixels must not bleed into the edge when the GPU reads between two pixels, so multiply them out.
    const pixels = pixelsOf(bitmap);
    const d = pixels.data;
    let solid = true;
    for (let i = 3; i < d.length; i += 4) {
        const a = d[i];
        if (a === 255) continue;
        solid = false;
        d[i - 3] = (d[i - 3] * a) / 255; d[i - 2] = (d[i - 2] * a) / 255; d[i - 1] = (d[i - 1] * a) / 255;
    }
    if (solid) return { content: bitmap, bytes };
    bitmap.close();
    return { content: pixels, bytes };
}

export function freePicture(picture: TilePicture): void {
    if ('close' in picture) picture.close();
}

export const decodeTerrain = (encoding: MapHeightEncoding) => async (file: Blob): Promise<TileContent<HeightTile>> => {
    const bitmap = await createImageBitmap(file, AS_WRITTEN);
    const pixels = pixelsOf(bitmap);
    bitmap.close();
    const tile = decodeHeights(pixels.data, pixels.width, encoding);
    return { content: tile, bytes: tile.data.byteLength };
};
