// Where a slider's values sit along its track. Linear is the input's own; `log` spreads frequencies so each octave
// gets the same travel (20 Hz to 20 kHz on one track); `fader` is the audio fader's taper (audio/audioMath.ts), in dB.
// Pure: no DOM.

import { faderDb, faderPosition, logPosition, logValue } from '../audio/audioMath';

export interface SliderScale {
  /** 0..1 along the track for a value. */
  toPosition(value: number): number;
  /** The value at 0..1 along the track. */
  fromPosition(position: number): number;
}

export type SliderScaleKind = 'linear' | 'log' | 'fader' | SliderScale;

export function sliderScale(kind: SliderScaleKind | undefined, min: number, max: number): SliderScale {
  if (kind && typeof kind === 'object') return kind;
  switch (kind) {
    case 'log':
      return { toPosition: v => logPosition(v, min, max), fromPosition: p => logValue(p, min, max) };
    case 'fader':
      return { toPosition: v => faderPosition(v, max), fromPosition: p => faderDb(p, max) };
    default: {
      const span = max - min;
      return {
        toPosition: v => (span > 0 ? Math.min(1, Math.max(0, (v - min) / span)) : 0),
        fromPosition: p => min + span * Math.min(1, Math.max(0, p)),
      };
    }
  }
}

/** `value` on the nearest multiple of `step` from `min` (no rounding for a step of 0), without float dust. */
export function quantize(value: number, step: number, min = 0): number {
  if (!(step > 0)) return value;
  const decimals = Math.min(10, Math.max(0, Math.ceil(-Math.log10(step)) + 1));
  return Number((min + Math.round((value - min) / step) * step).toFixed(decimals));
}
