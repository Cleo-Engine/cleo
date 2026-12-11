// The weights shown as heat: a 256 x 1 ramp, blue for none of the bone through green and yellow to red for all of
// it, read by each vertex's u (paintSession.ts `heatUvs`) on an unlit material. Made once, on first use.
//
// The Basic material is unlit: the ramp's colours are what is drawn (scaled by HEAT_GAIN against the stage's
// exposure; 1 reads true there).

import { Material, TextureManager } from 'cleo';
import { encodePngRgba8 } from '../../../core/png';

/** Brightness of the heat colours against the stage's exposure (measured: 1 reads true, 2 already washes out). */
const HEAT_GAIN = 1;

const STOPS: [number, [number, number, number]][] = [
  [0, [0.05, 0.08, 0.45]], [0.25, [0.0, 0.55, 0.95]], [0.5, [0.1, 0.85, 0.25]], [0.75, [0.98, 0.85, 0.1]], [1, [0.95, 0.12, 0.08]],
];

export function rampPixels(): Uint8Array {
  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < STOPS.length - 2 && t > STOPS[k + 1][0]) k++;
    const [t0, a] = STOPS[k], [t1, b] = STOPS[k + 1];
    const u = (t - t0) / (t1 - t0);
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(255 * (a[c] + (b[c] - a[c]) * u));
    out[i * 4 + 3] = 255;
  }
  return out;
}

let made: Promise<Material> | null = null;

/** The heat material (one, shared). */
export function heatMaterial(): Promise<Material> {
  return made ??= encodePngRgba8(256, 1, rampPixels()).then(png => {
    const id = TextureManager.Instance.addTextureFromBytes(png, 'image/png', { wrapping: 'clamp', mipMap: false });
    return Material.Basic({ color: [HEAT_GAIN, HEAT_GAIN, HEAT_GAIN], texture: id ?? undefined, opacity: 1 }, { castShadow: false });
  });
}
