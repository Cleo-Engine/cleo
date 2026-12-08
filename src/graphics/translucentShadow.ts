import { EXTRA_BITS, activeExtrasMask } from './materialExtras';
import { COVERAGE_BITS, coverageMapsOf, masksOpacity } from './materialCoverage';
import { HASH_SEED, mixNumber, mixString } from './shadowMath';

/**
 * Translucent Shadow: a material's opt-in (`config.translucentShadow`) for a shadow that lets light through
 * instead of being black, from the sun's near cascades and the spot lights. Point lights and the far cascade
 * keep the plain depth shadow. This module is the material half and has no device: which materials cast one,
 * what each casts (`shadowTintOf`), the transmittance rule's CPU twin, the thin-lens model's CPU twin, and the
 * allocator of the tint atlas's layers. The passes are render/translucentShadows.ts and render/shadows.ts; the
 * shaders chunks/translucentShadowCaster.wgsl (casting) and chunks/shadowTint.wgsl (receiving).
 *
 * THE RULE. The light that gets past a surface where it stands:
 *
 *     T = direct + a * t * Ct
 *
 * - `a`, its coverage: the Opacity it blends with (times its texture's alpha on Basic, and times the textures
 *   graphics/materialCoverage.ts names) while it is Transparent, 1 while it is not, and raised toward its rim by the
 *   Fresnel opacity extra (seen from the light).
 * - `t`, its Translucency (PBR; 0 elsewhere), and `Ct` its base colour blended toward the translucency tint as
 *   the shaders do (chunks/translucencyTint.wgsl `transmissionAlbedo`): what the covered part lets through, in
 *   its own colour. Without Translucency a see-through surface casts a lighter GREY shadow; with it, a coloured one.
 * - `direct`, the uncovered part: `1 - a`, white -- or, with the Refraction extra, `(1 - a)(1 - F)(1 - metallic)`
 *   tinted by its base colour (as much as `refractBaseTint` says) and the Refraction Tint over its thickness, as the
 *   view through it is. A mapped metallic is read per texel, as the surface reads it.
 *
 * LENSING. A refracting SOLID (Thickness above 0, lit models) does not let its direct part straight through: the
 * caustic pass moves it to where it lands, refracted at each vertex with the deviation DOUBLED about the caster's
 * mid-plane -- the thin-lens model, which focuses a glass ball at its real focal length (`thinLensCrossing`).
 * A thin sheet (Thickness 0) is two parallel faces, which bend nothing: it is tinted straight through.
 */

/** The shading models a translucent shadow is resolved for. Skinned twins count as their base model. */
export type TintModel = 'pbr' | 'blinn_phong' | 'cel' | 'basic';

/** What this module reads of a material (graphics/material.ts `Material`): structural, so tests need no device. */
export interface TintMaterial {
    type: string;
    foliage?: boolean;
    properties: Map<string, any>;
    textures: Map<string, string>;
    config: {
        transparent?: boolean; castShadow?: boolean; wireframe?: boolean; translucentShadow?: boolean;
    };
}

/** One material's translucent shadow, as the caster programs take it. */
export interface ShadowTintInputs {
    model: TintModel;
    /** The vertex layout it is drawn with: Basic has no normal, so no Fresnel and no lensing. */
    family: 'lit' | 'basic';
    /** Linear base colour. */
    baseColor: [number, number, number];
    /** The colour texture whose rgb (sRGB) multiplies it, or null. */
    colorTexture: string | null;
    /**
     * Whether that texture's alpha scales the coverage: a transparent Basic material's, as its surface blends, or a
     * lit one's with `alphaFromTexture` (graphics/materialCoverage.ts).
     */
    textureAlpha: boolean;
    /** The opacity map whose red scales the coverage (a transparent material's with `opacityFromMask`), or null. */
    opacityMap: string | null;
    /**
     * Where its metallic comes from: the scalar alone, the packed ORM map's blue instead, or the map times the scalar
     * (Material.PBR `factorsScaleMaps`). PBR only.
     */
    metallicFromMap: 'none' | 'replace' | 'scale';
    /** Opacity while Transparent, else 1. */
    coverage: number;
    translucency: number;
    /** rgb = the translucency tint, a = its blend. */
    translucencyTint: [number, number, number, number];
    metallic: number;
    /** Fresnel opacity: the coverage at a grazing angle, and how tight the rim is. Lit and transparent only. */
    fresnel: { edge: number; power: number } | null;
    refraction: {
        ior: number;
        /** The Refraction Tint over its thickness (Beer-Lambert); Basic's is the Tint itself, as its surface's is. */
        absorb: [number, number, number];
        /** A lit solid: the caustic pass places its direct light. */
        lens: boolean;
        /** How far apart red and blue's indices sit (Dispersion), as the surface spreads them. */
        spread: number;
        /** How much the base colour tints what passes (Refraction's `refractBaseTint`); Basic's is always 1. */
        baseTint: number;
        ripple: number;
        rippleScale: number;
        rippleSpeed: number;
        rippleStatic: boolean;
    } | null;
    /** Every input above as one number, for the tint layers' hashes. */
    key: number;
}

const MODELS: Readonly<Record<string, TintModel>> = {
    pbr: 'pbr', blinn_phong: 'blinn_phong', blinn_phongSkinned: 'blinn_phong',
    cel: 'cel', celSkinned: 'cel', basic: 'basic', basicSkinned: 'basic',
};

/** The model a material's type resolves to, or null for one that casts no translucent shadow (terrain, custom, water). */
export function tintModelOf(m: { type: string }): TintModel | null {
    return MODELS[m.type] ?? null;
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const rgb = (v: unknown, fallback: [number, number, number] = [1, 1, 1]): [number, number, number] =>
    Array.isArray(v) && v.length >= 3 ? [num(v[0], fallback[0]), num(v[1], fallback[1]), num(v[2], fallback[2])] : [...fallback];

/**
 * Whether `m` casts a translucent shadow: it asks for one, it casts at all, and there is something for light to
 * get through -- it is Transparent, or a PBR material with Translucency. Custom, terrain and water materials never.
 */
export function castsTranslucentShadow(m: TintMaterial | null | undefined): boolean {
    if (!m || m.config.translucentShadow !== true || m.config.castShadow === false || m.config.wireframe) return false;
    const model = tintModelOf(m);
    if (!model) return false;
    if (m.config.transparent === true) return true;
    return model === 'pbr' && num(m.properties.get('translucency'), 0) > 0;
}

/** What `m`'s translucent shadow is drawn with, or null when it casts none (see `castsTranslucentShadow`). */
export function shadowTintOf(m: TintMaterial): ShadowTintInputs | null {
    if (!castsTranslucentShadow(m)) return null;
    const model = tintModelOf(m)!;
    const p = m.properties;
    const family = model === 'basic' ? 'basic' : 'lit';
    const transparent = m.config.transparent === true;

    let baseColor: [number, number, number];
    let colorTexture: string | null = null;
    if (model === 'pbr') {
        baseColor = rgb(p.get('baseColor'));
        if (p.get('hasBaseColorTexture')) colorTexture = m.textures.get('baseColorTexture') ?? null;
    } else if (model === 'basic') {
        // Authored in sRGB: its shader decodes it (chunks/basicForward.wgsl `toLinear`).
        baseColor = rgb(p.get('color')).map(c => Math.pow(Math.max(c, 0), 2.2)) as [number, number, number];
        if (p.get('hasTexture')) colorTexture = m.textures.get('texture') ?? null;
    } else {
        baseColor = rgb(p.get('diffuse'));
        if (p.get('hasBaseTexture')) colorTexture = m.textures.get('baseTexture') ?? null;
    }
    const coverage = transparent ? clamp01(num(p.get('opacity'), 1)) : 1;
    const translucency = model === 'pbr' ? clamp01(num(p.get('translucency'), 0)) : 0;
    const tintRaw = p.get('translucencyTint');
    const translucencyTint: [number, number, number, number] = model === 'pbr' && Array.isArray(tintRaw) && tintRaw.length >= 4
        ? [clamp01(num(tintRaw[0], 1)), clamp01(num(tintRaw[1], 1)), clamp01(num(tintRaw[2], 1)), clamp01(num(tintRaw[3], 0))]
        : [1, 1, 1, 0];
    const metallic = model === 'pbr' ? clamp01(num(p.get('metallic'), 0)) : 0;
    const metallicFromMap: ShadowTintInputs['metallicFromMap'] = model !== 'pbr' || !p.get('hasMetallicMap') ? 'none'
        : p.get('factorsScaleMaps') === true ? 'scale' : 'replace';
    const coverageBits = coverageMapsOf(m);
    const opacityMap = masksOpacity(m) ? m.textures.get('maskMap') ?? null : null;
    const textureAlpha = colorTexture !== null && transparent
        && (model === 'basic' || (coverageBits & COVERAGE_BITS.textureAlpha) !== 0);

    // The transparency extras act only while the material is Transparent (`activeExtrasMask`), and only those
    // its model can draw.
    const mask = activeExtrasMask(m);
    const fresnel = family === 'lit' && (mask & EXTRA_BITS.fresnelOpacity) !== 0
        ? { edge: clamp01(num(p.get('fresnelEdgeOpacity'), 1)), power: Math.max(0.01, num(p.get('fresnelPower'), 3)) }
        : null;
    let refraction: ShadowTintInputs['refraction'] = null;
    if ((mask & EXTRA_BITS.refraction) !== 0) {
        const color = rgb(p.get('refractAbsorbColor')).map(c => Math.max(c, 1e-4)) as [number, number, number];
        const thickness = Math.max(0, num(p.get('refractThickness'), 0.05));
        const distance = Math.max(1e-3, num(p.get('refractAbsorbDistance'), 1));
        const ior = family === 'lit' ? Math.max(1, num(p.get('refractIor'), 1.5)) : 1;
        refraction = {
            ior,
            absorb: family === 'lit' ? color.map(c => Math.pow(c, thickness / distance)) as [number, number, number] : color,
            lens: family === 'lit' && thickness > 0,
            spread: family === 'lit' ? (ior - 1) * 0.25 * clamp01(num(p.get('refractDispersion'), 0)) : 0,
            baseTint: family === 'lit' ? clamp01(num(p.get('refractBaseTint'), 1)) : 1,
            ripple: clamp01(num(p.get('refractRipple'), 0)),
            rippleScale: Math.max(0.01, num(p.get('refractRippleScale'), 4)),
            rippleSpeed: Math.max(0, num(p.get('refractRippleSpeed'), 0.5)),
            rippleStatic: p.get('refractRippleStatic') === true,
        };
    }

    let key = mixString(HASH_SEED, model);
    for (const v of baseColor) key = mixNumber(key, v);
    key = mixString(key, colorTexture ?? '');
    key = mixNumber(mixNumber(mixNumber(key, coverage), translucency), metallic);
    key = mixString(mixNumber(mixString(key, metallicFromMap), textureAlpha ? 1 : 0), opacityMap ?? '');
    for (const v of translucencyTint) key = mixNumber(key, v);
    if (fresnel) key = mixNumber(mixNumber(key, fresnel.edge), fresnel.power);
    if (refraction) {
        key = mixNumber(mixNumber(mixNumber(key, refraction.ior), refraction.spread), refraction.lens ? 1 : 0);
        key = mixNumber(key, refraction.baseTint);
        for (const v of refraction.absorb) key = mixNumber(key, v);
        key = mixNumber(mixNumber(mixNumber(mixNumber(key, refraction.ripple), refraction.rippleScale),
                                  refraction.rippleSpeed), refraction.rippleStatic ? 1 : 0);
    }
    return {
        model, family, baseColor, colorTexture, textureAlpha, opacityMap, metallicFromMap,
        coverage, translucency, translucencyTint, metallic, fresnel, refraction, key,
    };
}

/** Whether a translucent shadow animates (an unfrozen ripple on a lensing solid): its layer redraws every frame. */
export function tintAnimates(t: ShadowTintInputs, caustics: boolean): boolean {
    const r = t.refraction;
    return !!r && caustics && r.lens && r.ripple > 0 && !r.rippleStatic && r.rippleSpeed > 0;
}

const LUMA: readonly [number, number, number] = [0.2126, 0.7152, 0.0722];

/** chunks/translucencyTint.wgsl `transmissionAlbedo`: `albedo` blended toward `tint`, luminance-matched. */
export function transmissionAlbedo(albedo: readonly number[], tint: readonly number[], blend: number): [number, number, number] {
    if (blend <= 0) return [albedo[0], albedo[1], albedo[2]];
    const tl = Math.max(tint[0] * LUMA[0] + tint[1] * LUMA[1] + tint[2] * LUMA[2], 1e-4);
    const al = albedo[0] * LUMA[0] + albedo[1] * LUMA[1] + albedo[2] * LUMA[2];
    const b = clamp01(blend);
    return [0, 1, 2].map(i => albedo[i] + (tint[i] * (al / tl) - albedo[i]) * b) as [number, number, number];
}

/** Schlick's Fresnel for an index of refraction, at `cos` to the normal. */
export function schlickFresnel(ior: number, cos: number): number {
    const f0 = Math.pow((ior - 1) / (ior + 1), 2);
    return f0 + (1 - f0) * Math.pow(1 - clamp01(cos), 5);
}

/**
 * The CPU twin of the multiply pass (chunks/translucentShadowCaster.wgsl): the light that gets straight past a
 * texel of the surface, `cos` the angle to the light at it. A lensing solid's direct share is left to the caustic
 * pass (`caustics`), so only its translucency remains here.
 */
export function transmitted(t: ShadowTintInputs, cos: number = 1, caustics: boolean = true): [number, number, number] {
    let a = t.coverage;
    if (t.fresnel) a = clamp01(a + (t.fresnel.edge - a) * Math.pow(1 - clamp01(cos), t.fresnel.power));
    const ct = transmissionAlbedo(t.baseColor, t.translucencyTint, t.translucencyTint[3]);
    const out = ct.map(c => c * a * t.translucency) as [number, number, number];
    const r = t.refraction;
    if (r) {
        if (!(r.lens && caustics)) {
            const k = (1 - a) * (1 - schlickFresnel(r.ior, cos)) * (1 - t.metallic);
            for (let i = 0; i < 3; i++) out[i] += r.absorb[i] * (1 + (t.baseColor[i] - 1) * r.baseTint) * k;
        }
    } else {
        for (let i = 0; i < 3; i++) out[i] += 1 - a;
    }
    return out;
}

/**
 * The thin-lens model the caustic pass bends light by, for a glass ball of radius `radius` and index `ior`: where a
 * ray travelling along +z at height `height` off the axis crosses it again, measured from the ball's centre. The
 * ray enters at the front, refracts (GLSL `refract`), and leaves the mid-plane through the centre turned by TWICE
 * that refraction's deviation. Paraxially that is `n R / (2 (n - 1))`, the ball lens's focal length.
 */
export function thinLensCrossing(radius: number, ior: number, height: number): number {
    const z = -Math.sqrt(Math.max(radius * radius - height * height, 0));
    const n = [height / radius, 0, z / radius];   // the outward normal at the entry
    const i = [0, 0, 1];
    const eta = 1 / ior;
    const ni = n[0] * i[0] + n[1] * i[1] + n[2] * i[2];
    const k = 1 - eta * eta * (1 - ni * ni);
    const d1 = k < 0 ? i : i.map((v, c) => eta * v - (eta * ni + Math.sqrt(k)) * n[c]);
    const id = i[0] * d1[0] + i[1] * d1[1] + i[2] * d1[2];
    const d = d1.map((v, c) => 2 * id * v - i[c]);
    // The mid-plane point along the light: the entry moved on to the plane through the centre.
    const o = [height, 0, 0];
    if (Math.abs(d[0]) < 1e-12) return Infinity;
    const s = -o[0] / d[0];
    return o[2] + s * d[2];
}

/**
 * The views a translucent shadow can be drawn for: the sun's near cascades (0-3) and the spot shadow layers (4-7).
 * The far cascade and the point cubes keep the plain depth shadow.
 */
export const TINT_VIEWS = 8;
export const TINT_SPOT_VIEW = 4;

/** The layer counts the tint atlas grows through. */
const TINT_CAPACITIES = [2, 4, 8] as const;

/** Frames with no translucent caster in any view before the atlas is let go. */
export const TINT_IDLE_FRAMES = 300;

/**
 * Which tint-atlas layer each view draws into. A view keeps its layer from frame to frame (its cache stays
 * good); demand only GROWS the atlas at the next `plan` -- reallocating mid-frame would destroy a texture bind
 * groups already hold -- so a view past the capacity goes untinted for a frame.
 */
export class TintLayerAllocator {
    private _capacity = 0;
    private readonly _layerOf = new Int32Array(TINT_VIEWS).fill(-1);
    /** Views that wanted a layer this frame (bit per view), and the views touched at all. */
    private _demand = 0;
    private _touched = 0;
    private _idle = 0;

    public get capacity(): number { return this._capacity; }

    /** The layer `view` holds, or -1. */
    public layerOf(view: number): number { return this._layerOf[view]; }

    /**
     * The layer `view` draws into this frame: the one it held, else a free one; -1 when it wants none (its layer
     * is released) or none is free (the atlas grows at the next `plan`).
     */
    public assign(view: number, wants: boolean): number {
        this._touched |= 1 << view;
        if (!wants) { this._layerOf[view] = -1; return -1; }
        this._demand |= 1 << view;
        const held = this._layerOf[view];
        if (held >= 0 && held < this._capacity) return held;
        for (let layer = 0; layer < this._capacity; layer++) {
            let taken = false;
            for (let v = 0; v < TINT_VIEWS; v++) if (v !== view && this._layerOf[v] === layer) { taken = true; break; }
            if (!taken) { this._layerOf[view] = layer; return layer; }
        }
        this._layerOf[view] = -1;
        return -1;
    }

    /** A view not redrawn this frame (a staggered cascade) keeps its layer, and its demand. */
    public hold(view: number): number {
        this._touched |= 1 << view;
        const held = this._layerOf[view];
        if (held >= 0) this._demand |= 1 << view;
        return held;
    }

    /**
     * Close the frame: views nobody touched lose their layer (a spot light gone), and the capacity the atlas
     * should have from now on comes back -- grown to fit this frame's demand, or 0 once nothing has wanted a
     * layer for `TINT_IDLE_FRAMES` frames. Call before the frame's passes, then `reset` if it changed.
     */
    public plan(): number {
        for (let v = 0; v < TINT_VIEWS; v++) if (!(this._touched & (1 << v))) this._layerOf[v] = -1;
        let need = 0;
        for (let v = 0; v < TINT_VIEWS; v++) if (this._demand & (1 << v)) need++;
        this._demand = 0;
        this._touched = 0;
        if (need === 0) {
            this._idle++;
            return this._idle > TINT_IDLE_FRAMES ? 0 : this._capacity;
        }
        this._idle = 0;
        if (need <= this._capacity) return this._capacity;
        return TINT_CAPACITIES.find(c => c >= need) ?? TINT_CAPACITIES[TINT_CAPACITIES.length - 1];
    }

    /** The atlas was (re)allocated with `capacity` layers: every layer handed out before is gone. */
    public reset(capacity: number): void {
        this._capacity = capacity;
        this._layerOf.fill(-1);
    }
}
