import { definePresets, type Preset } from '../core/presets';

/**
 * Material EXTRAS: optional parts of a material's shaders, switched on one at a time on top of its shading
 * model (Studio's material editor shows them as toggleable categories in an Extras card).
 *
 *   simulation  Foliage       wind, interaction, variation, weather (terrain foliage layers)
 *   lighting    Subsurface    light wrapping past the terminator and glowing through thin parts (skin, wax)
 *               Clearcoat     a second, clear specular layer on top (car paint, lacquer)
 *               Anisotropy    highlights stretched along a direction (brushed metal, hair)
 *               Iridescence   thin-film colour that shifts with the angle (soap bubbles, oil)
 *   surface     Wetness       darker, glossier, as wet (by hand or following the Weather volumes)
 *               Cover         snow, dust, moss... settled on what faces up
 *               Rim glow      an emissive Fresnel rim (ghosts, pickups, shields)
 *               Dissolve      burned away by noise, with a glowing edge (death, teleport)
 *
 * Every extra but Foliage is one BIT of the material's `extrasMask` property, which the shaders read as
 * `u_material.extrasMask`: a model draws through its program's `extras` variant when any bit is set, and that
 * variant tests each bit in uniform control flow. Its settings are ordinary material properties, written to
 * the shader by name like every other (`u_material.sssColor`). Foliage is the material's `foliage` flag and
 * has variants of its own (programVariants.ts foliageProgramFor); it is listed here so the editor offers it
 * beside the others, and is switched through `setMaterialExtra` in material.ts.
 *
 * Serialized as `extras: { subsurface: { on: true, ...every setting } }`, an entry per extra that is ON and
 * nothing at all when none is, so a material that never used one keeps its exact bytes. `on: true` and the
 * FULL settings are always written: a material instance (Studio) overrides dotted keys over this JSON, and an
 * instance that switches its parent's extra off leaves an empty `{}` behind, which must read as off.
 *
 * This module knows materials only through {@link ExtrasMaterial}, so the material module can import it.
 */

export type ExtraId = 'foliage' | 'subsurface' | 'clearcoat' | 'anisotropy' | 'iridescence'
    | 'wetness' | 'cover' | 'rimGlow' | 'dissolve';
export type ExtraGroup = 'simulation' | 'lighting' | 'surface';
/**
 * The shading models extras are offered on. Skinned twins count as their base model. Basic (unlit) takes none:
 * its vertex layout carries no normal and its programs also draw sprites and editor helpers.
 */
export type ExtrasShading = 'pbr' | 'blinn_phong' | 'cel';

/** What an extra's setting is: a number, a linear RGB colour, an on/off switch, or an angle in degrees. */
export type ExtraFieldKind = 'number' | 'color' | 'toggle' | 'angle';
export type ExtraValue = number | boolean | number[];

export interface ExtraField {
    /** The material property, and the shader's `u_material.<key>`. */
    readonly key: string;
    readonly label: string;
    readonly kind: ExtraFieldKind;
    readonly default: ExtraValue;
    readonly min?: number;
    readonly max?: number;
    readonly step?: number;
}

export interface ExtraSpec {
    readonly id: ExtraId;
    readonly group: ExtraGroup;
    readonly label: string;
    /** Its bit in `extrasMask`; 0 for Foliage, which is the material's `foliage` flag instead. */
    readonly bit: number;
    readonly shading: readonly ExtrasShading[];
    readonly fields: readonly ExtraField[];
    readonly presets: readonly Preset<Record<string, ExtraValue>>[];
}

/** The minimum of a material this module reads and writes. */
export interface ExtrasMaterial {
    type: string;
    foliage?: boolean;
    properties: Map<string, any>;
}

/** The bits of `extrasMask`, and of the shaders' `EXTRA_*` constants (chunks/materialExtras.wgsl). */
export const EXTRA_BITS = {
    subsurface: 1, clearcoat: 2, anisotropy: 4, iridescence: 8,
    wetness: 16, cover: 32, rimGlow: 64, dissolve: 128,
} as const;

/** The extras that change how LIGHT is shaded: they need the G-buffer's extras target (render/gBufferLayout.ts). */
export const LIGHTING_EXTRAS_MASK = EXTRA_BITS.subsurface | EXTRA_BITS.clearcoat | EXTRA_BITS.anisotropy | EXTRA_BITS.iridescence;

const LIT: readonly ExtrasShading[] = ['pbr', 'blinn_phong', 'cel'];

const num = (key: string, label: string, def: number, min: number, max: number, step = 0.01): ExtraField =>
    ({ key, label, kind: 'number', default: def, min, max, step });
const color = (key: string, label: string, def: number[]): ExtraField => ({ key, label, kind: 'color', default: def });
const toggle = (key: string, label: string, def = false): ExtraField => ({ key, label, kind: 'toggle', default: def });
const angle = (key: string, label: string, def = 0): ExtraField => ({ key, label, kind: 'angle', default: def, min: 0, max: 360, step: 1 });

type Entry = [id: string, label: string, description: string, options: Record<string, ExtraValue>];
const presetsOf = (fields: readonly ExtraField[], entries: Entry[]) => {
    const base: Record<string, ExtraValue> = {};
    for (const f of fields) base[f.key] = f.default;
    return definePresets(base, entries);
};

const SUBSURFACE_FIELDS: readonly ExtraField[] = [
    color('sssColor', 'Scatter colour', [0.95, 0.35, 0.22]),
    num('sssRadius', 'Radius', 0.5, 0, 1),
    num('sssTransmission', 'Transmission', 0.25, 0, 1),
    num('sssDistortion', 'Distortion', 0.25, 0, 1),
    num('sssPower', 'Falloff', 4, 1, 16, 0.1),
    num('sssThickness', 'Thickness', 0.5, 0, 1),
];
const CLEARCOAT_FIELDS: readonly ExtraField[] = [
    num('coatAmount', 'Amount', 1, 0, 1),
    num('coatRoughness', 'Roughness', 0.05, 0, 1),
    color('coatTint', 'Tint', [1, 1, 1]),
    toggle('coatUsesNormalMap', 'Follows normal map'),
];
const ANISOTROPY_FIELDS: readonly ExtraField[] = [
    num('anisoStrength', 'Strength', 0.6, -1, 1),
    angle('anisoRotation', 'Rotation'),
    toggle('anisoRadial', 'Radial'),
];
const IRIDESCENCE_FIELDS: readonly ExtraField[] = [
    num('iridStrength', 'Strength', 1, 0, 1),
    num('iridIor', 'Film IOR', 1.3, 1, 2.5),
    num('iridThicknessMin', 'Thinnest (nm)', 250, 0, 1200, 1),
    num('iridThicknessMax', 'Thickest (nm)', 450, 0, 1200, 1),
];
const WETNESS_FIELDS: readonly ExtraField[] = [
    num('wetAmount', 'Amount', 0.6, 0, 1),
    num('wetPorosity', 'Porosity', 0.5, 0, 1),
    toggle('wetFollowsWeather', 'Follows weather'),
];
const COVER_FIELDS: readonly ExtraField[] = [
    color('coverColor', 'Colour', [0.92, 0.94, 0.98]),
    num('coverAmount', 'Amount', 0.5, 0, 1),
    num('coverSharpness', 'Sharpness', 0.6, 0, 1),
    num('coverRoughness', 'Roughness', 0.7, 0, 1),
    num('coverBreakup', 'Breakup', 0.4, 0, 1),
    num('coverScale', 'Breakup size', 2, 0.05, 50, 0.05),
    toggle('coverFollowsWeather', 'Follows weather'),
];
const RIM_GLOW_FIELDS: readonly ExtraField[] = [
    color('rimGlowColor', 'Colour', [0.4, 0.8, 1]),
    num('rimGlowPower', 'Tightness', 3, 0.5, 16, 0.1),
    num('rimGlowStrength', 'Intensity', 2, 0, 50, 0.1),
];
const DISSOLVE_FIELDS: readonly ExtraField[] = [
    num('dissolveAmount', 'Amount', 0.3, 0, 1),
    num('dissolveScale', 'Noise size', 0.25, 0.01, 20, 0.01),
    num('dissolveEdgeWidth', 'Edge width', 0.05, 0, 0.5),
    color('dissolveEdgeColor', 'Edge colour', [1, 0.45, 0.1]),
    num('dissolveEdgeIntensity', 'Edge intensity', 8, 0, 50, 0.1),
];

/** Every extra, in the order the editor lists them. */
export const EXTRAS: readonly ExtraSpec[] = [
    { id: 'foliage', group: 'simulation', label: 'Foliage', bit: 0, shading: LIT, fields: [], presets: [] },
    {
        id: 'subsurface', group: 'lighting', label: 'Subsurface', bit: EXTRA_BITS.subsurface, shading: LIT,
        fields: SUBSURFACE_FIELDS,
        // Scatter colours after the albedos of Jensen's measured media (cream, marble, skim milk) and
        // Pixar's skin notes; the radius and falloff are tuned by eye on the preview sphere.
        presets: presetsOf(SUBSURFACE_FIELDS, [
            ['skin', 'Skin', 'Red light bleeds into the shadow side; ears and fingers glow against the light.',
                { sssColor: [0.95, 0.35, 0.22], sssRadius: 0.55, sssTransmission: 0.2, sssDistortion: 0.25, sssPower: 6, sssThickness: 0.6 }],
            ['wax', 'Wax', 'A candle: soft, warm and glowing right through.',
                { sssColor: [1, 0.72, 0.42], sssRadius: 0.75, sssTransmission: 0.5, sssDistortion: 0.3, sssPower: 3, sssThickness: 0.35 }],
            ['marble', 'Marble', 'Cool stone that softens its shadows a little and passes almost no light.',
                { sssColor: [0.83, 0.79, 0.75], sssRadius: 0.4, sssTransmission: 0.1, sssDistortion: 0.2, sssPower: 8, sssThickness: 0.75 }],
            ['jade', 'Jade', 'Green, deep and glassy, lit from inside where it is thin.',
                { sssColor: [0.45, 0.9, 0.55], sssRadius: 0.6, sssTransmission: 0.45, sssDistortion: 0.35, sssPower: 4, sssThickness: 0.4 }],
            ['milk', 'Milk', 'Bright and diffuse, with almost no hard shadow edge.',
                { sssColor: [0.82, 0.81, 0.68], sssRadius: 0.85, sssTransmission: 0.35, sssDistortion: 0.3, sssPower: 3, sssThickness: 0.5 }],
            ['soap', 'Soap', 'A bar of soap: pastel, soft and slightly translucent.',
                { sssColor: [1, 0.85, 0.9], sssRadius: 0.7, sssTransmission: 0.4, sssDistortion: 0.3, sssPower: 4, sssThickness: 0.45 }],
            ['cream', 'Cream', 'Thick, warm and soft-edged.',
                { sssColor: [0.98, 0.9, 0.72], sssRadius: 0.8, sssTransmission: 0.35, sssDistortion: 0.25, sssPower: 4, sssThickness: 0.65 }],
        ]),
    },
    {
        id: 'clearcoat', group: 'lighting', label: 'Clearcoat', bit: EXTRA_BITS.clearcoat, shading: LIT,
        fields: CLEARCOAT_FIELDS,
        presets: presetsOf(CLEARCOAT_FIELDS, [
            ['carPaint', 'Car paint', 'A hard, mirror-like coat over the paint.', { coatAmount: 1, coatRoughness: 0.03 }],
            ['lacquer', 'Lacquer', 'A deep, faintly warm gloss.', { coatAmount: 1, coatRoughness: 0.08, coatTint: [1, 0.97, 0.92] }],
            ['varnishedWood', 'Varnished wood', 'An amber varnish that follows the grain.',
                { coatAmount: 0.8, coatRoughness: 0.15, coatTint: [1, 0.92, 0.8], coatUsesNormalMap: true }],
            ['glazedCeramic', 'Glazed ceramic', 'A glassy glaze over the clay.', { coatAmount: 1, coatRoughness: 0.02, coatUsesNormalMap: true }],
            ['polishedPlastic', 'Polished plastic', 'A thinner, softer sheen.', { coatAmount: 0.6, coatRoughness: 0.12 }],
        ]),
    },
    {
        id: 'anisotropy', group: 'lighting', label: 'Anisotropy', bit: EXTRA_BITS.anisotropy, shading: LIT,
        fields: ANISOTROPY_FIELDS,
        presets: presetsOf(ANISOTROPY_FIELDS, [
            ['brushedMetal', 'Brushed metal', 'Highlights drawn out across the brushing.', { anisoStrength: 0.8 }],
            ['hair', 'Hair', 'A bright band around the strands, which run along the texture\'s v.', { anisoStrength: 0.9, anisoRotation: 90 }],
            ['satin', 'Satin', 'A soft, stretched sheen.', { anisoStrength: 0.5 }],
            ['vinyl', 'Vinyl', 'Circular grooves: the highlight runs round the centre.', { anisoStrength: 0.85, anisoRadial: true }],
            ['brushedDisc', 'Brushed disc', 'A spun metal disc.', { anisoStrength: 0.7, anisoRadial: true }],
        ]),
    },
    {
        id: 'iridescence', group: 'lighting', label: 'Iridescence', bit: EXTRA_BITS.iridescence, shading: LIT,
        fields: IRIDESCENCE_FIELDS,
        presets: presetsOf(IRIDESCENCE_FIELDS, [
            ['soapBubble', 'Soap bubble', 'Swirling bands of every colour.', { iridStrength: 1, iridIor: 1.33, iridThicknessMin: 200, iridThicknessMax: 800 }],
            ['oilSlick', 'Oil slick', 'Purples and greens over a dark surface.', { iridStrength: 0.8, iridIor: 1.45, iridThicknessMin: 300, iridThicknessMax: 700 }],
            ['beetleShell', 'Beetle shell', 'Green turning to gold toward the edges.', { iridStrength: 1, iridIor: 1.6, iridThicknessMin: 350, iridThicknessMax: 550 }],
            ['pearl', 'Pearl', 'A faint pink-green shimmer.', { iridStrength: 0.5, iridIor: 1.5, iridThicknessMin: 300, iridThicknessMax: 420 }],
            ['anodizedTitanium', 'Anodized titanium', 'Strong blues and golds on metal.', { iridStrength: 1, iridIor: 2.3, iridThicknessMin: 100, iridThicknessMax: 300 }],
        ]),
    },
    {
        id: 'wetness', group: 'surface', label: 'Wetness', bit: EXTRA_BITS.wetness, shading: LIT,
        fields: WETNESS_FIELDS,
        presets: presetsOf(WETNESS_FIELDS, [
            ['damp', 'Damp', 'A little darker, a little shinier.', { wetAmount: 0.35, wetPorosity: 0.5 }],
            ['rainSoaked', 'Rain-soaked', 'Dark and glossy, as after a downpour.', { wetAmount: 0.9, wetPorosity: 0.7 }],
            ['glossy', 'Glossy', 'Wet but not porous: shinier without darkening.', { wetAmount: 1, wetPorosity: 0.1 }],
        ]),
    },
    {
        id: 'cover', group: 'surface', label: 'Cover', bit: EXTRA_BITS.cover, shading: LIT,
        fields: COVER_FIELDS,
        presets: presetsOf(COVER_FIELDS, [
            ['snow', 'Snow', 'Bright snow on everything that faces the sky.', {}],
            ['frost', 'Frost', 'A thin, glittering rime that reaches round the sides.',
                { coverColor: [0.85, 0.9, 0.95], coverAmount: 0.8, coverSharpness: 0.2, coverRoughness: 0.35, coverBreakup: 0.6, coverScale: 0.5 }],
            ['dust', 'Dust', 'A dull grey-brown film on the tops.',
                { coverColor: [0.62, 0.55, 0.45], coverAmount: 0.6, coverSharpness: 0.3, coverRoughness: 0.95, coverBreakup: 0.5, coverScale: 1 }],
            ['sand', 'Sand', 'Drifts of pale sand on the flat parts.',
                { coverColor: [0.85, 0.75, 0.55], coverAmount: 0.45, coverSharpness: 0.7, coverRoughness: 0.9, coverBreakup: 0.45, coverScale: 1.5 }],
            ['moss', 'Moss', 'Patches of green moss on the tops.',
                { coverColor: [0.25, 0.38, 0.12], coverAmount: 0.5, coverSharpness: 0.5, coverRoughness: 0.85, coverBreakup: 0.7, coverScale: 0.8 }],
            ['ash', 'Ash', 'A dark grey layer, as after a fire.',
                { coverColor: [0.35, 0.34, 0.33], coverAmount: 0.6, coverSharpness: 0.4, coverRoughness: 0.95, coverBreakup: 0.4, coverScale: 1 }],
        ]),
    },
    {
        id: 'rimGlow', group: 'surface', label: 'Rim glow', bit: EXTRA_BITS.rimGlow, shading: LIT,
        fields: RIM_GLOW_FIELDS,
        presets: presetsOf(RIM_GLOW_FIELDS, [
            ['ghost', 'Ghost', 'A pale glow round the silhouette.', { rimGlowColor: [0.55, 0.85, 1], rimGlowPower: 2, rimGlowStrength: 3 }],
            ['pickup', 'Pickup', 'A warm gold outline that catches the eye.', { rimGlowColor: [1, 0.85, 0.3], rimGlowPower: 3, rimGlowStrength: 4 }],
            ['shield', 'Shield', 'A broad blue glow, brightest at the edges.', { rimGlowColor: [0.3, 0.6, 1], rimGlowPower: 1.5, rimGlowStrength: 6 }],
            ['holo', 'Holo', 'A thin cyan edge, like a hologram.', { rimGlowColor: [0.2, 1, 0.8], rimGlowPower: 4, rimGlowStrength: 3 }],
        ]),
    },
    {
        id: 'dissolve', group: 'surface', label: 'Dissolve', bit: EXTRA_BITS.dissolve, shading: LIT,
        fields: DISSOLVE_FIELDS,
        presets: presetsOf(DISSOLVE_FIELDS, [
            ['burn', 'Burn', 'Eaten away from glowing orange edges.', {}],
            ['teleport', 'Teleport', 'Fine blue sparks of a fading body.',
                { dissolveScale: 0.08, dissolveEdgeWidth: 0.04, dissolveEdgeColor: [0.3, 0.8, 1], dissolveEdgeIntensity: 20 }],
            ['ashAway', 'Ash away', 'Crumbling to dark ash, with no glow.',
                { dissolveScale: 0.5, dissolveEdgeWidth: 0.1, dissolveEdgeColor: [0.25, 0.22, 0.2], dissolveEdgeIntensity: 0 }],
        ]),
    },
];

const BY_ID = new Map<ExtraId, ExtraSpec>(EXTRAS.map(e => [e.id, e]));

/** The spec of one extra. */
export function extraSpec(id: ExtraId): ExtraSpec {
    return BY_ID.get(id)!;
}

/** A material type's shading model, its skinned twin counted as itself; null for one that takes no extras. */
export function extrasShadingOf(type: string): ExtrasShading | null {
    const base = type.endsWith('Skinned') ? type.slice(0, -'Skinned'.length) : type;
    return base === 'pbr' || base === 'blinn_phong' || base === 'cel' ? base : null;
}

/** The extras a material of `type` can take, in the editor's order. */
export function extrasFor(type: string): ExtraSpec[] {
    const shading = extrasShadingOf(type);
    return shading ? EXTRAS.filter(e => e.shading.includes(shading)) : [];
}

/** The material's `extrasMask`: the bits of the extras that are on (Foliage is not one of them). */
export function extrasMaskOf(m: ExtrasMaterial | null | undefined): number {
    const v = m?.properties.get('extrasMask');
    return typeof v === 'number' && Number.isFinite(v) ? v | 0 : 0;
}

/** Whether `id` is on. Foliage reads the material's `foliage` flag. */
export function isExtraOn(m: ExtrasMaterial, id: ExtraId): boolean {
    if (id === 'foliage') return m.foliage === true;
    return (extrasMaskOf(m) & extraSpec(id).bit) !== 0;
}

/** Whether any extra but Foliage is on: the model draws through its program's `extras` variant. */
export function hasExtras(m: ExtrasMaterial | null | undefined): boolean {
    return extrasMaskOf(m) !== 0;
}

/** Whether a LIGHTING extra is on (Subsurface, Clearcoat, Anisotropy, Iridescence). */
export function hasLightingExtras(m: ExtrasMaterial | null | undefined): boolean {
    return (extrasMaskOf(m) & LIGHTING_EXTRAS_MASK) !== 0;
}

/** Whether a material dissolves: it needs a program that can discard, and a shadow that does too. */
export function dissolves(m: ExtrasMaterial | null | undefined): boolean {
    return (extrasMaskOf(m) & EXTRA_BITS.dissolve) !== 0;
}

/** One setting made safe: the field's kind and range, its default for anything unusable. */
function sanitize(field: ExtraField, v: unknown): ExtraValue {
    switch (field.kind) {
        case 'toggle':
            return v === true || v === 1;
        case 'color': {
            const d = field.default as number[];
            if (!Array.isArray(v) || v.length < 3) return [...d];
            return [0, 1, 2].map(i => {
                const x = Number(v[i]);
                return Number.isFinite(x) ? Math.max(0, x) : d[i];
            });
        }
        default: {
            const x = Number(v);
            if (v === undefined || v === null || v === '' || !Number.isFinite(x)) return field.default as number;
            if (field.kind === 'angle') return ((x % 360) + 360) % 360;
            return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, x));
        }
    }
}

/** Write `cfg` over the extra's settings; anything `cfg` leaves out keeps its current value (or its default). */
export function applyExtra(m: ExtrasMaterial, id: ExtraId, cfg: Record<string, unknown> = {}): void {
    for (const field of extraSpec(id).fields) {
        const v = field.key in cfg ? cfg[field.key] : m.properties.get(field.key);
        m.properties.set(field.key, sanitize(field, v));
    }
}

/** The extra's settings, defaults filled in. */
export function extraValues(m: ExtrasMaterial, id: ExtraId): Record<string, ExtraValue> {
    const out: Record<string, ExtraValue> = {};
    for (const field of extraSpec(id).fields) out[field.key] = sanitize(field, m.properties.get(field.key));
    return out;
}

/**
 * Switch an extra (not Foliage — see `setMaterialExtra` in material.ts) on or off. On fills every setting it
 * lacks, because they are uniforms and a missing one would read what the previous draw left. Off keeps the
 * settings in memory, so switching back on restores them; they are not serialized while it is off.
 */
export function setExtraBit(m: ExtrasMaterial, id: Exclude<ExtraId, 'foliage'>, on: boolean): void {
    const bit = extraSpec(id).bit;
    if (on) applyExtra(m, id);
    const mask = on ? (extrasMaskOf(m) | bit) : (extrasMaskOf(m) & ~bit);
    if (mask === 0) m.properties.delete('extrasMask');
    else m.properties.set('extrasMask', mask);
}

/** Apply one of the extra's presets by id. False for an unknown one. */
export function applyExtraPreset(m: ExtrasMaterial, id: ExtraId, presetId: string): boolean {
    const preset = extraSpec(id).presets.find(p => p.id === presetId);
    if (!preset) return false;
    applyExtra(m, id, preset.options);
    return true;
}

/** Copy a colour, so the JSON never shares an array with the live material. */
const jsonValue = (v: ExtraValue): ExtraValue => Array.isArray(v) ? [...v] : v;

/**
 * The extras as serialized JSON, `{ extras: {...} }`, or `{}` when none is on. Foliage is written here only
 * for a shading model whose serialized `type` cannot say it (PBR's says `'foliage'`).
 */
export function extrasJson(m: ExtrasMaterial): { extras?: Record<string, Record<string, ExtraValue>> } {
    const out: Record<string, Record<string, ExtraValue>> = {};
    const shading = extrasShadingOf(m.type);
    if (m.foliage === true && shading !== null && shading !== 'pbr') out.foliage = { on: true };
    for (const spec of EXTRAS) {
        if (spec.id === 'foliage' || !isExtraOn(m, spec.id)) continue;
        const entry: Record<string, ExtraValue> = { on: true };
        const values = extraValues(m, spec.id);
        for (const key of Object.keys(values)) entry[key] = jsonValue(values[key]);
        out[spec.id] = entry;
    }
    return Object.keys(out).length ? { extras: out } : {};
}

/**
 * Read `extras` JSON back onto a material: each entry with `on: true` is switched on with its settings. Foliage
 * is NOT applied here (the material module does it, through `setFoliage`); `foliageOf` reports it.
 */
export function parseExtras(m: ExtrasMaterial, json: unknown): void {
    if (!json || typeof json !== 'object') return;
    const extras = json as Record<string, unknown>;
    for (const spec of EXTRAS) {
        if (spec.id === 'foliage') continue;
        const entry = extras[spec.id] as Record<string, unknown> | undefined;
        if (!entry || typeof entry !== 'object' || entry.on !== true) continue;
        applyExtra(m, spec.id, entry);
        setExtraBit(m, spec.id as Exclude<ExtraId, 'foliage'>, true);
    }
}

/** Whether serialized `extras` JSON switches Foliage on. */
export function foliageOf(json: unknown): boolean {
    const entry = json && typeof json === 'object' ? (json as Record<string, any>).foliage : undefined;
    return !!entry && typeof entry === 'object' && entry.on === true;
}

/**
 * The material extras a glTF material's standard extensions describe, as `{ id: settings }` for `setMaterialExtra`
 * and `applyExtra`: KHR_materials_clearcoat, KHR_materials_anisotropy and KHR_materials_iridescence. Their textures
 * are not read (the extras take no maps); each factor becomes the setting it names, with the extension's defaults.
 */
export function extrasOfGltfExtensions(ext: Record<string, any> | undefined): Partial<Record<ExtraId, Record<string, ExtraValue>>> {
    const out: Partial<Record<ExtraId, Record<string, ExtraValue>>> = {};
    if (!ext || typeof ext !== 'object') return out;
    const num = (v: unknown, d: number) => typeof v === 'number' && Number.isFinite(v) ? v : d;
    const coat = ext.KHR_materials_clearcoat;
    if (coat && num(coat.clearcoatFactor, 0) > 0)
        out.clearcoat = { coatAmount: num(coat.clearcoatFactor, 0), coatRoughness: num(coat.clearcoatRoughnessFactor, 0) };
    const aniso = ext.KHR_materials_anisotropy;
    if (aniso && num(aniso.anisotropyStrength, 0) !== 0)
        out.anisotropy = { anisoStrength: num(aniso.anisotropyStrength, 0),
                           anisoRotation: num(aniso.anisotropyRotation, 0) * 180 / Math.PI };
    const irid = ext.KHR_materials_iridescence;
    if (irid && num(irid.iridescenceFactor, 0) > 0)
        out.iridescence = { iridStrength: num(irid.iridescenceFactor, 0), iridIor: num(irid.iridescenceIor, 1.3),
                            iridThicknessMin: num(irid.iridescenceThicknessMinimum, 100),
                            iridThicknessMax: num(irid.iridescenceThicknessMaximum, 400) };
    return out;
}

/** Every setting key of every extra (the shaders' material blocks declare each one; tests hold them together). */
export function extraPropertyKeys(): string[] {
    return EXTRAS.flatMap(e => e.fields.map(f => f.key));
}
