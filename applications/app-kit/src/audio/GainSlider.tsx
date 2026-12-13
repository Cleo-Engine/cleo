import React from 'react';
import { Slider, type SliderProps } from '../ui/Slider';
import { DB_FLOOR, formatDb } from './audioMath';

export interface GainSliderProps extends Omit<SliderProps, 'min' | 'max' | 'scale' | 'unit' | 'readout' | 'step'> {
  /** dB. */
  value: number;
  /** The top of the track, dB (the bottom is silence). */
  maxDb?: number;
  /** dB a double-click on the track returns to. */
  resetDb?: number;
}

/**
 * A level in dB on a horizontal slider: the fader's taper (0 dB at about 70% of the track with +12 at the end), a dB
 * readout ("-inf" at the bottom) that takes a typed level, and double-click back to 0 dB.
 */
export function GainSlider({ value, maxDb = 12, resetDb = 0, onChange, ...rest }: GainSliderProps) {
  return (
    <Slider {...rest} value={value} min={DB_FLOOR} max={maxDb} step={0.1} scale='fader' unit='db'
      readout={v => formatDb(v)} readoutClassName={rest.readoutClassName ?? 'w-[58px]'}
      onChange={onChange} onReset={() => onChange(resetDb)} />
  );
}
