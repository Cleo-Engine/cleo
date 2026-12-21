// The arithmetic the audio widgets share: decibels and gains, the fader's taper, semitones and playback rates, log
// scales for frequencies, and the readouts and typed values with units ("2k", "250 ms", "-6 dB", "-inf"). Pure: no
// DOM, no React, no engine, so a widget and its test read the same numbers.

import { formatCameraUnit, isCameraUnit, parseCameraUnit, type CameraUnit } from '../utils/cameraUnits';

/** A level at or below this is silence, and reads as "-inf". */
export const DB_FLOOR = -80;

export function dbToGain(db: number): number {
  return !Number.isFinite(db) || db <= DB_FLOOR ? 0 : Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  return gain > 0 ? Math.max(DB_FLOOR, 20 * Math.log10(gain)) : DB_FLOOR;
}

/**
 * A fader's position (0 at the bottom, 1 at the top) for a level in dB, `maxDb` at the top. The taper is the fourth
 * root of the gain: most of the travel goes to the levels a mix lives at (0 dB sits at about 70% with +12 at the top,
 * -20 at 40%), and the last fifth to the long fade into silence.
 */
export function faderPosition(db: number, maxDb = 12): number {
  if (db <= DB_FLOOR) return 0;
  return Math.min(1, Math.pow(dbToGain(db) / dbToGain(maxDb), 0.25));
}

/** The level in dB at a fader position (see {@link faderPosition}). */
export function faderDb(position: number, maxDb = 12): number {
  if (!(position > 0)) return DB_FLOOR;
  return Math.min(maxDb, gainToDb(Math.pow(Math.min(1, position), 4) * dbToGain(maxDb)));
}

export const semitonesToRate = (semitones: number): number => Math.pow(2, semitones / 12);
export const rateToSemitones = (rate: number): number => (rate > 0 ? 12 * Math.log2(rate) : 0);

/** 0..1 along a log axis from `min` to `max` (both > 0). */
export function logPosition(value: number, min: number, max: number): number {
  const lo = Math.log(Math.max(1e-12, min)), hi = Math.log(Math.max(1e-12, max));
  return hi > lo ? Math.min(1, Math.max(0, (Math.log(Math.max(1e-12, value)) - lo) / (hi - lo))) : 0;
}

/** The value at 0..1 along a log axis from `min` to `max`. */
export function logValue(position: number, min: number, max: number): number {
  const lo = Math.log(Math.max(1e-12, min)), hi = Math.log(Math.max(1e-12, max));
  return Math.exp(lo + (hi - lo) * Math.min(1, Math.max(0, position)));
}

// ---------------------------------------------------------------------------------------------------
// Readouts
// ---------------------------------------------------------------------------------------------------

/** "-6.0 dB", "+3.0 dB", "0.0 dB", "-inf"; `unit` false drops " dB". */
export function formatDb(db: number, options: { decimals?: number; unit?: boolean } = {}): string {
  if (!Number.isFinite(db) || db <= DB_FLOOR) return '-inf';
  const d = options.decimals ?? 1;
  const v = Number(db.toFixed(d));
  const text = `${v > 0 ? '+' : ''}${(v === 0 ? 0 : v).toFixed(d)}`;
  return options.unit === false ? text : `${text} dB`;
}

/** "250 Hz", "2.5 kHz", "12 kHz". */
export function formatHz(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return `${k >= 10 ? +k.toFixed(1) : +k.toFixed(2)} kHz`;
  }
  return `${hz >= 100 ? Math.round(hz) : +hz.toFixed(1)} Hz`;
}

/** "12 ms", "1.25 s", "1:05.2". */
export function formatSeconds(s: number): string {
  if (!Number.isFinite(s)) return '-';
  const a = Math.abs(s);
  if (a < 1) return `${+(s * 1000).toFixed(a < 0.01 ? 2 : a < 0.1 ? 1 : 0)} ms`;
  if (a < 60) return `${+s.toFixed(2)} s`;
  const m = Math.floor(a / 60);
  return `${s < 0 ? '-' : ''}${m}:${(a - m * 60).toFixed(1).padStart(4, '0')}`;
}

/** "+3 st", "-12 st", "0 st". */
export function formatSemitones(st: number): string {
  const v = Number(st.toFixed(2));
  return `${v > 0 ? '+' : ''}${v === 0 ? 0 : v} st`;
}

/** "75 %". */
export const formatPercent = (fraction: number): string => `${Math.round(fraction * 100)} %`;

// ---------------------------------------------------------------------------------------------------
// Typed values
// ---------------------------------------------------------------------------------------------------

/** The unit a value is shown and typed in: an audio one, or a camera setting's (utils/cameraUnits.ts). */
export type AudioUnit = 'db' | 'hz' | 's' | 'st' | '%' | 'ratio' | '' | CameraUnit;

/** The readout for `value` in `unit`. */
export function formatUnit(value: number, unit: AudioUnit): string {
  if (isCameraUnit(unit)) return formatCameraUnit(value, unit);
  switch (unit) {
    case 'db': return formatDb(value);
    case 'hz': return formatHz(value);
    case 's': return formatSeconds(value);
    case 'st': return formatSemitones(value);
    case '%': return formatPercent(value);
    case 'ratio': return `${+value.toFixed(1)}:1`;
    default: return String(+value.toFixed(3));
  }
}

const SUFFIX = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-zA-Z%:]*)\s*(\d*)$/;

/**
 * Read a typed value in `unit`, accepting the suffixes a person types: "2k" or "2 kHz" (2000 Hz), "250 ms" or
 * "0.25 s", "-6" or "-6 dB", "-inf" (silence), "50 %" (0.5), "4:1". A bare number is in the unit's own terms
 * (dB, Hz, seconds, semitones, a percentage). Null when it cannot be read.
 */
export function parseUnitValue(text: string, unit: AudioUnit): number | null {
  if (isCameraUnit(unit)) return parseCameraUnit(text, unit);
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (unit === 'db' && (t === '-inf' || t === '-∞' || t === 'inf' || t === 'off')) return DB_FLOOR;
  const match = SUFFIX.exec(t);
  if (!match) return null;
  const n = parseFloat(match[1]);
  if (!Number.isFinite(n)) return null;
  const suffix = match[2];
  switch (unit) {
    case 'hz':
      if (suffix === 'k' || suffix === 'khz') return n * 1000;
      if (suffix === '' || suffix === 'hz') return n;
      return null;
    case 's':
      if (suffix === 'ms') return n / 1000;
      if (suffix === '' || suffix === 's' || suffix === 'sec') return n;
      if (suffix === 'm' || suffix === 'min') return n * 60;
      return null;
    case 'db':
      return suffix === '' || suffix === 'db' ? n : null;
    case 'st':
      return suffix === '' || suffix === 'st' || suffix === 'semi' ? n : null;
    case '%':
      return suffix === '' || suffix === '%' ? n / 100 : null;
    case 'ratio':
      if (suffix === ':' && match[3]) return n / Math.max(1e-9, parseFloat(match[3]));
      return suffix === '' ? n : null;
    default:
      return suffix === '' ? n : null;
  }
}
