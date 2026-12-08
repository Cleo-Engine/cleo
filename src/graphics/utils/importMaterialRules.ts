import type { GltfMaterialDescriptor, GltfParseResult } from './gltfLoader';
import { alphaOfFileName, alphaOfMime, sniffImage, type CoverageClass, type FootprintStats, type HeaderAlpha } from './textureFacts';
import { f0OfIor, reflectanceOfF0, reflectanceOfSpecular, specGlossTexel } from './textureBake';

/**
 * How an imported material becomes a Cleo material the way the industry's importers read it, whatever format it
 * came in: the decisions half of model import (pure: no DOM, no device; the evidence comes in as `ImportFacts`, the
 * pixels are baked by utils/textureBake.ts, and utils/importMaterials.ts runs the whole thing in the import worker).
 * Every route feeds it a glTF-shaped material description (`GltfMaterialDescriptor`) whose `source` says what the
 * file said; the rules refine the description and return a note for every change, shown in Studio's import review.
 *
 * The standards it follows:
 *   - glTF 2.0: alpha = baseColorFactor.a x baseColorTexture.a; OPAQUE ignores it; MASK cuts; BLEND blends. The
 *     metallic and roughness factors MULTIPLY their map. KHR_materials_transmission is not coverage: what passes is
 *     tinted by the base colour, and a metal passes nothing.
 *   - three.js's GLTFLoader: BLEND writes no depth; transmission without BLEND does (it occludes like an opaque
 *     surface); a double-sided transparent surface draws its back faces first (TwoPassDoubleSide).
 *   - KHR_materials_specular / _ior: F0 = ((ior - 1) / (ior + 1))^2 x specular x specular colour, as the engine's
 *     Filament-style reflectance. KHR_materials_pbrSpecularGlossiness: the solveMetallic conversion.
 *   - Transmission colour per format: glTF's is the base colour; an OBJ's Tf and an Autodesk Standard Surface /
 *     OpenPBR transmission_color are a colour of their own; alpha-blended glass tints nothing behind it.
 *   - Blender's conventions where a format left room: the `<colour>-<alpha>` names its glTF exporter gives a merged
 *     image, FBX's alpha = 1 - TransparencyFactor (falling back to Opacity, then 1 - TransparentColor), OBJ roughness
 *     1 - sqrt(Ns / 1000) and illum 4/6/7/9 as glass.
 *
 * What it adds beyond the standards, because files arrive damaged: a see-through material whose transparency was
 * lost (an exporter that converted its texture to JPEG) gets its opacity map back from a sidecar file; one NAMED like
 * glass becomes thin refracting glass; BLEND with nothing see-through becomes opaque, and BLEND with a 0-or-1 alpha a
 * cutout -- each in the notes.
 */

export type ImportRoute = 'gltf' | 'fbx' | 'obj';

type Rgb = [number, number, number];

/** What a source file said about a material, raw. Texture references are indices into `GltfParseResult.images`. */
export interface MaterialSource {
    alphaMode: 'OPAQUE' | 'MASK' | 'BLEND';
    /** baseColorFactor.a (or the route's opacity: FBX's, OBJ's `d`). */
    opacityFactor: number;
    metallicFactor: number;
    transmission?: { factor: number; texture?: number };
    volume?: { thickness: number; thicknessTexture?: number };
    ior?: number;
    specular?: { factor: number; texture?: number; color: Rgb; colorTexture?: number };
    unlit?: boolean;
    specGloss?: { diffuse: [number, number, number, number]; diffuseTexture?: number; specular: Rgb; glossiness: number;
                  specularGlossinessTexture?: number };
    /** A transmission colour of its own (an OBJ's Tf, an FBX's transmission_color): the glass's, not the base colour's. */
    transmissionColor?: Rgb;
    /** The source names it glass outright (an OBJ illum 4, 6, 7 or 9; an FBX transmission weight). */
    glass?: boolean;
    /** The mask slot holds the source's own opacity map (FBX TransparentColor, OBJ map_d). */
    opacityMap?: boolean;
    /** Notes the route's reading wants shown (which FBX property it took the opacity from, say). */
    notes?: { rule: ImportRule; message: string }[];
}

export type ImportRule =
    | 'opaque' | 'cutout' | 'opacity-map' | 'lost-alpha' | 'glass' | 'glass-guess' | 'metal-transmission'
    | 'transmission-map' | 'thickness-map' | 'specular' | 'spec-gloss' | 'unlit' | 'ior' | 'transparency';

/** One change the rules made, for the import review. */
export interface ImportNote {
    /** The material's name in the file (or "Material n"). */
    material: string;
    rule: ImportRule;
    message: string;
}

/** An image: an index into `GltfParseResult.images`, or a sidecar file not (yet) among them, by name. */
export type ImageRef = number | `file:${string}`;

/** The evidence the rules read, measured by the caller (utils/importMaterials.ts) for the requests it was given. */
export interface ImportFacts {
    /** The stats of image `ref` over material `material`'s UV footprint, when measured. */
    footprint(material: number, ref: ImageRef): FootprintStats | undefined;
    /** What the image's header (or its type) says of its alpha. */
    headerAlpha(ref: ImageRef): HeaderAlpha;
}

/** A measurement the rules want: an image over one material's footprint. */
export interface FactRequest { material: number; ref: ImageRef }

/** A bake the rules want (utils/textureBake.ts). */
export type BakeRequest =
    | { kind: 'specGloss'; material: number; diffuse?: number; specGloss?: number;
        diffuseFactor: [number, number, number, number]; specularFactor: Rgb; glossiness: number }
    | { kind: 'specular'; material: number; strength?: number; color?: number; ior: number; factor: number; colorFactor: Rgb }
    | { kind: 'transmission'; material: number; texture: number; factor: number };

/** What a bake produced: indices of the new images it appended to `GltfParseResult.images`. */
export interface BakeResult {
    request: BakeRequest;
    images: { baseColor?: number; metallicRoughness?: number; specularMap?: number; mask?: number };
}

export interface ImportRuleOptions {
    route: ImportRoute;
    /** The names of every file that came with the model (Poly Haven's opacity maps among them). */
    sidecars?: readonly string[];
    bakes?: readonly BakeResult[];
}

// ---- Names --------------------------------------------------------------------------------------------

const GLASS_WORDS = /(^|_)(glass|glasses|window|windows|windshield|windscreen|lens|lenses|crystal|bottle|jar|vial|pane|panes)(_|$)/;
const NOT_GLASS_WORDS = /(^|_)(frame|frames|wood|metal|handle|rubber|seal|trim|sill|cap|curtain|curtains|label|sticker|liquid|fluid)(_|$)/;
const OPACITY_WORDS = /(^|_)(opacity|alpha|transparency|transparent|trans|mask|cutout)(_|$)/;
const COLOUR_WORDS = /(^|_)(diff|diffuse|albedo|basecolor|basecolour|base_color|base_colour|col|color|colour)(_|$)/;

/** A name split into lower-case words joined by `_`: camelCase, spaces, dots and dashes all split. */
export function wordsOf(name: string): string {
    return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** Whether a material's name says it is glass (and nothing that is not). */
export function isGlassName(name: string | undefined): boolean {
    if (!name) return false;
    const w = wordsOf(name);
    return GLASS_WORDS.test(w) && !NOT_GLASS_WORDS.test(w);
}

/** A file name's stem: no folders, no extension, no resolution suffix (`_1k`, `_2K`, `_4096`), in words. */
export function stemOf(fileName: string): string {
    const base = fileName.split(/[\\/]/).pop() ?? fileName;
    const noExt = base.replace(/\.[a-z0-9]{2,5}$/i, '');
    return wordsOf(noExt).replace(/_(\d+k|\d{3,5})$/, '');
}

/** Whether an image's name says it is an opacity map rather than a colour. */
export function isOpacityName(name: string | undefined): boolean {
    if (!name) return false;
    const w = stemOf(name);
    return OPACITY_WORDS.test(w) && !COLOUR_WORDS.test(w);
}

/**
 * The opacity map a colour texture lost, among `sidecars`: the ALPHA half of a Blender-merged image name
 * (`<colour>-<alpha>`), or a sibling named like the colour texture with its colour word replaced by an opacity word
 * (`x_diff_1k.jpg` -> `x_opacity_1k.png`). A PNG wins over another format.
 */
export function findOpacitySidecar(textureName: string | undefined, imageName: string | undefined,
                                   sidecars: readonly string[]): string | undefined {
    const wanted = new Set<string>();
    if (imageName && imageName.includes('-')) {
        const alpha = imageName.split('-').pop()!;
        if (alpha) wanted.add(stemOf(alpha));
    }
    for (const name of [textureName, imageName?.split('-')[0]]) {
        if (!name) continue;
        const stem = stemOf(name);
        if (!COLOUR_WORDS.test(stem)) continue;
        for (const word of ['opacity', 'alpha', 'transparency', 'mask'])
            wanted.add(stem.replace(COLOUR_WORDS, (_m, a: string, _w: string, b: string) => `${a}${word}${b}`));
    }
    if (!wanted.size) return undefined;
    const hits = sidecars.filter(f => /\.(png|jpe?g|webp|tga|tiff?|bmp)$/i.test(f) && wanted.has(stemOf(f)));
    return hits.find(f => /\.png$/i.test(f)) ?? hits[0];
}

/** An image's name for the rules: its authored name, else its file name or URI. */
function imageLabel(parsed: GltfParseResult, index: number | undefined): { name?: string; file?: string } {
    if (index === undefined) return {};
    const image = parsed.images[index];
    const file = image?.kind === 'file' ? image.fileName : image?.kind === 'path' || image?.kind === 'missing' ? image.uri
        : image?.kind === 'bytes' ? image.name : undefined;
    return { name: parsed.imageNames?.[index], file };
}

/**
 * Facts from the images' headers (or types, or names) alone, nothing measured: what the rules run on where nothing
 * can decode an image (the eager glTF loader, a worker without OffscreenCanvas). They stay conservative on it.
 */
export function headerFacts(parsed: GltfParseResult): ImportFacts {
    return {
        footprint: () => undefined,
        headerAlpha: (ref) => {
            if (typeof ref === 'string') return alphaOfFileName(ref.slice('file:'.length));
            const image = parsed.images[ref];
            if (!image) return 'unknown';
            if (image.kind === 'bytes') {
                const sniffed = sniffImage(image.bytes).alpha;
                return sniffed !== 'unknown' ? sniffed : alphaOfMime(image.mime);
            }
            if (image.kind === 'dataUri') return alphaOfMime(/^data:([^;,]+)/.exec(image.uri)?.[1]);
            if (image.kind === 'file') return alphaOfFileName(image.fileName);
            return alphaOfFileName(image.uri);
        },
    };
}

// ---- Planning -----------------------------------------------------------------------------------------

/** The measurements `applyImportRules` will want, for the caller to take before it runs. */
export function factsWanted(parsed: GltfParseResult, sidecars: readonly string[] = []): FactRequest[] {
    const out: FactRequest[] = [];
    const add = (material: number, ref: ImageRef | undefined) => {
        if (ref === undefined) return;
        if (!out.some(r => r.material === material && r.ref === ref)) out.push({ material, ref });
    };
    parsed.materials.forEach((d, i) => {
        const src = d.source;
        if (!src) return;
        const base = d.textures.baseColorTexture;
        const t = src.transmission?.factor ?? 0;
        // Coverage: what a see-through or cut-out material's texture alpha (or opacity map) really holds.
        if (src.alphaMode !== 'OPAQUE' || isGlassName(d.name)) {
            add(i, base);
            if (base !== undefined && src.alphaMode !== 'OPAQUE') {
                const label = imageLabel(parsed, base);
                const side = findOpacitySidecar(label.file, label.name, sidecars);
                if (side) add(i, `file:${side}`);
            }
        }
        if (d.textures.mask !== undefined) add(i, d.textures.mask);
        // A see-through material's metal/roughness map: the metal a transmission cannot show through, and the
        // roughness its refraction blurs by.
        if (t > 0) add(i, d.textures.metallicRoughnessTexture);
        if (t > 0) add(i, src.volume?.thicknessTexture);
    });
    return out;
}

/** The bakes `applyImportRules` will look for, for the caller to make before it runs. */
export function bakesWanted(parsed: GltfParseResult): BakeRequest[] {
    const out: BakeRequest[] = [];
    parsed.materials.forEach((d, i) => {
        const src = d.source;
        if (!src) return;
        const sg = src.specGloss;
        if (sg && (sg.diffuseTexture !== undefined || sg.specularGlossinessTexture !== undefined))
            out.push({ kind: 'specGloss', material: i, diffuse: sg.diffuseTexture, specGloss: sg.specularGlossinessTexture,
                       diffuseFactor: sg.diffuse, specularFactor: sg.specular, glossiness: sg.glossiness });
        const sp = src.specular;
        if (sp && (sp.texture !== undefined || sp.colorTexture !== undefined))
            out.push({ kind: 'specular', material: i, strength: sp.texture, color: sp.colorTexture, ior: src.ior ?? 1.5,
                       factor: sp.factor, colorFactor: sp.color });
        const tr = src.transmission;
        if (tr && tr.factor > 0 && tr.texture !== undefined)
            out.push({ kind: 'transmission', material: i, texture: tr.texture, factor: tr.factor });
    });
    return out;
}

// ---- The rules ----------------------------------------------------------------------------------------

/**
 * Refine every material description that carries a `source`, in place, and say what changed. `facts` answers for
 * what `factsWanted` asked; `bakes` are what `bakesWanted` asked for, made. Sidecar images the rules use are appended
 * to `parsed.images` (as files) and referenced from the descriptions.
 */
export function applyImportRules(parsed: GltfParseResult, facts: ImportFacts, options: ImportRuleOptions): ImportNote[] {
    const notes: ImportNote[] = [];
    const sidecars = options.sidecars ?? [];
    const bakes = options.bakes ?? [];
    const fileImages = new Map<string, number>();
    const fileImage = (name: string): number => {
        const known = fileImages.get(name);
        if (known !== undefined) return known;
        const index = parsed.images.length;
        parsed.images.push({ kind: 'file', fileName: name });
        if (parsed.imageNames) parsed.imageNames.push(undefined);
        fileImages.set(name, index);
        return index;
    };

    parsed.materials.forEach((d, i) => {
        const src = d.source;
        if (!src) return;
        const name = d.name || `Material ${i}`;
        const note = (rule: ImportRule, message: string) => notes.push({ material: name, rule, message });
        for (const n of src.notes ?? []) note(n.rule, n.message);
        const bakeOf = (kind: BakeRequest['kind']) => bakes.find(b => b.request.material === i && b.request.kind === kind);

        // glTF's rule for the scalars and their maps, on every imported material.
        d.factorsScaleMaps = true;
        let opacityFactor = src.opacityFactor;

        // ---- Extensions without an engine slot of their own -------------------------------------------
        if (src.unlit) {
            d.shading = 'basic';
            note('unlit', 'Unlit (KHR_materials_unlit): imported as a Basic material, shown in its own colours.');
        }
        if (src.specGloss) {
            const sg = src.specGloss;
            opacityFactor = sg.diffuse[3];
            const bake = bakeOf('specGloss');
            if (bake?.images.baseColor !== undefined) {
                d.textures.baseColorTexture = bake.images.baseColor;
                d.textures.metallicRoughnessTexture = bake.images.metallicRoughness;
                d.baseColor = [1, 1, 1];
                d.metallic = 1;
                d.roughness = 1;
                note('spec-gloss', 'Specular/glossiness (KHR_materials_pbrSpecularGlossiness): converted to metal/roughness, texture by texture.');
            } else {
                const t = specGlossTexel([sg.diffuse[0], sg.diffuse[1], sg.diffuse[2]], sg.specular, sg.glossiness);
                d.baseColor = t.baseColor;
                d.metallic = t.metallic;
                d.roughness = t.roughness;
                if (sg.diffuseTexture !== undefined) d.textures.baseColorTexture = sg.diffuseTexture;
                note('spec-gloss', sg.diffuseTexture !== undefined || sg.specularGlossinessTexture !== undefined
                    ? 'Specular/glossiness: converted from its factors; its textures could not be read here, so the diffuse texture is the base colour.'
                    : 'Specular/glossiness (KHR_materials_pbrSpecularGlossiness): converted to metal/roughness.');
            }
            d.opacity = opacityFactor;
        }
        const ior = src.ior ?? 1.5;
        if (src.specular) {
            const bake = bakeOf('specular');
            if (bake?.images.specularMap !== undefined) {
                d.textures.specularMap = bake.images.specularMap;
                d.reflectance = 1;
                note('specular', 'Specular (KHR_materials_specular): its maps baked into a Specular map, its factors folded in.');
            } else {
                d.reflectance = reflectanceOfSpecular(ior, src.specular.factor, src.specular.color);
                note('specular', src.specular.texture !== undefined || src.specular.colorTexture !== undefined
                    ? 'Specular (KHR_materials_specular): its factors set the Reflectance; its maps could not be read here.'
                    : 'Specular (KHR_materials_specular): its factors set the Reflectance.');
            }
        } else if (src.ior !== undefined && Math.abs(ior - 1.5) > 1e-3) {
            d.reflectance = reflectanceOfF0(f0OfIor(ior));
            note('ior', `Index of refraction ${ior.toFixed(2)}: sets the Reflectance.`);
        }

        // ---- Transmission ----------------------------------------------------------------------------------
        let transmission = src.transmission?.factor ?? 0;
        let transmissionMapped = false;
        if (transmission > 0 && src.transmission?.texture !== undefined) {
            const bake = bakeOf('transmission');
            if (bake?.images.mask !== undefined) {
                d.textures.mask = bake.images.mask;
                transmissionMapped = true;
                note('transmission-map', 'Its transmission map is baked into an opacity map: clear where it transmits, solid where it does not.');
            } else note('transmission-map', 'Its transmission map could not be read here: the factor alone is used.');
        }
        // A metal lets nothing through (glTF): transmission on one is invisible, and would only make it transparent.
        if (transmission > 0 && src.metallicFactor >= 0.999) {
            const mr = d.textures.metallicRoughnessTexture;
            const share = mr === undefined ? 1 : facts.footprint(i, mr)?.metalShare;
            if (share !== undefined && share >= 0.9) {
                transmission = 0;
                transmissionMapped = false;
                if (d.materialExtras?.refraction) delete d.materialExtras.refraction;
                if (d.textures.mask !== undefined && bakeOf('transmission')?.images.mask === d.textures.mask) delete d.textures.mask;
                d.transparent = src.alphaMode === 'BLEND';
                d.opacity = opacityFactor;
                note('metal-transmission', 'Transmission on a metal shows nothing (metals pass no light): dropped.');
            }
        }
        if (transmission > 0 && src.volume?.thicknessTexture !== undefined && d.materialExtras?.refraction) {
            const stats = facts.footprint(i, src.volume.thicknessTexture);
            if (stats && stats.samples > 0) {
                d.materialExtras.refraction.refractThickness = src.volume.thickness * stats.mean[1];
                note('thickness-map', 'Its thickness map is averaged over the surface: the Refraction Thickness is one value.');
            }
        }
        // The refraction blurs by the material's roughness, one value (chunks/pbrForward.wgsl), and a glTF transmission
        // material with a roughness map usually leaves its factor at 1: that would blur it fully. With both factors 1 the
        // map-replaces rule shades exactly as glTF's multiply, and frees the scalars to hold what the map holds where
        // the material samples it -- what the blur (and the shadow's metal) read.
        if (transmission > 0 && d.materialExtras?.refraction && d.textures.metallicRoughnessTexture !== undefined
            && d.roughness >= 0.999 && src.metallicFactor >= 0.999) {
            const stats = facts.footprint(i, d.textures.metallicRoughnessTexture);
            if (stats && stats.samples > 0) {
                d.factorsScaleMaps = false;
                d.roughness = stats.mean[1];
                d.metallic = stats.mean[2];
            }
        }

        // ---- Coverage: what the texture alpha really holds, and an opacity map the file lost --------------------
        const base = d.textures.baseColorTexture;
        const alphaOf = (ref: ImageRef | undefined): CoverageClass => {
            if (ref === undefined) return 'none';
            if (facts.headerAlpha(ref) === 'none') return 'none';
            return facts.footprint(i, ref)?.alpha ?? 'unknown';
        };
        const redOf = (ref: ImageRef): CoverageClass => facts.footprint(i, ref)?.red ?? 'unknown';
        let baseAlpha = alphaOf(base);
        // The mask, as a COVERAGE map (not a cutout), and how it reads.
        let coverageMap: CoverageClass | null = null;
        if (d.textures.mask !== undefined && (src.opacityMap || transmissionMapped)) {
            coverageMap = transmissionMapped ? 'blend' : redOf(d.textures.mask);
        } else if (src.alphaMode !== 'OPAQUE' && base !== undefined && d.shading !== 'basic') {
            const label = imageLabel(parsed, base);
            if (isOpacityName(label.name) || isOpacityName(label.file)) {
                d.textures.mask = base;
                delete d.textures.baseColorTexture;
                baseAlpha = 'none';
                coverageMap = redOf(base);
                note('opacity-map', `Its base colour texture "${label.name ?? label.file}" is an opacity map: used as one, and the base colour is the material's own.`);
            } else if (baseAlpha === 'none') {
                const side = findOpacitySidecar(label.file, label.name, sidecars);
                if (side) {
                    d.textures.mask = fileImage(side);
                    coverageMap = redOf(`file:${side}`);
                    note('opacity-map', `Its texture had lost its alpha (an opaque format); the opacity map "${side}" restores it.`);
                }
            }
        }

        // ---- Glass: from the source, or guessed from a see-through material's name -------------------------------
        let refracts = !!d.materialExtras?.refraction;
        let guessed = false;
        const seeThrough = src.alphaMode === 'BLEND' || coverageMap !== null || opacityFactor < 0.999 || src.glass === true;
        if (!refracts && src.glass === true) {
            // The source says glass outright (an OBJ illum glass model, an FBX transmission weight).
            d.materialExtras = { ...(d.materialExtras ?? {}), refraction: glassRefraction(src, ior) };
            refracts = true;
            note('glass', 'The file marks it glass: imported refracting, in its own transmission colour.');
        } else if (!refracts && d.shading !== 'basic' && seeThrough && isGlassName(d.name)) {
            d.materialExtras = { ...(d.materialExtras ?? {}), refraction: { refractIor: src.ior ?? 1.52, refractThickness: 0, refractBaseTint: 0 } };
            refracts = true;
            guessed = true;
            // Glass is a smooth dielectric. A material that only blended is often drawn from an atlas it shares with
            // the metal around it (Poly Haven's lantern samples its brass ARM map), whose metal and roughness are not
            // the glass's: the factors, which scale the map, set it right (no metal, a smooth surface).
            d.metallic = 0;
            d.roughness = Math.min(d.roughness, 0.1);
            const lost = coverageMap === null && opacityFactor >= 0.999 && baseAlpha !== 'blend' && baseAlpha !== 'binary' && baseAlpha !== 'unknown';
            if (lost) {
                opacityFactor = 0.1;
                note('lost-alpha', 'It is meant to be see-through but nothing in the file says how much: glass at Opacity 0.1.');
            }
            note('glass-guess', 'Named like glass and see-through: imported as clear, smooth refracting glass (Window glass), with its highlights kept.');
        }

        // ---- Opacity maps: a cutout, or coverage ---------------------------------------------------------------
        if (coverageMap !== null) {
            // Glass reads any map as how much of it there is; anything else cuts where the map is 0-or-1.
            // Unmeasured counts as a cutout: the conservative reading (opaque, depth-tested), and what an OBJ's map_d was.
            if ((coverageMap === 'binary' || coverageMap === 'unknown') && !guessed && !transmissionMapped) {
                d.opacityFromMask = false;
                d.alphaCutoff = d.alphaCutoff && d.alphaCutoff > 0 ? d.alphaCutoff : 0.5;
                if (!refracts && d.transparent) {
                    d.transparent = false;
                    note('cutout', 'Its opacity map is all-or-nothing: imported as a cutout (opaque, depth-tested, with cut shadows).');
                }
            } else {
                d.opacityFromMask = true;
            }
        }

        // ---- BLEND that is not see-through ---------------------------------------------------------------------
        if (!refracts && d.transparent && coverageMap === null && opacityFactor >= 0.999) {
            if (baseAlpha === 'none' || baseAlpha === 'opaque') {
                d.transparent = false;
                note('opaque', 'Marked see-through (BLEND), but nothing in it is: imported opaque (depth-tested, fully lit).');
            } else if (baseAlpha === 'binary') {
                d.transparent = false;
                d.alphaCutoff = 0.5;
                note('cutout', 'Marked see-through (BLEND), but its alpha is all-or-nothing: imported as a cutout.');
            }
        }

        // ---- Finishing: shadows, faces, depth, and the refraction's own numbers ---------------------------------
        const transparentNow = d.transparent || refracts;
        if (transparentNow) {
            d.translucentShadow = true;
            if (d.doubleSided) d.materialExtras = { ...(d.materialExtras ?? {}), backFacesFirst: {} };
            if (src.alphaMode === 'BLEND' && d.textures.baseColorTexture !== undefined && baseAlpha !== 'none')
                d.alphaFromTexture = true;
        }
        d.opacity = opacityFactor;
        if (refracts && d.materialExtras?.refraction) {
            const r = d.materialExtras.refraction;
            if (guessed || src.glass) {
                r.opacity = opacityFactor;
            } else {
                // glTF transmission: the alpha scales what is there, the transmission is the share that refracts.
                r.opacity = transmissionMapped ? opacityFactor : opacityFactor * (1 - Math.min(1, transmission));
                r.refractBaseTint = 1;
                // Not BLEND: it occludes like an opaque surface (three.js writes its depth).
                if (src.alphaMode !== 'BLEND') d.depthWrite = true;
            }
        }
    });
    return notes;
}

/**
 * The Refraction of a material its source calls glass: its index, and its own transmission colour as the Tint over a
 * centimetre of glass (a colour with no depth would tint nothing: the engine's Tint is absorption over its distance).
 */
function glassRefraction(src: MaterialSource, ior: number): Record<string, number | number[]> {
    const tint = src.transmissionColor;
    const tinted = !!tint && tint.some(c => c < 0.999);
    return {
        refractIor: src.ior ?? ior,
        refractThickness: tinted ? 0.01 : 0,
        refractAbsorbColor: tinted ? [...tint!] : [1, 1, 1],
        refractAbsorbDistance: tinted ? 0.01 : 1,
        refractBaseTint: 0,
    };
}

/** The descriptor's base colour as the Basic shading model takes it (sRGB-authored), from glTF's linear factor. */
export function basicColorOf(d: GltfMaterialDescriptor): Rgb {
    return d.baseColor.map(c => Math.pow(Math.min(1, Math.max(0, c)), 1 / 2.2)) as Rgb;
}
