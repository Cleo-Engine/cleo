// World MACROS: four sliders over the whole graph -- Relief, Roughness, Feature size, Erosion -- each scaling the
// parameters of every node that has one of its kind (every landform's height, every noise's roughness...). The nodes'
// own parameters are never rewritten: evaluation, the live GPU preview, the cache keys and the export hash all read
// the EFFECTIVE graph this file derives, and at 1 (the default) that is the very same graph, so a world that never
// touches the sliders evaluates, caches and hashes exactly as before.

import type { WorldGraph } from './graphDoc';

export type MacroKey = 'relief' | 'roughness' | 'featureScale' | 'erosion';
export type WorldMacros = Record<MacroKey, number>;

export const MACRO_KEYS: readonly MacroKey[] = ['relief', 'roughness', 'featureScale', 'erosion'];
export const DEFAULT_MACROS: WorldMacros = { relief: 1, roughness: 1, featureScale: 1, erosion: 1 };
/** Each slider's range. */
export const MACRO_RANGE = { min: 0, max: 3 } as const;

interface Scaled {
  macro: MacroKey;
  /** Divide rather than multiply (a noise's Scale is features ACROSS the map: bigger features, fewer of them). */
  inverse?: boolean;
  min?: number;
  max?: number;
}

const relief = (max?: number): Scaled => ({ macro: 'relief', ...(max !== undefined ? { max } : {}) });
const rough = (min: number, max: number): Scaled => ({ macro: 'roughness', min, max });
const size = (inverse = false): Scaled => ({ macro: 'featureScale', inverse, min: 1e-4 });
const erode = (max?: number): Scaled => ({ macro: 'erosion', ...(max !== undefined ? { max } : {}) });

/** Which parameter of which node type each macro scales. */
export const MACRO_PARAMS: Readonly<Record<string, Readonly<Record<string, Scaled>>>> = {
  fractal: { amplitude: relief(), gain: rough(0.1, 0.9), scale: size(true) },
  noiseLayer: { amplitude: relief(), gain: rough(0.1, 0.9), scale: size(true) },
  continental: { highlands: relief(), scale: size(true) },
  mountain: { height: relief(), ridges: rough(0, 1), radius: size() },
  ridge: { height: relief(), width: size() },
  valley: { depth: relief(), width: size() },
  plateau: { radius: size() },
  crater: { depth: relief(), rim: relief(), radius: size() },
  volcano: { height: relief(), gullies: rough(0, 1), radius: size() },
  mesa: { height: relief(), irregularity: rough(0, 0.5), radius: size() },
  canyon: { depth: relief(), width: size() },
  dunes: { height: relief(), irregularity: rough(0, 1), wavelength: size() },
  island: { height: relief(), irregularity: rough(0, 0.5), radius: size() },
  erosionFilter: { depth: erode(), spacing: size() },
  fluvial: { age: erode(4) },
  thermal: { rate: erode(1) },
  droplet: { erosion: erode(1), deposition: erode(1) },
};

/** The macros a document stores, read with defaults (and clamped). */
export function normaliseMacros(raw: unknown): WorldMacros {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<MacroKey, unknown>>;
  const out = { ...DEFAULT_MACROS };
  for (const k of MACRO_KEYS) {
    const v = r[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(MACRO_RANGE.max, Math.max(MACRO_RANGE.min, v));
  }
  return out;
}

/** Whether the macros change nothing. */
export const macrosAreIdentity = (m: Partial<WorldMacros> | undefined): boolean => !m || MACRO_KEYS.every(k => (m[k] ?? 1) === 1);

/** A node's parameter as the macros make it: `value` scaled by its macro, clamped to the parameter's range. */
export function scaledParam(type: string, key: string, value: unknown, macros: Partial<WorldMacros>): unknown {
  const s = MACRO_PARAMS[type]?.[key];
  if (!s || typeof value !== 'number') return value;
  const m = macros[s.macro] ?? 1;
  if (m === 1) return value;
  let v = s.inverse ? value / Math.max(1e-4, m) : value * m;
  if (s.min !== undefined) v = Math.max(s.min, v);
  if (s.max !== undefined) v = Math.min(s.max, v);
  return v;
}

/** How much a macro moves one node: the factor it applies to its first scaled parameter, or null when none does. */
export function macroFactor(type: string, macros: Partial<WorldMacros>): number | null {
  const entries = Object.values(MACRO_PARAMS[type] ?? {});
  for (const s of entries) {
    const m = macros[s.macro] ?? 1;
    if (m !== 1) return s.inverse ? 1 / Math.max(1e-4, m) : m;
  }
  return null;
}

/**
 * The graph the macros make: every scaled parameter of every node scaled (its defaults filling what the node does not
 * set). The same object when the macros are all 1, so nothing downstream sees a difference.
 */
export function effectiveGraph(g: WorldGraph, macros: Partial<WorldMacros> | undefined, defaultsOf?: (type: string) => Record<string, unknown>): WorldGraph {
  if (macrosAreIdentity(macros)) return g;
  let changed = false;
  const nodes = g.nodes.map(n => {
    const table = MACRO_PARAMS[n.type];
    if (!table) return n;
    const base = { ...(defaultsOf?.(n.type) ?? {}), ...n.params };
    const params = { ...n.params };
    let any = false;
    for (const key of Object.keys(table)) {
      if (!(key in base)) continue;
      const v = scaledParam(n.type, key, base[key], macros!);
      if (v !== base[key]) { params[key] = v; any = true; }
    }
    if (!any) return n;
    changed = true;
    return { ...n, params };
  });
  return changed ? { ...g, nodes } : g;
}
