import { describe, expect, it } from 'vitest';
import { applyImportRules, bakesWanted, factsWanted, findOpacitySidecar, headerFacts, isGlassName, stemOf,
         type BakeResult, type ImportFacts, type MaterialSource } from '../src/graphics/utils/importMaterialRules';
import type { GltfMaterialDescriptor, GltfParseResult, GltfImageSource } from '../src/graphics/utils/gltfLoader';
import type { FootprintStats, HeaderAlpha } from '../src/graphics/utils/textureFacts';
import { extrasOfGltfExtensions } from '../src/graphics/materialExtras';
import { materialFromDescriptor } from '../src/graphics/utils/materialFromDescriptor';
import { coverageMapsOf } from '../src/graphics/materialCoverage';
import { isExtraOn } from '../src/graphics/materialExtras';
import { applyFbxMaterials, fbxOpacityOf, fbxTransmissionOf } from '../src/graphics/utils/fbxEmbedded';
import { objAsParseResult, objPbrOf } from '../src/graphics/utils/objMaterials';
import { readMtl } from '../src/graphics/utils/mtlReader';
import type { AssimpParseResult, OutputMaterial } from '../src/graphics/utils/assimpLoader';

/**
 * The import rules (graphics/utils/importMaterialRules.ts) on the materials that prompted them -- three Poly Haven
 * glTFs as they really are (fetched 2026-12-07: their glass is BLEND with JPEG textures, the alpha gone) -- and on
 * the standards they follow for glTF, FBX and OBJ.
 */

function descriptor(name: string, src: Partial<MaterialSource>, over: Partial<GltfMaterialDescriptor> = {}): GltfMaterialDescriptor {
    const source: MaterialSource = { alphaMode: 'OPAQUE', opacityFactor: 1, metallicFactor: 1, ...src };
    return {
        name, baseColor: [1, 1, 1], metallic: 1, roughness: 1, opacity: source.opacityFactor,
        emissiveFactor: [0, 0, 0], emissiveIntensity: 1, doubleSided: true, transparent: source.alphaMode === 'BLEND',
        alphaCutoff: source.alphaMode === 'MASK' ? 0.5 : 0, textures: {}, ...over, source,
    };
}

function parse(materials: GltfMaterialDescriptor[], images: GltfImageSource[], names: (string | undefined)[] = []): GltfParseResult {
    return { meshes: [], materials, images, imageNames: images.map((_, i) => names[i]), skins: [], animations: [] };
}

const stats = (over: Partial<FootprintStats>): FootprintStats =>
    ({ samples: 64, mean: [1, 1, 1, 1], alpha: 'opaque', red: 'opaque', metalShare: 0, ...over });

function facts(footprints: Record<string, Partial<FootprintStats>> = {}, headers: Record<string, HeaderAlpha> = {},
               parsed?: GltfParseResult): ImportFacts {
    const base = parsed ? headerFacts(parsed) : null;
    return {
        footprint: (m, ref) => footprints[`${m}|${ref}`] ? stats(footprints[`${m}|${ref}`]) : undefined,
        headerAlpha: (ref) => headers[String(ref)] ?? base?.headerAlpha(ref) ?? 'unknown',
    };
}

const jpg = (name: string): GltfImageSource => ({ kind: 'file', fileName: name });

describe('names', () => {
    it('knows glass by its words, and not what holds it', () => {
        for (const n of ['Lantern_01_glass', 'alarm_clock_01_Glass', 'GlassPane', 'WindowGlass', 'Windshield', 'wine_glass',
                         'Bottle', 'lens', 'Crystal.001', 'window panes'])
            expect(isGlassName(n), n).toBe(true);
        for (const n of ['Window_Frame', 'GlassesFrame', 'bottle_cap', 'bottle_label', 'brass', 'Glassware_wood', 'glassy',
                         'wine_liquid', undefined])
            expect(isGlassName(n), String(n)).toBe(false);
    });

    it('finds the opacity map a texture lost, among the files that came with it', () => {
        const files = ['Lantern_01_1k.gltf', 'Lantern_01_brass_diff_1k.jpg', 'Lantern_01_brass_opacity_1k.jpg', 'Lantern_01_brass_opacity_1k.png'];
        // An exporter's merged name, `<colour>-<alpha>` ...
        expect(findOpacitySidecar('Lantern_01_brass_diff_1k.jpg', 'Lantern_01_brass_diff-Lantern_01_brass_opacity', files))
            .toBe('Lantern_01_brass_opacity_1k.png');
        // ... or the colour word turned into an opacity word; PNG first.
        expect(findOpacitySidecar('Lantern_01_brass_diff_1k.jpg', 'Lantern_01_brass_diff', files)).toBe('Lantern_01_brass_opacity_1k.png');
        expect(findOpacitySidecar('bottle_albedo.jpg', undefined, ['bottle_alpha.png'])).toBe('bottle_alpha.png');
        expect(findOpacitySidecar('wood_planks.jpg', undefined, ['wood_planks_opacity.png'])).toBeUndefined();
        expect(stemOf('textures/Foo_Bar_diff_4k.JPG')).toBe('foo_bar_diff');
    });
});

describe('Poly Haven Lantern_01', () => {
    // images: 0 the brass diffuse (shared by both materials), 1 the ARM, 2 the normal map.
    const make = () => parse([
        descriptor('Lantern_01_brass', { transmission: { factor: 1 } }, {
            textures: { baseColorTexture: 0, metallicRoughnessTexture: 1, normalMap: 2 },
            materialExtras: extrasOfGltfExtensions({ KHR_materials_transmission: { transmissionFactor: 1 } }),
        }),
        descriptor('Lantern_01_glass', { alphaMode: 'BLEND' }, { textures: { baseColorTexture: 0, metallicRoughnessTexture: 1, normalMap: 2 } }),
    ], [jpg('Lantern_01_brass_diff_1k.jpg'), jpg('Lantern_01_brass_arm_1k.jpg'), jpg('Lantern_01_brass_nor_gl_1k.jpg')],
       ['Lantern_01_brass_diff', 'Lantern_01_brass_metallic-Lantern_01_brass_roughness', 'Lantern_01_brass_nor_gl']);
    const sidecars = ['Lantern_01_1k.gltf', 'Lantern_01_brass_diff_1k.jpg', 'Lantern_01_brass_arm_1k.jpg',
                      'Lantern_01_brass_nor_gl_1k.jpg', 'Lantern_01_brass_opacity_1k.png'];

    it('asks for the brass\'s metal and the glass\'s alpha and lost opacity map', () => {
        const wanted = factsWanted(make(), sidecars);
        expect(wanted).toContainEqual({ material: 0, ref: 1 });
        expect(wanted).toContainEqual({ material: 1, ref: 0 });
        expect(wanted).toContainEqual({ material: 1, ref: 'file:Lantern_01_brass_opacity_1k.png' });
    });

    it('imports the brass opaque (a metal transmits nothing) and the glass as clear glass, its opacity map restored', () => {
        const parsed = make();
        const notes = applyImportRules(parsed, facts({
            '0|1': { metalShare: 0.97 },
            '1|file:Lantern_01_brass_opacity_1k.png': { red: 'blend', mean: [0.15, 0.15, 0.15, 1] },
        }, {}, parsed), { route: 'gltf', sidecars });

        const [brass, glass] = parsed.materials;
        expect(brass.materialExtras?.refraction).toBeUndefined();
        expect(brass.transparent).toBe(false);
        expect(brass.factorsScaleMaps).toBe(true);
        expect(brass.translucentShadow).toBeUndefined();

        const mask = glass.textures.mask!;
        expect(parsed.images[mask]).toEqual({ kind: 'file', fileName: 'Lantern_01_brass_opacity_1k.png' });
        expect(glass.opacityFromMask).toBe(true);
        expect(glass.alphaFromTexture).toBeFalsy();        // a JPEG: no alpha to take
        expect(glass.materialExtras?.refraction).toMatchObject({ refractIor: 1.52, refractThickness: 0, refractBaseTint: 0, opacity: 1 });
        expect(glass.materialExtras?.backFacesFirst).toEqual({});
        expect(glass.translucentShadow).toBe(true);
        expect(glass.depthWrite).toBeFalsy();               // alpha-blended in the file: it writes no depth

        expect(notes.map(n => `${n.material}:${n.rule}`)).toEqual(expect.arrayContaining([
            'Lantern_01_brass:metal-transmission', 'Lantern_01_glass:opacity-map', 'Lantern_01_glass:glass-guess']));

        // As a live material: transparent, refracting, its mask the opacity map.
        const m = materialFromDescriptor(glass, { baseColorTexture: 'diff', mask: 'opacity', metallicRoughnessTexture: 'arm' });
        expect(m.config.transparent).toBe(true);
        expect(isExtraOn(m, 'refraction')).toBe(true);
        expect(m.properties.get('refractBaseTint')).toBe(0);
        expect(coverageMapsOf(m)).toBe(2);
        expect(m.properties.get('alphaCutoff')).toBe(0);
    });

    it('keeps the brass\'s transmission while its metal is unmeasured (no decoder): the conservative reading', () => {
        const parsed = make();
        applyImportRules(parsed, headerFacts(parsed), { route: 'gltf', sidecars });
        expect(parsed.materials[0].materialExtras?.refraction).toBeDefined();
        // ...and transmission without BLEND writes depth.
        expect(parsed.materials[0].depthWrite).toBe(true);
    });
});

describe('Poly Haven Chandelier_03', () => {
    it('reads the base colour texture named as an opacity map as one, cutting its holes, the glass\'s own colour kept', () => {
        const parsed = parse([
            descriptor('Chandelier_03_glass', { alphaMode: 'BLEND', transmission: { factor: 0.7 } }, {
                baseColor: [0.17, 0.17, 0.17],
                // Its ARM map, shared with the brass, is dielectric where the glass samples it.
                textures: { baseColorTexture: 0, metallicRoughnessTexture: 1 },
                materialExtras: extrasOfGltfExtensions({ KHR_materials_transmission: { transmissionFactor: 0.7 } }),
            }),
        ], [jpg('Chandelier_03_opacity_1k.jpg'), jpg('Chandelier_03_arm_1k.jpg')], ['Chandelier_03_opacity.png', 'Chandelier_03_metallic-Chandelier_03_roughness']);
        applyImportRules(parsed, facts({ '0|0': { red: 'binary' }, '0|1': { metalShare: 0.02 } }, {}, parsed), { route: 'gltf' });
        const glass = parsed.materials[0];
        expect(glass.textures.baseColorTexture).toBeUndefined();
        expect(glass.textures.mask).toBe(0);
        expect(glass.opacityFromMask).toBe(false);
        expect(glass.alphaCutoff).toBe(0.5);
        expect(glass.baseColor).toEqual([0.17, 0.17, 0.17]);
        const r = glass.materialExtras!.refraction!;
        expect(r.refractBaseTint).toBe(1);                   // glTF transmission: tinted by the base colour
        expect(r.opacity).toBeCloseTo(0.3);
        expect(glass.depthWrite).toBeFalsy();
    });
});

describe('Poly Haven alarm_clock_01', () => {
    it('finds the glass face\'s opacity map beside the shared diffuse', () => {
        const parsed = parse([descriptor('alarm_clock_01_Glass', { alphaMode: 'BLEND' }, { textures: { baseColorTexture: 0 } })],
                             [jpg('alarm_clock_01_diff_1k.jpg')], ['alarm_clock_01_diff']);
        const sidecars = ['alarm_clock_01_diff_1k.jpg', 'alarm_clock_01_opacity_1k.png'];
        applyImportRules(parsed, facts({ '0|file:alarm_clock_01_opacity_1k.png': { red: 'blend' } }, {}, parsed), { route: 'gltf', sidecars });
        expect(parsed.images[parsed.materials[0].textures.mask!]).toEqual({ kind: 'file', fileName: 'alarm_clock_01_opacity_1k.png' });
        expect(parsed.materials[0].materialExtras?.refraction).toBeDefined();
    });

    it('makes glass whose alpha is gone for good clear at Opacity 0.1, and says so', () => {
        const parsed = parse([descriptor('alarm_clock_01_Glass', { alphaMode: 'BLEND' }, { textures: { baseColorTexture: 0 } })],
                             [jpg('alarm_clock_01_diff_1k.jpg')]);
        const notes = applyImportRules(parsed, headerFacts(parsed), { route: 'gltf', sidecars: [] });
        expect(parsed.materials[0].materialExtras?.refraction?.opacity).toBe(0.1);
        expect(notes.some(n => n.rule === 'lost-alpha')).toBe(true);
    });
});

describe('BLEND that hides nothing', () => {
    it('imports opaque when nothing in it is see-through', () => {
        const parsed = parse([descriptor('Cloth', { alphaMode: 'BLEND' }, { textures: { baseColorTexture: 0 } })], [jpg('cloth.jpg')]);
        const notes = applyImportRules(parsed, headerFacts(parsed), { route: 'gltf' });
        expect(parsed.materials[0].transparent).toBe(false);
        expect(notes[0].rule).toBe('opaque');
    });

    it('imports an all-or-nothing alpha as a cutout', () => {
        const parsed = parse([descriptor('Leaves', { alphaMode: 'BLEND' }, { textures: { baseColorTexture: 0 } })], [jpg('leaves.png')]);
        applyImportRules(parsed, facts({ '0|0': { alpha: 'binary' } }, {}, parsed), { route: 'gltf' });
        expect(parsed.materials[0].transparent).toBe(false);
        expect(parsed.materials[0].alphaCutoff).toBe(0.5);
    });

    it('keeps a real blend, with its texture alpha as the coverage', () => {
        const parsed = parse([descriptor('Smoke', { alphaMode: 'BLEND' }, { textures: { baseColorTexture: 0 } })], [jpg('smoke.png')]);
        applyImportRules(parsed, facts({ '0|0': { alpha: 'blend' } }, {}, parsed), { route: 'gltf' });
        const d = parsed.materials[0];
        expect(d.transparent).toBe(true);
        expect(d.alphaFromTexture).toBe(true);
        expect(d.translucentShadow).toBe(true);
        expect(d.materialExtras?.backFacesFirst).toEqual({});
    });

    it('leaves an unmeasured alpha alone', () => {
        const parsed = parse([descriptor('Smoke', { alphaMode: 'BLEND' }, { textures: { baseColorTexture: 0 } })], [jpg('smoke.png')]);
        applyImportRules(parsed, headerFacts(parsed), { route: 'gltf' });
        expect(parsed.materials[0].transparent).toBe(true);
    });
});

describe('the glTF extensions', () => {
    it('writes depth for transmission that is not BLEND, tints by the base colour, and lets through 1 - t', () => {
        const parsed = parse([descriptor('Glass', { transmission: { factor: 0.9 }, metallicFactor: 0 }, {
            materialExtras: extrasOfGltfExtensions({ KHR_materials_transmission: { transmissionFactor: 0.9 } }),
        })], []);
        applyImportRules(parsed, headerFacts(parsed), { route: 'gltf' });
        const d = parsed.materials[0];
        expect(d.depthWrite).toBe(true);
        expect(d.materialExtras!.refraction!.refractBaseTint).toBe(1);
        expect(d.materialExtras!.refraction!.opacity).toBeCloseTo(0.1);
        expect(d.translucentShadow).toBe(true);
    });

    it('sets the scalars a transmission material blurs by to what its roughness map holds there', () => {
        const parsed = parse([descriptor('Glass', { transmission: { factor: 1 } }, {
            textures: { metallicRoughnessTexture: 0 },
            materialExtras: extrasOfGltfExtensions({ KHR_materials_transmission: { transmissionFactor: 1 } }),
        })], [jpg('glass_arm.jpg')]);
        applyImportRules(parsed, facts({ '0|0': { metalShare: 0, mean: [1, 0.08, 0, 1] } }, {}, parsed), { route: 'gltf' });
        const d = parsed.materials[0];
        // Both factors 1: the map-replaces rule shades the same, and the scalars hold the map's values.
        expect(d.factorsScaleMaps).toBe(false);
        expect(d.roughness).toBeCloseTo(0.08);
        expect(d.metallic).toBe(0);
        expect(d.materialExtras?.refraction).toBeDefined();
    });

    it('bakes a transmission texture into the opacity map', () => {
        const parsed = parse([descriptor('Bottle', { transmission: { factor: 1, texture: 0 }, metallicFactor: 0 }, {
            materialExtras: extrasOfGltfExtensions({ KHR_materials_transmission: { transmissionFactor: 1 } }),
        })], [jpg('transmission.png')]);
        expect(bakesWanted(parsed)).toEqual([{ kind: 'transmission', material: 0, texture: 0, factor: 1 }]);
        parsed.images.push({ kind: 'bytes', bytes: new Uint8Array(1), mime: 'image/png', name: 'Bottle_opacity.png' });
        const bakes: BakeResult[] = [{ request: bakesWanted(parsed)[0], images: { mask: 1 } }];
        applyImportRules(parsed, headerFacts(parsed), { route: 'gltf', bakes });
        const d = parsed.materials[0];
        expect(d.textures.mask).toBe(1);
        expect(d.opacityFromMask).toBe(true);
        expect(d.materialExtras!.refraction!.opacity).toBe(1);
    });

    it('reads KHR_materials_specular and _ior into the reflectance', () => {
        const parsed = parse([
            descriptor('Half', { specular: { factor: 0.25, color: [1, 1, 1] } }),
            descriptor('Water', { ior: 1.33 }),
        ], []);
        applyImportRules(parsed, headerFacts(parsed), { route: 'gltf' });
        expect(parsed.materials[0].reflectance).toBeCloseTo(0.25);
        expect(parsed.materials[1].reflectance).toBeCloseTo(Math.sqrt(Math.pow(0.33 / 2.33, 2) / 0.16));
    });

    it('converts spec/gloss factors, and makes unlit materials Basic', () => {
        const parsed = parse([
            descriptor('Gold', { specGloss: { diffuse: [0, 0, 0, 1], specular: [1, 0.766, 0.336], glossiness: 0.8 } }),
            descriptor('Sign', { unlit: true }, { baseColor: [0.5, 0.5, 0.5] }),
        ], []);
        applyImportRules(parsed, headerFacts(parsed), { route: 'gltf' });
        expect(parsed.materials[0].metallic).toBeGreaterThan(0.95);
        expect(parsed.materials[0].roughness).toBeCloseTo(0.2);
        expect(parsed.materials[1].shading).toBe('basic');
        const m = materialFromDescriptor(parsed.materials[1], {});
        expect(m.type).toBe('basic');
        // Linear 0.5 as Basic's sRGB-authored colour.
        expect(m.properties.get('color')[0]).toBeCloseTo(Math.pow(0.5, 1 / 2.2));
    });

    it('turns on glTF\'s map rule on every imported PBR material', () => {
        const parsed = parse([descriptor('Plain', {})], []);
        applyImportRules(parsed, headerFacts(parsed), { route: 'gltf' });
        const m = materialFromDescriptor(parsed.materials[0], {});
        expect(m.properties.get('factorsScaleMaps')).toBe(true);
    });
});

describe('FBX', () => {
    it('reads opacity from the transparency factor, the opacity or the transparent colour', () => {
        expect(fbxOpacityOf({ transparencyFactor: 0.6 })).toEqual({ alpha: 0.4, source: 'TransparencyFactor' });
        // Factor 1 with a black colour: what exporters write for an opaque material.
        expect(fbxOpacityOf({ transparencyFactor: 1, transparentColor: [0, 0, 0] }).alpha).toBe(1);
        expect(fbxOpacityOf({ transparencyFactor: 0, opacity: 0.5 })).toEqual({ alpha: 0.5, source: 'Opacity' });
        expect(fbxOpacityOf({ transparencyFactor: 1, transparentColor: [0.7, 0.7, 0.7] })).toEqual({ alpha: expect.closeTo(0.3), source: 'TransparentColor' });
        expect(fbxOpacityOf({})).toEqual({ alpha: 1, source: 'none' });
    });

    it('reads 3ds Max, Maya and Arnold transmission', () => {
        expect(fbxTransmissionOf({ '3dsMax|Parameters|transparency': 0.9, '3dsMax|Parameters|trans_color': [0.2, 0.5, 0.2],
                                   '3dsMax|Parameters|trans_ior': 1.5 }))
            .toEqual({ weight: 0.9, color: [0.2, 0.5, 0.2], ior: 1.5 });
        expect(fbxTransmissionOf({ 'Maya|transmission': 1, 'Maya|transmissionColor': [1, 1, 1], 'Maya|specularIOR': 1.33 }))
            .toEqual({ weight: 1, color: [1, 1, 1], ior: 1.33 });
        expect(fbxTransmissionOf({ 'Maya|transmission': 0 })).toBeNull();
        expect(fbxTransmissionOf({ DiffuseColor: [1, 1, 1] })).toBeNull();
    });

    it('carries the file\'s transparency and opacity map into the conversion\'s materials', () => {
        const parsed = parse([descriptor('Window', {}, { textures: { baseColorTexture: 0 } })], [jpg('window_diffuse.jpg')]);
        applyFbxMaterials(parsed, {
            embedded: [{ name: 'window_alpha.png', bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' }],
            materials: [{ name: 'Window', slots: { TransparentColor: 'window_alpha.png' }, props: { TransparencyFactor: 0.7 } }],
            application: 'Maya 2024',
        }, []);
        const d = parsed.materials[0];
        expect(d.source!.alphaMode).toBe('BLEND');
        expect(d.source!.opacityFactor).toBeCloseTo(0.3);
        expect(d.source!.opacityMap).toBe(true);
        expect(parsed.images[d.textures.mask!]).toMatchObject({ kind: 'bytes', mime: 'image/png' });
        expect(d.source!.notes!.some(n => /Maya/.test(n.message))).toBe(true);

        applyImportRules(parsed, facts({ '0|1': { red: 'blend' } }, {}, parsed), { route: 'fbx' });
        expect(d.materialExtras?.refraction).toBeDefined();   // a see-through "Window": glass
        expect(d.opacityFromMask).toBe(true);
    });

    it('makes a transmission material glass in its own colour', () => {
        const parsed = parse([descriptor('Bottle', {}, {})], []);
        applyFbxMaterials(parsed, { embedded: [], materials: [{ name: 'Bottle', slots: {},
            props: { 'Maya|transmission': 0.95, 'Maya|transmissionColor': [0.3, 0.6, 0.3] } }] }, []);
        applyImportRules(parsed, headerFacts(parsed), { route: 'fbx' });
        const r = parsed.materials[0].materialExtras!.refraction!;
        expect(r.refractBaseTint).toBe(0);
        expect(r.refractAbsorbColor).toEqual([0.3, 0.6, 0.3]);
        expect(r.opacity).toBeCloseTo(0.05);
    });
});

describe('OBJ', () => {
    const output = (name: string, over: Partial<OutputMaterial> = {}): OutputMaterial => ({
        name, diffuse: [0.8, 0.8, 0.8], specular: [0, 0, 0], ambient: [0, 0, 0], emissive: [0, 0, 0], shininess: 0, opacity: 1,
        texturesPaths: {}, texturesData: {}, ...over,
    });
    const assimp = (materials: OutputMaterial[]): AssimpParseResult => ({
        meshes: materials.map((_, i) => ({ name: `m${i}`, positions: new Float32Array(9), normals: new Float32Array(9),
            uvs: new Float32Array(6), tangents: new Float32Array(0), bitangents: new Float32Array(0),
            indices: new Uint32Array([0, 1, 2]), materialIndex: i })),
        materials: materials.map(m => ({ name: m.name, material: m })),
    });

    it('imports illum glass as refracting glass in its Tf colour, and leaves a bare Tf 1 1 1 opaque', () => {
        const mtl = readMtl(`newmtl Green\nKd 0.1 0.1 0.1\nTf 0.4 0.9 0.5\nNi 1.33\nd 0.2\nillum 7\n\nnewmtl Plain\nKd 0.5 0.5 0.5\nTf 1 1 1\nNi 1.5\nNs 250\nillum 2\n`);
        const parsed = assimp([output('Green'), output('Plain')]);
        const pbr = objPbrOf(parsed, mtl, []);
        const asGltf = objAsParseResult(parsed, pbr);
        applyImportRules(asGltf, headerFacts(asGltf), { route: 'obj' });
        const [green, plain] = pbr.materials;
        const r = green.materialExtras!.refraction!;
        expect(r.refractIor).toBe(1.33);
        expect(r.refractBaseTint).toBe(0);
        expect(r.refractAbsorbColor).toEqual([0.4, 0.9, 0.5]);
        expect(r.refractThickness).toBeGreaterThan(0);
        expect(r.opacity).toBeCloseTo(0.2);
        expect(plain.materialExtras?.refraction).toBeUndefined();
        expect(plain.transparent).toBe(false);
        expect(plain.roughness).toBeCloseTo(0.5);
    });

    it('reads d and Tr, and a map_d as the opacity map', () => {
        const mtl = readMtl(`newmtl A\nd 0.4\n\nnewmtl B\nTr 0.25\n\nnewmtl C\nTr 1\n\nnewmtl D\nmap_d leaf_alpha.png\n`);
        const parsed = assimp([output('A'), output('B'), output('C'), output('D')]);
        const pbr = objPbrOf(parsed, mtl, ['leaf_alpha.png']);
        const asGltf = objAsParseResult(parsed, pbr);
        applyImportRules(asGltf, facts({ '3|0': { red: 'binary' } }, {}, asGltf), { route: 'obj' });
        const [a, b, c, d] = pbr.materials;
        expect(a.transparent).toBe(true);
        expect(a.opacity).toBeCloseTo(0.4);
        expect(b.opacity).toBeCloseTo(0.75);
        expect(c.transparent).toBe(false);           // `Tr 1` alone: an old exporter's d
        expect(d.textures.mask).toBe(0);
        expect(d.transparent).toBe(false);            // an all-or-nothing map_d: a cutout
        expect(d.alphaCutoff).toBe(0.5);
    });
});
