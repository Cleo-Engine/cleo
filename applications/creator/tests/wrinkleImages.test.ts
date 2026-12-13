import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { encodePng } from '../src/motion/face/wrinkleImages';

// The wrinkle maps are written as PNG without a canvas, so a region mask keeps its colour where its alpha (a region
// of its own) is 0.

/** The pixels of a PNG this encoder wrote (one IDAT, filter 1 rows). */
function readPng(png: Uint8Array): { width: number; height: number; pixels: Uint8Array } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  let o = 8, width = 0, height = 0;
  const idat: Uint8Array[] = [];
  while (o < png.length) {
    const len = view.getUint32(o), type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const data = png.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { width = view.getUint32(o + 8); height = view.getUint32(o + 12); expect([data[8], data[9]]).toEqual([8, 6]); }
    if (type === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    expect(raw[row]).toBe(1);
    for (let i = 0; i < width * 4; i++) pixels[y * width * 4 + i] = (raw[row + 1 + i] + (i >= 4 ? pixels[y * width * 4 + i - 4] : 0)) & 255;
  }
  return { width, height, pixels };
}

describe('wrinkle map PNGs', () => {
  it('round-trips every channel, colour under a zero alpha included', async () => {
    const width = 5, height = 3;
    const pixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 37 + 11) & 255;
    for (let p = 0; p < width * height; p += 2) pixels[p * 4 + 3] = 0;
    const back = readPng(await encodePng({ pixels, width, height }));
    expect(back.width).toBe(width);
    expect(back.height).toBe(height);
    expect([...back.pixels]).toEqual([...pixels]);
  });
});
