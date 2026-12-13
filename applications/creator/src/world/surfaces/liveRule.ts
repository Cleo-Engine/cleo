// A surface as a LIVE RULE: instead of the mask the World bakes, its landscape-material slot in Studio carries an
// engine blend rule (terrain/terrainLayers.ts TerrainBlendRule: an elevation band, a slope band, edge noise,
// opacity), so the surface follows the landscape as it is sculpted there. The engine's rule is narrower than a
// World's conditions, so only a surface whose placement it can state converts: Height (or Height above water, read as
// height above the sea: a rule cannot see lakes) and Slope conditions joined by "and", its Breakup as the rule's edge
// noise, its Post opacity as the rule's opacity. Anything else stays baked, and `liveRuleOf` says why.

import type { TerrainBlendRule } from 'cleo/terrain/terrainLayers';
import { INPUT_INFO, type SurfaceCondition, type SurfaceLayer } from './surfaceDoc';

const COMBINE_WORDS: Record<SurfaceCondition['combine'], string> = { multiply: 'and', max: 'or', add: 'add', subtract: 'subtract', min: 'min' };

/** The inputs the engine's rule can state, and the band of it each fills. */
const LIVE_INPUTS: Partial<Record<SurfaceCondition['input'], 'elevation' | 'slope'>> = { height: 'elevation', heightAboveWater: 'elevation', slope: 'slope' };

export type LiveRuleResult = { ok: true; rule: TerrainBlendRule } | { ok: false; reasons: string[] };

/**
 * One fade for both edges, as the engine's rule has: the fade of the edge that matters when the band runs to the end
 * of the input's range (snow above 1800 m: its lower edge), else the mean of the two.
 */
export function oneFalloff(c: Pick<SurfaceCondition, 'input' | 'min' | 'max' | 'falloffLow' | 'falloffHigh'>): number {
  const [lo, hi] = INPUT_INFO[c.input].domain;
  const lowMatters = c.min > lo, highMatters = c.max < hi;
  if (lowMatters && !highMatters) return c.falloffLow;
  if (highMatters && !lowMatters) return c.falloffHigh;
  return (c.falloffLow + c.falloffHigh) / 2;
}

/**
 * The engine blend rule that places `s` as its conditions do, or why it cannot. `heightBlend` is the surface
 * material's (its look, not its placement). `seaMetres` is the world's sea level (m above its origin), which a Height
 * above water band is offset by. The base surface is not placed by a rule: it covers everything.
 */
export function liveRuleOf(s: SurfaceLayer, index: number, seaMetres = 0): LiveRuleResult {
  if (index === 0) return { ok: false, reasons: ['the base covers the whole map'] };
  const reasons: string[] = [];
  const conditions = s.conditions.filter(c => c.enabled);
  const seen = new Set<string>();
  conditions.forEach((c, i) => {
    const info = INPUT_INFO[c.input];
    const into = LIVE_INPUTS[c.input];
    if (!into) reasons.push(`${info.label} (only Height, Height above water and Slope)`);
    else if (seen.has(into)) reasons.push(into === 'slope' ? 'a second Slope condition' : 'a second height condition');
    if (into) seen.add(into);
    if (c.invert) reasons.push(`Not on ${info.label}`);
    if (i > 0 && c.combine !== 'multiply') reasons.push(`"${COMBINE_WORDS[c.combine]}" joining ${info.label} (only "and")`);
  });
  const p = s.post;
  if (p.expand !== 0) reasons.push('Post Expand');
  if (p.blur !== 0) reasons.push('Post Blur');
  if (p.contrast !== 0) reasons.push('Post Contrast');
  if (reasons.length) return { ok: false, reasons: [...new Set(reasons)] };

  const band = (into: 'elevation' | 'slope') => {
    const c = conditions.find(x => LIVE_INPUTS[x.input] === into);
    if (!c) return { enabled: false, min: 0, max: into === 'elevation' ? 100 : 90, falloff: 5 };
    // Above the sea, in metres above the world's origin (what the landscape's elevation is).
    const shift = c.input === 'heightAboveWater' ? seaMetres : 0;
    return { enabled: true, min: c.min + shift, max: c.max + shift, falloff: Math.max(0, oneFalloff(c)) };
  };
  const b = s.breakup;
  return {
    ok: true,
    rule: {
      elevation: band('elevation'),
      slope: band('slope'),
      noise: { amount: Math.min(1, Math.max(0, b.amount)), scale: Math.max(0.01, b.scale), seed: b.seed },
      heightBlend: Math.min(1, Math.max(0, s.preview.heightBlend)),
      opacity: Math.min(1, Math.max(0, p.opacity)),
    },
  };
}

/** The live rule a surface publishes with: its rule when it is set to live and can be one, else null (baked). */
export function publishedRule(s: SurfaceLayer, index: number, seaMetres = 0): TerrainBlendRule | null {
  if (!s.preview.live) return null;
  const r = liveRuleOf(s, index, seaMetres);
  return r.ok ? r.rule : null;
}

/** A world's sea level in metres above its origin (0 for a document without settings). */
export function seaMetresOf(doc: { settings?: { seaLevel: number; heightScale: number } }): number {
  return doc.settings ? doc.settings.seaLevel * doc.settings.heightScale : 0;
}
