// The readouts and typed values of a camera's settings, as a camera body writes them: "35 mm", "f/2.8",
// "1/500 s", "ISO 400", "5600 K", "3 stops", "2.5 m". Pure: no DOM, no React, no engine.

/** A camera setting's unit. */
export type CameraUnit = 'mm' | 'fstop' | 'shutter' | 'iso' | 'kelvin' | 'stops' | 'm';

export const CAMERA_UNITS: readonly CameraUnit[] = ['mm', 'fstop', 'shutter', 'iso', 'kelvin', 'stops', 'm'];

export function isCameraUnit(unit: unknown): unit is CameraUnit {
  return typeof unit === 'string' && (CAMERA_UNITS as readonly string[]).includes(unit);
}

const trim = (v: number, digits: number) => String(+v.toFixed(digits));

/**
 * The readout for `value` in `unit`. A shutter faster than 0.3 s reads as a fraction, as on a camera's dial
 * (1/500 s), slower in seconds (0.5 s, 2 s); an aperture to one decimal under f/10 (f/2.8) and whole above (f/16).
 */
export function formatCameraUnit(value: number, unit: CameraUnit): string {
  if (!Number.isFinite(value)) return value > 0 ? '∞' : String(value);
  switch (unit) {
    case 'mm': return `${trim(value, value < 10 ? 2 : 1)} mm`;
    case 'fstop': return `f/${value < 10 ? trim(value, 1) : String(Math.round(value))}`;
    case 'shutter':
      if (value > 0 && value < 0.3) return `1/${Math.round(1 / value)} s`;
      return `${trim(value, value < 10 ? 1 : 0)} s`;
    case 'iso': return `ISO ${Math.round(value)}`;
    case 'kelvin': return `${Math.round(value)} K`;
    case 'stops': return `${trim(value, 1)} ${Math.abs(value) === 1 ? 'stop' : 'stops'}`;
    case 'm': return `${trim(value, value < 10 ? 2 : 1)} m`;
  }
}

const NUMBER = String.raw`([+-]?(?:\d+\.?\d*|\.\d+))`;

/**
 * Read a typed value in `unit`, accepting what a person types: "35" or "35mm"; "2.8", "f2.8" or "f/2.8"; "1/500",
 * "1/500 s", "0.5", "2s" or "250 ms"; "400" or "ISO 400"; "5600" or "5600 K"; "3", "3 stops", "ND8" (a filter's
 * factor) or "ND 0.9" (its optical density); "2.5", "2.5 m", "250 cm" or "inf". Null when it cannot be read.
 */
export function parseCameraUnit(text: string, unit: CameraUnit): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return null;
  const whole = (re: string) => new RegExp(`^${re}$`).exec(t);
  const num = (s: string) => { const n = parseFloat(s); return Number.isFinite(n) ? n : null; };
  switch (unit) {
    case 'mm': { const m = whole(`${NUMBER} ?(mm)?`); return m ? num(m[1]) : null; }
    case 'fstop': { const m = whole(`(?:f ?/? ?)?${NUMBER}`); return m ? num(m[1]) : null; }
    case 'shutter': {
      const frac = whole(`${NUMBER} ?/ ?${NUMBER} ?(s|sec)?`);
      if (frac) { const a = num(frac[1]), b = num(frac[2]); return a !== null && b ? a / b : null; }
      const m = whole(`${NUMBER} ?(ms|s|sec|")?`);
      if (!m) return null;
      const n = num(m[1]);
      return n === null ? null : m[2] === 'ms' ? n / 1000 : n;
    }
    case 'iso': { const m = whole(`(?:iso ?)?${NUMBER}`); return m ? num(m[1]) : null; }
    case 'kelvin': { const m = whole(`${NUMBER} ?(k|kelvin)?`); return m ? num(m[1]) : null; }
    case 'stops': {
      const nd = whole(`nd ?${NUMBER}`);
      if (nd) {
        const x = num(nd[1]);
        if (x === null || x <= 0) return null;
        // ND8 is a factor (3 stops); ND 0.9 an optical density (0.3 a stop).
        return x >= 2 ? Math.log2(x) : x / Math.log10(2);
      }
      const m = whole(`${NUMBER} ?(stops?|ev)?`);
      return m ? num(m[1]) : null;
    }
    case 'm': {
      if (t === 'inf' || t === '∞' || t === 'infinity') return Infinity;
      const m = whole(`${NUMBER} ?(m|cm|mm)?`);
      if (!m) return null;
      const n = num(m[1]);
      return n === null ? null : m[2] === 'cm' ? n / 100 : m[2] === 'mm' ? n / 1000 : n;
    }
  }
}
