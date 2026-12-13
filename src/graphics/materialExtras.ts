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
 *   transparency  (a TRANSPARENT material's; off while it is not, see `activeExtrasMask`)
 *               Refraction    bends, blurs and tints what is seen through it (glass, water, ice, heat haze)
 *               Depth fade    fades where it meets the geometry behind it, with an optional glow line (shields)
 *               Fresnel opacity  more opaque at grazing angles (bubbles, glass rims, ghosts)
 *               Distance fade fades by camera distance: out up close, and/or out far away
 *               Back faces first  draws a closed mesh's inside before its outside (a glass sphere's far wall)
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
    | 'wetness' | 'cover' | 'rimGlow' | 'dissolve'
    | 'refraction' | 'depthFade' | 'fresnelOpacity' | 'distanceFade' | 'backFacesFirst';
export type ExtraGroup = 'simulation' | 'lighting' | 'surface' | 'transparency';
/**
 * The shading models extras are offered on. Skinned twins count as their base model. Basic (unlit) takes only
 * the transparency extras that need no surface normal: its vertex layout carries none.
 */
export type ExtrasShading = 'pbr' | 'blinn_phong' | 'cel' | 'basic';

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
    /** The shading models it means anything on; absent, every model its extra is offered on. */
    readonly shading?: readonly ExtrasShading[];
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
    /** Its options: the transparency extras act only while `transparent` is on. */
    config?: { transparent?: boolean };
}

/** The bits of `extrasMask`, and of the shaders' `EXTRA_*` constants (chunks/materialExtras.wgsl). */
export const EXTRA_BITS = {
    subsurface: 1, clearcoat: 2, anisotropy: 4, iridescence: 8,
    wetness: 16, cover: 32, rimGlow: 64, dissolve: 128,
    refraction: 256, depthFade: 512, fresnelOpacity: 1024, distanceFade: 2048, backFacesFirst: 4096,
} as const;

/** The extras that change how LIGHT is shaded: they need the G-buffer's extras target (render/gBufferLayout.ts). */
export const LIGHTING_EXTRAS_MASK = EXTRA_BITS.subsurface | EXTRA_BITS.clearcoat | EXTRA_BITS.anisotropy | EXTRA_BITS.iridescence;

/** The extras of a TRANSPARENT material: drawn in the transparent queue, never in the G-buffer. */
export const TRANSPARENCY_EXTRAS_MASK = EXTRA_BITS.refraction | EXTRA_BITS.depthFade | EXTRA_BITS.fresnelOpacity
    | EXTRA_BITS.distanceFade | EXTRA_BITS.backFacesFirst;

const LIT: readonly ExtrasShading[] = ['pbr', 'blinn_phong', 'cel'];
const ALL: readonly ExtrasShading[] = ['pbr', 'blinn_phong', 'cel', 'basic'];

const num = (key: string, label: string, def: number, min: number, max: number, step = 0.01,
             shading?: readonly ExtrasShading[]): ExtraField =>
    ({ key, label, kind: 'number', default: def, min, max, step, ...(shading ? { shading } : {}) });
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
    // How far light travels under the surface: SSS_METRES_PER_RADIUS (graphics/subsurface.ts) per unit, for the
    // channel that scatters furthest. Up to 4 for a large creature; values saved when the most was 1 still mean it.
    num('sssRadius', 'Radius', 0.5, 0, 4),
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

const REFRACTION_FIELDS: readonly ExtraField[] = [
    // Lit models bend by their surface normal through Snell's law; Basic, which has none, by the ripple and its
    // texture alone (`refractTextureBend`), so the index and the thickness mean nothing there.
    num('refractIor', 'Index of refraction', 1.5, 1, 2.5, 0.01, LIT),
    num('refractThickness', 'Thickness (m)', 0.05, 0, 2, 0.005, LIT),
    num('refractBlur', 'Frost', 0, 0, 1),
    num('refractDispersion', 'Dispersion', 0, 0, 1),
    color('refractAbsorbColor', 'Tint', [1, 1, 1]),
    num('refractAbsorbDistance', 'Tint distance (m)', 1, 0.01, 20, 0.01, LIT),
    num('refractRipple', 'Ripple', 0, 0, 1),
    num('refractRippleScale', 'Ripple size', 4, 0.1, 50, 0.1),
    num('refractRippleSpeed', 'Ripple speed', 0.5, 0, 10, 0.05),
    // Holds the ripple where it is (rippled glass, a frozen pond) while keeping its speed for when it is let go.
    toggle('refractRippleStatic', 'Static ripple'),
    num('refractTextureBend', 'Texture bend', 0, 0, 1, 0.01, ['basic']),
    // How much the BASE COLOUR tints what is seen through it. 1 is glTF's transmission (the base colour is the
    // glass's colour); 0 is an OBJ's and a material model's with a transmission colour of its own (the glass has its
    // own colour, the Tint above, and the base colour is only the surface's), and alpha-blended glass's (it never
    // tinted what was behind it). 1 by default, so a refracting material made before this existed looks the same.
    num('refractBaseTint', 'Tint by base colour', 1, 0, 1, 0.01, LIT),
];
const DEPTH_FADE_FIELDS: readonly ExtraField[] = [
    num('depthFadeDistance', 'Fade distance (m)', 0.5, 0, 20),
    color('depthGlowColor', 'Glow colour', [0.4, 0.8, 1]),
    num('depthGlowWidth', 'Glow width (m)', 0.1, 0, 5),
    num('depthGlowIntensity', 'Glow intensity', 0, 0, 50, 0.1),
];
const FRESNEL_OPACITY_FIELDS: readonly ExtraField[] = [
    num('fresnelEdgeOpacity', 'Edge opacity', 1, 0, 1),
    num('fresnelPower', 'Tightness', 3, 0.5, 10, 0.1),
];
const DISTANCE_FADE_FIELDS: readonly ExtraField[] = [
    num('fadeNearStart', 'Near: hidden within (m)', 0.2, 0, 100, 0.05),
    num('fadeNearEnd', 'Near: whole from (m)', 1, 0, 100, 0.05),
    num('fadeFarStart', 'Far: fading from (m)', 0, 0, 10000, 1),
    num('fadeFarEnd', 'Far: gone at (m)', 0, 0, 10000, 1),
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
    {
        id: 'refraction', group: 'transparency', label: 'Refraction', bit: EXTRA_BITS.refraction, shading: ALL,
        fields: REFRACTION_FIELDS,
        // Indices of refraction are the materials' own (window glass 1.52, water 1.33, ice 1.31, diamond 2.42);
        // the dispersion, tint and ripple are tuned by eye on the preview sphere.
        presets: presetsOf(REFRACTION_FIELDS, [
            ['windowGlass', 'Window glass', 'A thin pane: what is behind shifts a little and stays sharp.',
                { refractIor: 1.52, refractThickness: 0 }],
            ['thickGlass', 'Thick glass', 'A solid block or lens: the view behind bends strongly.',
                { refractIor: 1.52, refractThickness: 0.15 }],
            ['frostedGlass', 'Frosted glass', 'Blurred, as through a bathroom window.',
                { refractIor: 1.5, refractThickness: 0.02, refractBlur: 0.45 }],
            ['water', 'Water', 'Clear water: blue-green with depth, gently rippling.',
                { refractIor: 1.33, refractThickness: 0.5, refractAbsorbColor: [0.55, 0.85, 0.9], refractAbsorbDistance: 2,
                  refractRipple: 0.25, refractRippleScale: 2, refractRippleSpeed: 0.4 }],
            ['ice', 'Ice', 'Pale blue and a little cloudy.',
                { refractIor: 1.31, refractThickness: 0.2, refractBlur: 0.12, refractAbsorbColor: [0.8, 0.92, 1], refractAbsorbDistance: 1 }],
            ['diamond', 'Diamond', 'Strongly bent, splitting the light into colours.',
                { refractIor: 2.42, refractThickness: 0.3, refractDispersion: 0.9 }],
            ['crystal', 'Crystal', 'Cut glass with a little fire.',
                { refractIor: 1.55, refractThickness: 0.2, refractDispersion: 0.4 }],
            ['bottleGlass', 'Bottle glass', 'Deep green where it is thick.',
                { refractIor: 1.5, refractThickness: 0.05, refractAbsorbColor: [0.35, 0.7, 0.35], refractAbsorbDistance: 0.05 }],
            ['heatHaze', 'Heat haze', 'No glass at all: the air above a fire, shimmering. Set the Opacity to 0.',
                { refractIor: 1, refractThickness: 0, refractRipple: 0.6, refractRippleScale: 3, refractRippleSpeed: 1.5, refractTextureBend: 0 }],
        ]),
    },
    {
        id: 'depthFade', group: 'transparency', label: 'Depth fade', bit: EXTRA_BITS.depthFade, shading: ALL,
        fields: DEPTH_FADE_FIELDS,
        presets: presetsOf(DEPTH_FADE_FIELDS, [
            ['softEdge', 'Soft water edge', 'Fades out where the water meets the shore.', { depthFadeDistance: 0.5 }],
            ['fogCard', 'Fog card', 'A flat card of mist with no hard line where it cuts the ground.', { depthFadeDistance: 2 }],
            ['shield', 'Shield', 'A bright line where the bubble touches anything.',
                { depthFadeDistance: 0.05, depthGlowColor: [0.3, 0.7, 1], depthGlowWidth: 0.15, depthGlowIntensity: 6 }],
            ['lightBeam', 'Light beam', 'A cone of light that fades into the floor it lands on.', { depthFadeDistance: 1.5 }],
        ]),
    },
    {
        id: 'fresnelOpacity', group: 'transparency', label: 'Fresnel opacity', bit: EXTRA_BITS.fresnelOpacity, shading: LIT,
        fields: FRESNEL_OPACITY_FIELDS,
        presets: presetsOf(FRESNEL_OPACITY_FIELDS, [
            ['bubble', 'Bubble', 'Clear in the middle, solid at the rim.', { fresnelEdgeOpacity: 0.9, fresnelPower: 4 }],
            ['glassRim', 'Glass rim', 'The edges of a glass catch the eye.', { fresnelEdgeOpacity: 0.7, fresnelPower: 5 }],
            ['ghost', 'Ghost', 'A soft body, thickest at its outline.', { fresnelEdgeOpacity: 0.8, fresnelPower: 2 }],
            ['xRay', 'X-ray', 'Only the silhouette shows.', { fresnelEdgeOpacity: 1, fresnelPower: 1.5 }],
        ]),
    },
    {
        id: 'distanceFade', group: 'transparency', label: 'Distance fade', bit: EXTRA_BITS.distanceFade, shading: ALL,
        fields: DISTANCE_FADE_FIELDS,
        presets: presetsOf(DISTANCE_FADE_FIELDS, [
            ['cameraGuard', 'Camera guard', 'Fades out as the camera comes close, so it never cuts through.',
                { fadeNearStart: 0.1, fadeNearEnd: 0.6, fadeFarStart: 0, fadeFarEnd: 0 }],
            ['farFade', 'Far fade', 'Fades away in the distance.',
                { fadeNearStart: 0, fadeNearEnd: 0, fadeFarStart: 40, fadeFarEnd: 60 }],
            ['both', 'Both', 'Fades up close and far away.',
                { fadeNearStart: 0.1, fadeNearEnd: 0.6, fadeFarStart: 40, fadeFarEnd: 60 }],
        ]),
    },
    { id: 'backFacesFirst', group: 'transparency', label: 'Back faces first', bit: EXTRA_BITS.backFacesFirst, shading: ALL,
      fields: [], presets: [] },
];

const BY_ID = new Map<ExtraId, ExtraSpec>(EXTRAS.map(e => [e.id, e]));

/** The spec of one extra. */
export function extraSpec(id: ExtraId): ExtraSpec {
    return BY_ID.get(id)!;
}

/** A material type's shading model, its skinned twin counted as itself; null for one that takes no extras. */
export function extrasShadingOf(type: string): ExtrasShading | null {
    const base = type.endsWith('Skinned') ? type.slice(0, -'Skinned'.length) : type;
    return base === 'pbr' || base === 'blinn_phong' || base === 'cel' || base === 'basic' ? base : null;
}

/** The extras a material of `type` can take, in the editor's order. */
export function extrasFor(type: string): ExtraSpec[] {
    const shading = extrasShadingOf(type);
    return shading ? EXTRAS.filter(e => e.shading.includes(shading)) : [];
}

/** The settings of extra `spec` that mean anything on a material of `type`. */
export function extraFieldsFor(spec: ExtraSpec, type: string): ExtraField[] {
    const shading = extrasShadingOf(type);
    return spec.fields.filter(f => !f.shading || (shading !== null && f.shading.includes(shading)));
}

/** The material's `extrasMask`: the bits of the extras that are on (Foliage is not one of them). */
export function extrasMaskOf(m: ExtrasMaterial | null | undefined): number {
    const v = m?.properties.get('extrasMask');
    return typeof v === 'number' && Number.isFinite(v) ? v | 0 : 0;
}

const _supported = new Map<ExtrasShading, number>();
/** The bits of the extras a shading model can draw. */
function supportedMask(shading: ExtrasShading | null): number {
    if (!shading) return 0;
    let mask = _supported.get(shading);
    if (mask === undefined) {
        mask = EXTRAS.filter(e => e.shading.includes(shading)).reduce((a, e) => a | e.bit, 0);
        _supported.set(shading, mask);
    }
    return mask;
}

/**
 * The bits that DRAW: the ones the material's shading model can draw, without the transparency extras while
 * the material is not transparent (they stay set, and come back with it). What the shaders read as
 * `u_material.extrasMask` (MaterialBinder.applyExtrasDraw) and what picks the programs.
 */
export function activeExtrasMask(m: ExtrasMaterial | null | undefined): number {
    if (!m) return 0;
    const mask = extrasMaskOf(m) & supportedMask(extrasShadingOf(m.type));
    return m.config?.transparent === true ? mask : mask & ~TRANSPARENCY_EXTRAS_MASK;
}

/** Whether `id` is on. Foliage reads the material's `foliage` flag. */
export function isExtraOn(m: ExtrasMaterial, id: ExtraId): boolean {
    if (id === 'foliage') return m.foliage === true;
    return (extrasMaskOf(m) & extraSpec(id).bit) !== 0;
}

/** Whether `id` is on and drawing (`activeExtrasMask`). */
export function isExtraActive(m: ExtrasMaterial, id: Exclude<ExtraId, 'foliage'>): boolean {
    return (activeExtrasMask(m) & extraSpec(id).bit) !== 0;
}

/** Whether any extra but Foliage draws: the model draws through its program's `extras` variant. */
export function hasExtras(m: ExtrasMaterial | null | undefined): boolean {
    return activeExtrasMask(m) !== 0;
}

/** Whether a LIGHTING extra draws (Subsurface, Clearcoat, Anisotropy, Iridescence). */
export function hasLightingExtras(m: ExtrasMaterial | null | undefined): boolean {
    return (activeExtrasMask(m) & LIGHTING_EXTRAS_MASK) !== 0;
}

/** Whether a material dissolves: it needs a program that can discard, and a shadow that does too. */
export function dissolves(m: ExtrasMaterial | null | undefined): boolean {
    return (activeExtrasMask(m) & EXTRA_BITS.dissolve) !== 0;
}

/** Whether a transparent material refracts: it reads the scene-colour snapshot (render/transparentPlan.ts). */
export function refracts(m: ExtrasMaterial | null | undefined): boolean {
    return (activeExtrasMask(m) & EXTRA_BITS.refraction) !== 0;
}

/**
 * Whether its refraction is blurred: the snapshot it reads needs mips. Frost, or a rough PBR surface (the blur
 * follows the roughness, as a rough glass's does).
 */
export function refractionBlurs(m: ExtrasMaterial): boolean {
    if (!refracts(m)) return false;
    const frost = Number(m.properties.get('refractBlur'));
    if (frost > 0) return true;
    const rough = Number(m.properties.get('roughness'));
    return extrasShadingOf(m.type) === 'pbr' && rough > 0.05;
}

/** Whether a transparent material draws its back faces before its front faces. */
export function drawsBackFacesFirst(m: ExtrasMaterial | null | undefined): boolean {
    return (activeExtrasMask(m) & EXTRA_BITS.backFacesFirst) !== 0;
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
    const shading = extrasShadingOf(m.type);
    for (const spec of EXTRAS) {
        // One the material's shading model cannot draw could never be switched off again in the editor.
        if (spec.id === 'foliage' || !shading || !spec.shading.includes(shading)) continue;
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
 * and `applyExtra`: KHR_materials_clearcoat, KHR_materials_anisotropy and KHR_materials_iridescence, and
 * KHR_materials_transmission (with KHR_materials_volume, _ior and _dispersion) as Refraction. Their textures are
 * not read (the extras take no maps); each factor becomes the setting it names, with the extension's defaults.
 * Refraction carries one more value, `opacity` (1 - the transmission): `applyMaterialExtras` makes the material
 * transparent with it.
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
    // Transmission is what makes it see-through; the volume, the index and the dispersion only describe how.
    const transmission = num(ext.KHR_materials_transmission?.transmissionFactor, 0);
    if (transmission > 0) {
        const volume = ext.KHR_materials_volume ?? {};
        // An infinite attenuation distance (the extension's default) is no absorption: a white tint.
        const distance = num(volume.attenuationDistance, Infinity);
        const color = Array.isArray(volume.attenuationColor) ? volume.attenuationColor.slice(0, 3).map((c: unknown) => num(c, 1)) : [1, 1, 1];
        const absorbs = Number.isFinite(distance) && distance > 0;
        out.refraction = {
            refractIor: num(ext.KHR_materials_ior?.ior, 1.5),
            refractThickness: num(volume.thicknessFactor, 0),
            refractAbsorbColor: absorbs ? color : [1, 1, 1],
            refractAbsorbDistance: absorbs ? distance : 1,
            // KHR_materials_dispersion is 20 / the Abbe number: 0 none, about 0.3-0.7 for real glass and gems.
            refractDispersion: num(ext.KHR_materials_dispersion?.dispersion, 0),
            opacity: 1 - Math.min(1, transmission),
        };
    }
    return out;
}

/** Every setting key of every extra (the shaders' material blocks declare each one; tests hold them together). */
export function extraPropertyKeys(): string[] {
    return EXTRAS.flatMap(e => e.fields.map(f => f.key));
}
