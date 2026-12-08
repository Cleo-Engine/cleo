import type { AssimpParseResult, OutputMaterial } from './assimpLoader';
import type { GltfImageSource, GltfMaterialDescriptor, GltfParseResult } from './gltfLoader';
import type { ImportNote, MaterialSource } from './importMaterialRules';
import { isGlassIllum, roughnessFromShininess, type MtlLibrary, type MtlMaterial } from './mtlReader';

/**
 * An OBJ (and anything else read through assimp's JSON route) described as glTF-shaped PBR materials, so it imports
 * through the same import rules and the same material builder as a glTF and an FBX (utils/importMaterialRules.ts,
 * utils/materialFromDescriptor.ts) instead of as Blinn-Phong. What assimp read is the floor; the .mtl's own text
 * (utils/mtlReader.ts), where there is one, adds what assimp's reading loses -- the illum glass models, `Tf`, `Tr`,
 * the PBR extension -- by Blender's conventions:
 *
 *   base colour   Kd (map_Kd)                 roughness  Pr (map_Pr), else 1 - sqrt(Ns / 1000)
 *   metallic      Pm (map_Pm), else 0         specular   map_Ks, as a specular level
 *   emission      Ke (map_Ke); Ke above 1 is its strength
 *   opacity       d, else 1 - Tr (a lone `Tr 1`, which some exporters wrote meaning d, is read as opaque)
 *   opacity map   map_d                       normal     norm / map_Bump
 *   glass         illum 4, 6, 7 or 9: refracting, at Ni, in its own colour Tf
 */

type Rgb = [number, number, number];

/** The PBR description of a parsed assjson model: its materials and the images they reference. */
export interface ObjPbr {
    materials: GltfMaterialDescriptor[];
    images: GltfImageSource[];
    imageNames: (string | undefined)[];
    /** What the import rules changed (set after they run). */
    notes?: ImportNote[];
}

/**
 * Describe `parsed`'s materials as PBR, reading `mtl` (merged from every .mtl uploaded) for what assimp lost.
 * `fileNames` are the uploaded files', for an image reference to resolve against.
 */
export function objPbrOf(parsed: AssimpParseResult, mtl: MtlLibrary | null, fileNames: readonly string[]): ObjPbr {
    const images: GltfImageSource[] = [];
    const imageNames: (string | undefined)[] = [];
    const imageIndex = new Map<string, number>();
    const image = (path: string | undefined, data: string | undefined): number | undefined => {
        if (!path && !data) return undefined;
        const key = data ? `data:${path ?? images.length}` : `file:${path!.toLowerCase()}`;
        const known = imageIndex.get(key);
        if (known !== undefined) return known;
        const base = path ? path.split(/[\\/]/).pop()! : undefined;
        let source: GltfImageSource;
        if (data) source = { kind: 'dataUri', uri: data };
        else {
            const file = fileNames.find(f => f.toLowerCase() === base!.toLowerCase());
            source = file ? { kind: 'file', fileName: file } : { kind: 'missing', uri: base };
        }
        const index = images.length;
        images.push(source);
        imageNames.push(base);
        imageIndex.set(key, index);
        return index;
    };
    const byName = new Map((mtl?.materials ?? []).map(m => [m.name, m]));
    const materials = parsed.materials.map(({ material: a }) => describe(a, byName.get(a.name), image));
    return { materials, images, imageNames };
}

function describe(a: OutputMaterial, m: MtlMaterial | undefined,
                  image: (path: string | undefined, data: string | undefined) => number | undefined): GltfMaterialDescriptor {
    const notes: NonNullable<MaterialSource['notes']> = [];
    const kd: Rgb = m?.Kd ?? a.diffuse ?? [1, 1, 1];
    const ns = m?.Ns ?? a.shininess;
    const roughness = m?.Pr ?? (typeof ns === 'number' && Number.isFinite(ns) && ns > 0 ? roughnessFromShininess(ns) : 1);
    const metallic = m?.Pm ?? 0;

    // Opacity: `d` first. `Tr` is 1 - d, except that a lone `Tr 1` is how some exporters wrote d -- opaque.
    let opacity = 1;
    if (m?.d !== undefined) opacity = m.d;
    else if (m?.Tr !== undefined) {
        if (m.Tr >= 0.999) notes.push({ rule: 'transparency', message: 'Its `Tr 1` is read as opaque: some exporters wrote Tr meaning d.' });
        else opacity = 1 - m.Tr;
    } else if (typeof a.opacity === 'number' && a.opacity > 0) opacity = a.opacity;
    opacity = Math.min(1, Math.max(0, opacity));

    // Emission: a colour above 1 carries its strength (Blender splits it the same way).
    const ke: Rgb = m?.Ke ?? a.emissive ?? [0, 0, 0];
    const strength = Math.max(1, ke[0], ke[1], ke[2]);
    const emissiveFactor = ke.map(c => c / strength) as Rgb;

    const textures: GltfMaterialDescriptor['textures'] = {};
    const base = image(m?.maps.Kd ?? a.texturesPaths.base, a.texturesData.base);
    if (base !== undefined) textures.baseColorTexture = base;
    const normal = image(m?.maps.norm ?? m?.maps.bump ?? a.texturesPaths.normal, a.texturesData.normal);
    if (normal !== undefined) textures.normalMap = normal;
    const emissive = image(m?.maps.Ke ?? a.texturesPaths.emissive, a.texturesData.emissive);
    if (emissive !== undefined) textures.emissiveMap = emissive;
    const specular = image(m?.maps.Ks ?? a.texturesPaths.specular, a.texturesData.specular);
    if (specular !== undefined) textures.specularMap = specular;
    const rough = image(m?.maps.Pr, undefined);
    if (rough !== undefined) textures.roughnessMap = rough;
    const metal = image(m?.maps.Pm, undefined);
    if (metal !== undefined) textures.metallicMap = metal;
    const mask = image(m?.maps.d ?? a.texturesPaths.mask, a.texturesData.mask);
    if (mask !== undefined) textures.mask = mask;

    const glass = isGlassIllum(m?.illum);
    const tf = m?.Tf;
    const source: MaterialSource = {
        alphaMode: opacity < 0.999 || mask !== undefined || glass ? 'BLEND' : 'OPAQUE',
        opacityFactor: opacity,
        metallicFactor: metallic,
        ...(mask !== undefined ? { opacityMap: true } : {}),
        ...(glass ? { glass: true } : {}),
        ...(glass && tf && tf.some(c => c < 0.999) ? { transmissionColor: [...tf] as Rgb } : {}),
        ...(m?.Ni !== undefined && m.Ni > 1 && m.Ni <= 3 ? { ior: m.Ni } : {}),
        ...(notes.length ? { notes } : {}),
    };
    return {
        name: a.name,
        baseColor: [kd[0], kd[1], kd[2]],
        metallic,
        roughness,
        opacity,
        emissiveFactor,
        emissiveIntensity: strength,
        // OBJ says nothing about sides; one-sided, as Blender and Unity import it.
        doubleSided: false,
        transparent: source.alphaMode === 'BLEND',
        alphaCutoff: 0,
        textures,
        source,
    };
}

/** The assjson model as the import rules' glTF-shaped input (no skins, no clips), sharing `pbr`'s arrays. */
export function objAsParseResult(parsed: AssimpParseResult, pbr: ObjPbr): GltfParseResult {
    return {
        meshes: parsed.meshes.map(m => ({
            name: m.name,
            geometry: { positions: m.positions, normals: m.normals, uvs: m.uvs, tangents: m.tangents, bitangents: m.bitangents, indices: m.indices },
            materialIndex: m.materialIndex,
        })),
        materials: pbr.materials,
        images: pbr.images,
        imageNames: pbr.imageNames,
        skins: [],
        animations: [],
    };
}
