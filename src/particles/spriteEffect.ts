// A sprite effect (`.spritefx`): one baked flipbook played in place, a fire, a smoke plume, a blood spray, as the FX
// Creator rendered it. It says how its atlas is laid out and played, how big it stands and where its foot is, how it
// takes the scene's light (unlit, flat, six-way lightmaps or surface maps), whether it casts a shadow, and, for a
// liquid, the stain it leaves where it lands (a decal flipbook). Plain JSON on purpose: stored in the project, embedded
// in the nodes that play it (SpriteEffectNode), named by script fields (`@attribute hit: SpriteEffect`) and shipped in
// the application's asset table. Every reader goes through `parseSpriteEffect`, which is tolerant.
//
// No particle code here: the Particles feature draws an effect (spriteEffectSystem.ts) and this module stays small,
// for the core's asset kinds (core/properties/assetKinds.ts) to know the class without loading that feature.

import { clamp, clamp01, finiteOr } from '../core/math';

export const SPRITE_EFFECT_VERSION = 1;

/** How the effect takes the scene's light. */
export type SpriteEffectLighting = 'unlit' | 'lit' | 'sixWay' | 'surface';
/**
 * `camera`: faces the camera fully, as an octahedral impostor's card does; a multi-view bake turns through its views
 * on it. `upright`: turns about the vertical only (a one-view flame that must never lean back).
 */
export type SpriteEffectFacing = 'upright' | 'camera';

/** The views a bake from every angle holds (the FX Creator's `views`): see particles/particleViews.ts. */
export interface SpriteEffectViews {
    /** Views per side: N x N from every angle above the horizon, view-major in the atlas. */
    octahedral: number;
    /**
     * Where the effect's body sits, in tiles from the tile's middle, in its own frame (+Y up, the front view looking
     * along +Z): the views are lined up on it where they blend (particleViews.ts `ParticleViews.anchor`). Absent: the
     * middle.
     */
    anchor?: [number, number, number];
}

/** The sets a bake makes, views per side (particleViews.ts OCTAHEDRAL_VIEW_SIDES), here so this module needs no particle code. */
export const SPRITE_EFFECT_VIEW_SIDES = [4, 6, 8] as const;
const OCTAHEDRAL_SIDES: readonly number[] = SPRITE_EFFECT_VIEW_SIDES;

/** A liquid's stain: a decal flipbook laid on the ground under the effect, as it lands. */
export interface SpriteEffectStain {
    /** Base colour and coverage, the relief normal (OpenGL), and ORM, cut into the same cells. */
    colorTextureId: string;
    normalTextureId: string | null;
    ormTextureId: string | null;
    columns: number;
    rows: number;
    frames: number;
    fps: number;
    /** Metres across, along X and Z. */
    size: [number, number];
    /** Where its centre lies from the effect's foot, metres along X and Z. */
    offset: [number, number];
    /** How much of the base colour's coverage the albedo takes, 0..1 (a thin film tints less than it wets). */
    albedoOpacity: number;
    /** Multiplies the ORM map's roughness. */
    roughness: number;
    /** Seconds it stays once it has spread, before it fades. 0: it stays. */
    lifetime: number;
    /** Lay it at all. */
    enabled: boolean;
}

export interface SpriteEffectDef {
    version: number;
    /** The colour atlas. Under six-way lighting only its glow shows (times the negative map's alpha). */
    textureId: string | null;
    columns: number;
    rows: number;
    /** Frames per view: the atlas holds `frames` cells per view, view-major. */
    frames: number;
    fps: number;
    /** Loop the flipbook; off plays it once. */
    loop: boolean;
    /** Cross-fade from each frame into the next. */
    crossFade: boolean;
    /** A looping effect starts on a random frame, so a row of torches does not flicker as one. */
    randomStart: boolean;
    /** A multi-view bake's views, or null for one view. */
    views: SpriteEffectViews | null;
    /** Metres, the tile's longer side. */
    size: number;
    /** The tile's width over its height. */
    aspect: number;
    /** Where the effect's foot (its node's position) lies in the tile: 0..1 across, 0..1 up. */
    pivot: [number, number];
    facing: SpriteEffectFacing;
    lighting: SpriteEffectLighting;
    sixWayPositiveTextureId: string | null;
    sixWayNegativeTextureId: string | null;
    /** Surface lighting (a liquid): the base colour atlas drawn instead of `textureId`, and its maps. */
    albedoTextureId: string | null;
    normalTextureId: string | null;
    ormTextureId: string | null;
    roughness: number;
    metallic: number;
    /** Linear colour: the smoke's own colour under six-way lighting, a tint otherwise. */
    color: [number, number, number];
    opacity: number;
    /** Brightness: luminance multiplier on the colour (unlit effects glow by it). */
    brightness: number;
    /** HDR multiplier on the drawn colour: a fire's overdrive, so it blooms. */
    emissive: number;
    blend: 'alpha' | 'additive';
    /** Fade near what it meets over this many metres (soft particles). */
    softness: number;
    /** Casts a sun shadow from its silhouette (smoke on the ground; a flame does not). */
    castShadow: boolean;
    /** Draw the flipbook at all (a liquid can be the stain alone). */
    spray: boolean;
    stain: SpriteEffectStain | null;
}

export function defaultSpriteEffect(): SpriteEffectDef {
    return {
        version: SPRITE_EFFECT_VERSION, textureId: null, columns: 1, rows: 1, frames: 1, fps: 24, loop: true, crossFade: true,
        randomStart: true, views: null, size: 1, aspect: 1, pivot: [0.5, 0], facing: 'camera', lighting: 'unlit',
        sixWayPositiveTextureId: null, sixWayNegativeTextureId: null, albedoTextureId: null, normalTextureId: null,
        ormTextureId: null, roughness: 1, metallic: 0, color: [1, 1, 1], opacity: 1, brightness: 1, emissive: 1,
        blend: 'alpha', softness: 0.3, castShadow: false, spray: true, stain: null,
    };
}

const id = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const pick = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);
const pair = (v: unknown, fallback: [number, number]): [number, number] =>
    Array.isArray(v) ? [finiteOr(v[0], fallback[0]), finiteOr(v[1], fallback[1])] : [fallback[0], fallback[1]];

/**
 * Views from every angle, or null for one view. Only the sets a bake makes; an older bake's rings (eye-level, 45° and
 * top views) read as one view, the first, which leads its view-major atlas.
 */
function parseViews(raw: any): SpriteEffectViews | null {
    if (!raw || typeof raw !== 'object') return null;
    const side = Math.round(Number(raw.octahedral));
    if (!OCTAHEDRAL_SIDES.includes(side)) return null;
    // As particleViews.ts parseViewAnchor: three finite numbers within half a tile.
    const a = Array.isArray(raw.anchor) && raw.anchor.length === 3 ? raw.anchor.map((x: unknown) => Number(x)) : null;
    const anchor = a && a.every(Number.isFinite) ? a.map((x: number) => Math.min(0.5, Math.max(-0.5, x))) as [number, number, number] : null;
    return anchor && anchor.some(x => Math.abs(x) > 1e-4) ? { octahedral: side, anchor } : { octahedral: side };
}

/** How many views an effect's atlas holds (1 without `views`). */
export function spriteEffectViewCount(def: Pick<SpriteEffectDef, 'views'>): number {
    const side = Math.round(Number(def.views?.octahedral) || 0);
    return side >= 2 ? side * side : 1;
}

function parseStain(raw: any): SpriteEffectStain | null {
    if (!raw || typeof raw !== 'object' || !id(raw.colorTextureId)) return null;
    const columns = Math.max(1, Math.round(finiteOr(raw.columns, 1))), rows = Math.max(1, Math.round(finiteOr(raw.rows, 1)));
    const size = pair(raw.size, [1, 1]);
    return {
        colorTextureId: id(raw.colorTextureId)!, normalTextureId: id(raw.normalTextureId), ormTextureId: id(raw.ormTextureId),
        columns, rows, frames: clamp(Math.round(finiteOr(raw.frames, columns * rows)), 1, columns * rows),
        fps: Math.max(0, finiteOr(raw.fps, 24)),
        size: [Math.max(0.01, size[0]), Math.max(0.01, size[1])],
        offset: pair(raw.offset, [0, 0]),
        albedoOpacity: clamp01(finiteOr(raw.albedoOpacity, 1)),
        roughness: clamp01(finiteOr(raw.roughness, 1)),
        lifetime: Math.max(0, finiteOr(raw.lifetime, 0)),
        enabled: raw.enabled !== false,
    };
}

/** Read an effect from anything: missing fields take their defaults, nothing in it can break a draw. */
export function parseSpriteEffect(raw: any): SpriteEffectDef {
    const d = defaultSpriteEffect();
    if (!raw || typeof raw !== 'object') return d;
    const columns = Math.max(1, Math.round(finiteOr(raw.columns, 1))), rows = Math.max(1, Math.round(finiteOr(raw.rows, 1)));
    const views = parseViews(raw.views);
    const viewCount = spriteEffectViewCount({ views });
    const color = Array.isArray(raw.color) ? [0, 1, 2].map(i => Math.max(0, finiteOr(raw.color[i], 1))) as [number, number, number] : d.color;
    const lighting = pick(raw.lighting, ['unlit', 'lit', 'sixWay', 'surface'] as const, d.lighting);
    const out: SpriteEffectDef = {
        version: SPRITE_EFFECT_VERSION,
        textureId: id(raw.textureId),
        columns, rows,
        frames: clamp(Math.round(finiteOr(raw.frames, Math.floor((columns * rows) / viewCount))), 1, Math.max(1, Math.floor((columns * rows) / viewCount))),
        fps: Math.max(0, finiteOr(raw.fps, d.fps)),
        loop: raw.loop !== false,
        crossFade: raw.crossFade !== false,
        randomStart: raw.randomStart !== false,
        views,
        size: Math.max(0.01, finiteOr(raw.size, d.size)),
        aspect: clamp(finiteOr(raw.aspect, 1), 0.05, 20),
        pivot: pair(raw.pivot, d.pivot).map(v => clamp01(v)) as [number, number],
        facing: pick(raw.facing, ['upright', 'camera'] as const, d.facing),
        lighting,
        sixWayPositiveTextureId: id(raw.sixWayPositiveTextureId),
        sixWayNegativeTextureId: id(raw.sixWayNegativeTextureId),
        albedoTextureId: id(raw.albedoTextureId),
        normalTextureId: id(raw.normalTextureId),
        ormTextureId: id(raw.ormTextureId),
        roughness: clamp01(finiteOr(raw.roughness, d.roughness)),
        metallic: clamp01(finiteOr(raw.metallic, d.metallic)),
        color,
        opacity: clamp01(finiteOr(raw.opacity, 1)),
        brightness: Math.max(0, finiteOr(raw.brightness, d.brightness)),
        emissive: Math.max(0, finiteOr(raw.emissive, d.emissive)),
        blend: pick(raw.blend, ['alpha', 'additive'] as const, 'alpha'),
        softness: Math.max(0, finiteOr(raw.softness, d.softness)),
        castShadow: raw.castShadow === true,
        spray: raw.spray !== false,
        stain: parseStain(raw.stain),
    };
    return out;
}

export function cloneSpriteEffect(def: SpriteEffectDef): SpriteEffectDef {
    return parseSpriteEffect(JSON.parse(JSON.stringify(serializeSpriteEffect(def))));
}

export function serializeSpriteEffect(def: SpriteEffectDef): Record<string, unknown> {
    return JSON.parse(JSON.stringify(def));
}

/** Every texture an effect draws, for references, bundles and publishing. */
export function spriteEffectTextureIds(def: SpriteEffectDef): string[] {
    const ids = [def.textureId, def.sixWayPositiveTextureId, def.sixWayNegativeTextureId, def.albedoTextureId,
        def.normalTextureId, def.ormTextureId, def.stain?.colorTextureId, def.stain?.normalTextureId, def.stain?.ormTextureId];
    return [...new Set(ids.filter((x): x is string => !!x))];
}

/** The seconds one pass of the flipbook lasts. */
export function spriteEffectDuration(def: Pick<SpriteEffectDef, 'frames' | 'fps'>): number {
    return def.fps > 0 ? def.frames / def.fps : 0;
}

/**
 * A sprite effect as a script field holds it (`@attribute hit: SpriteEffect`): the definition, read once from the
 * application's asset table. `SpriteEffectNode.spawn(this.hit, …)` plays it.
 */
export class SpriteEffect {
    public readonly def: SpriteEffectDef;
    constructor(def: unknown) { this.def = parseSpriteEffect(def); }
    public static parse(json: unknown): SpriteEffect { return new SpriteEffect(json); }
    public serialize(): Record<string, unknown> { return serializeSpriteEffect(this.def); }
}
