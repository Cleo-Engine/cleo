// A parsed glTF (GLTFLoader.parseDescriptorsFromFiles, worker-safe) made into live models and materials: geometry
// adopted from the parse, materials from their descriptors, images registered as textures. Main thread only (it makes
// textures). Apart from the model file loader (../loader.ts, which also reads every other format through assimp), so
// a published application that loads a model from a URL (src/remote/modelFromUrl.ts) carries this and not assimp.

import { Geometry } from "../../core/geometry";
import { Material } from "../material";
import type { AssimpTextureSlots } from "./assimpLoader";
import type { ImportTransform, GltfParseResult, GltfImageSource } from "./gltfLoader";
import type { ImportNote } from "./importMaterialRules";
import { materialFromDescriptor } from "./materialFromDescriptor";
import { Model } from "../model";
import { AnimatedModel } from "../../animation/animatedModel";
import { completeMorphNormals, weldWithMorphs } from '../../animation/morphImport';
import { TextureManager } from "../systems/textureManager";
import { Logger } from "../../core/logger";

/** One texture reference a model made that did not end up as a texture. */
export type UnresolvedTexture = {
    /** Basename of the image the model asked for. The import review matches uploaded files against this. */
    name: string;
    /** Where it was referenced from, e.g. "BodyMat · base colour". Display only. */
    from: string;
};

/**
 * Texture references a model made that did not become a texture. `missingFiles` are images absent from
 * the upload, which the user can supply; `unloadable` are references no file can repair.
 */
export type TextureLoadReport = {
    missingFiles: UnresolvedTexture[], unloadable: UnresolvedTexture[],
    /** What the import rules changed in the model's materials, and why (graphics/utils/importMaterialRules.ts). */
    materials?: ImportNote[],
};


/** Human-readable name for a texture slot, for the "where did this come from" line. */
export const SLOT_LABELS: Record<string, string> = {
    base: 'base colour', baseColorTexture: 'base colour',
    specular: 'specular', normal: 'normal map', normalMap: 'normal map',
    emissive: 'emissive', emissiveMap: 'emissive',
    mask: 'opacity mask', reflectivity: 'reflectivity', specularMap: 'specular',
    metallicRoughnessTexture: 'metallic/roughness', occlusionMap: 'occlusion',
};

/** Last path segment, splitting on both separators (model files often carry Windows-style paths). */
export function textureBaseName(path: string): string {
    return path.split(/[\\/]/).pop() || path;
}

/** An id like `base`, or `base (2)` if that is already registered. Ids are user-visible names here. */
export function uniqueTextureId(base: string): string {
    const taken = TextureManager.Instance.textures;
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) {
        const candidate = `${base} (${n})`;
        if (!taken.has(candidate)) return candidate;
    }
}

/**
 * Register a parsed model's images as textures, in order: the ids (undefined where an image could not be had), with
 * what could not be reported. `fromOf` names where an image was referenced from, for the report.
 */
export function registerImages(images: readonly GltfImageSource[], files: File[], report: TextureLoadReport | undefined,
                        fromOf: (index: number) => string, linear: ReadonlySet<number> = new Set()): (string | undefined)[] {
    return images.map((image, i): string | undefined => {
        const from = fromOf(i);
        // A map only ever read as data is tagged linear (authoring intent: TextureConfig.colorSpace).
        const cfg = { wrapping: 'repeat' as const, ...(linear.has(i) ? { colorSpace: 'linear' as const } : {}) };
        try {
            switch (image.kind) {
                // A map baked at import carries its own name (graphics/utils/importMaterials.ts): registered under it.
                case 'bytes': return TextureManager.Instance.addTextureFromBytes(image.bytes, image.mime, { ...cfg, mipMap: false },
                                                                                   image.name ? uniqueTextureId(image.name) : undefined);
                case 'dataUri': return TextureManager.Instance.addTextureFromBase64(image.uri, { ...cfg, mipMap: false });
                case 'file': {
                    const file = files.find(f => f.name === image.fileName)
                        ?? files.find(f => f.name.toLowerCase() === image.fileName.toLowerCase());
                    if (!file) { report?.missingFiles.push({ name: image.fileName, from }); return undefined; }
                    return TextureManager.Instance.addTextureFromFile(file, cfg, uniqueTextureId(file.name));
                }
                case 'path': return TextureManager.Instance.addTextureFromPath(image.uri, cfg);
                default:
                    // A named URI is an absent file the user can supply, so it is missingFiles (which
                    // drives the review modal's picker) rather than unloadable, which reads as unfixable.
                    if (image.uri) report?.missingFiles.push({ name: textureBaseName(image.uri), from });
                    else report?.unloadable.push({ name: `image #${i}`, from });
                    return undefined;
            }
        } catch (error) {
            Logger.print('warn', ['Failed to load texture:', error], 'Loader');
            report?.unloadable.push({ name: `image #${i}`, from });
            return undefined;
        }
    });
}

/** The slots whose maps hold data, not colour. */
const DATA_SLOTS = new Set(['metallicRoughnessTexture', 'normalMap', 'occlusionMap', 'mask', 'specularMap', 'metallicMap', 'roughnessMap']);

/** The images every material reads only through data slots: the ones to tag linear. */
export function dataOnlyImages(materials: readonly { textures: Record<string, number | undefined> }[]): Set<number> {
    const data = new Set<number>(), colour = new Set<number>();
    for (const m of materials)
        for (const [slot, index] of Object.entries(m.textures))
            if (index !== undefined) (DATA_SLOTS.has(slot) ? data : colour).add(index);
    for (const index of colour) data.delete(index);
    return data;
}

/**
 * `recovered` re-attaches texture slots that assimp's glTF2 EXPORTER dropped, by material index.
 *
 * Only the .fbx/.glb route supplies it, and only because that route is a detour: the file is
 * converted to glTF2 first (for skinning, node transforms and PBR slots) and the exporter emits
 * `baseColorTexture` and little else — FBX's `Bump` channel reaches assimp as
 * `aiTextureType_HEIGHT`, which it does not look for, and it has nowhere to put `AMBIENT` or
 * `SPECULAR` at all. Read back from the same scene via `readAssimpTextureSlots` and merged here so
 * the images are registered through the SAME `uniqueTextureId` path as the glTF's own, rather than
 * racing Studio's uploader for the name. A slot the glTF did provide always wins.
 */
export function assembleGltfModels(
    parsed: GltfParseResult,
    files: File[],
    report?: TextureLoadReport,
    recovered?: AssimpTextureSlots[],
    /**
     * Auto-smooth angle for the weld, in degrees; 0 leaves the mesh exactly as it arrived.
     *
     * Faces meeting at less than this share a normal, faces meeting at more keep their own. 45 is
     * the default the importer passes: the scanned branch that prompted it has a 25.6 degree median
     * dihedral with an 80.4 degree p90, so 45 smooths the surface and leaves the real bark creases
     * hard. A uv seam always splits regardless — averaging a tangent across one is wrong.
     */
    weldCreaseDeg: number = 0
): { name: string, model: Model | AnimatedModel, transform?: ImportTransform, bone?: { node: number; name?: string; offset: number[] };
     /** The source's name for the mesh's material, when it has one. */
     materialName?: string;
     /** The `extras` of the file's node drawing it (see GltfMeshDescriptor.extras). */
     extras?: Record<string, unknown> }[] {
    const materials = assembleGltfMaterials(parsed, files, report, recovered);

    return parsed.meshes.map(mesh => {
        const g = mesh.geometry;
        // Adopts the typed arrays directly — they may have been transferred from a worker.
        //
        // `g.bitangents`, NOT `[]`. `Geometry`'s constructor recomputes the whole frame whenever
        // EITHER array is missing, so passing an empty one here threw away the glTF's authored
        // `TANGENT` — and the handedness `gltfLoader` decodes out of its `w` — on every mesh that
        // came through this path, which is the exact failure that decode exists to prevent. The
        // worker's transferable list already carries them.
        const raw = new Geometry(g.positions, g.normals, g.uvs, g.tangents, g.bitangents, g.indices).setLightmapUVs(g.lightmapUVs);
        // WELD, because this route unwelds. Assimp's glTF2 exporter runs `MakeVerboseFormat`, so
        // every triangle arrives owning its own three vertices — measured on a scanned branch, 1963
        // authored positions became 11823 vertices under an identity index buffer. Nothing shared
        // means nothing interpolates ACROSS an edge, so the shading normal jumps at every triangle
        // boundary (55.8 degrees median between corners at one position, while each sat 9.4 degrees
        // from its own face) and `_calculateTangents` degenerates to per-face. Both the lighting and
        // the parallax chart come out faceted, and no amount of per-pixel interpolation can fix data
        // that is not smooth. `weldSmooth` is a no-op on an already-shared mesh.
        //
        // A skinned mesh's joint indices and weights go THROUGH the weld: it renumbers the vertices,
        // and arrays left in the old order hand every vertex another vertex's bones — invisible in
        // the bind pose, an explosion of the mesh as soon as a clip moves a bone.
        // Morphs too: a morph signature joins the weld key and the morphs follow the renumbering.
        const skinned = !!(mesh.jointIndices && mesh.jointWeights);
        let geometry = raw;
        let jointIndices = mesh.jointIndices, jointWeights = mesh.jointWeights;
        let morphs = mesh.morph?.targets ?? null;
        if (weldCreaseDeg > 0) {
            const welded = weldWithMorphs(raw, weldCreaseDeg,
                skinned ? { indices: mesh.jointIndices!, weights: mesh.jointWeights! } : null, morphs);
            geometry = welded.geometry;
            if (skinned) { jointIndices = welded.jointIndices; jointWeights = welded.jointWeights; }
            morphs = welded.morphs;
        }
        const material = materials[mesh.materialIndex] ?? Material.PBR({});

        const model = skinned
            ? new AnimatedModel(
                geometry, material,
                mesh.skinIndex !== undefined ? parsed.skins[mesh.skinIndex] : undefined,
                jointIndices, jointWeights, parsed.animations)
            : new Model(geometry, material);
        if (morphs && model instanceof AnimatedModel) {
            // Normal deltas measured for the morphs a file left without (the worker usually did it already).
            model.morphTargets = completeMorphNormals(geometry, morphs);
            model.morphDefaults = { ...(mesh.morph?.defaults ?? {}) };
        }

        const materialName = parsed.materials[mesh.materialIndex]?.name;
        return { name: mesh.name, model, transform: mesh.transform, ...(mesh.bone ? { bone: mesh.bone } : {}), ...(mesh.extras ? { extras: mesh.extras } : {}),
                 ...(materialName ? { materialName } : {}) };
    });
}

/**
 * The engine materials of a parsed glTF, one per `parsed.materials` entry, their images registered as
 * textures (the glTF's own and, by `recovered`, the slots assimp's exporter dropped). The half of
 * {@link assembleGltfModels} that makes materials, for callers that build their own geometry from the
 * same parse. Main thread only: it creates textures.
 */
export function assembleGltfMaterials(parsed: GltfParseResult, files: File[], report?: TextureLoadReport,
                                    recovered?: AssimpTextureSlots[]): Material[] {
    const cfg = { wrapping: 'repeat' as const };

    // Which material/slot first referenced each image, so an unresolved one can name its origin.
    const referencedBy = new Map<number, string>();
    parsed.materials.forEach((d, mi) => {
        for (const [slot, index] of Object.entries(d.textures) as [string, number | undefined][])
            if (index !== undefined && !referencedBy.has(index))
                referencedBy.set(index, `material ${mi} · ${SLOT_LABELS[slot] ?? slot}`);
    });

    const textureIds = registerImages(parsed.images, files, report, i => referencedBy.get(i) ?? `image #${i}`,
                                      dataOnlyImages(parsed.materials));

    // A recovered slot names a file by whatever path the authoring tool wrote
    // (`..\..\ScanForge\foo_Normal.jpg`), so it is matched on BASENAME against the upload — the same
    // rule `findFile` uses for the glTF's own relative URIs. Memoised, because several slots and
    // several materials routinely point at one image and each registration is a GPU texture.
    //
    // Images EMBEDDED in the source come first: an .fbx usually carries its maps inside it, and
    // looking only at the upload reported every one of them as "missing, link it manually".
    const recoveredIds = new Map<string, string | undefined>();
    const embedded = parsed.embedded ?? [];
    const resolveRecovered = (raw: string | undefined, from: string): string | undefined => {
        if (!raw) return undefined;
        const base = textureBaseName(raw);
        if (recoveredIds.has(base)) return recoveredIds.get(base);
        const inside = embedded.find(e => e.name.toLowerCase() === base.toLowerCase());
        const file = inside ? undefined : files.find(f => f.name.toLowerCase() === base.toLowerCase());
        let id: string | undefined;
        if (inside) {
            try { id = TextureManager.Instance.addTextureFromBytes(inside.bytes, inside.mime, { ...cfg, mipMap: false }); }
            catch (error) {
                Logger.print('warn', ['Failed to load embedded texture:', error], 'Loader');
                report?.unloadable.push({ name: base, from });
            }
        } else if (!file) report?.missingFiles.push({ name: base, from });
        else {
            try { id = TextureManager.Instance.addTextureFromFile(file, cfg, uniqueTextureId(file.name)); }
            catch (error) {
                Logger.print('warn', ['Failed to load recovered texture:', error], 'Loader');
                report?.unloadable.push({ name: base, from });
            }
        }
        recoveredIds.set(base, id);
        return id;
    };

    const materials = parsed.materials.map((d, mi) => {
        const textures: any = {};
        for (const [slot, index] of Object.entries(d.textures) as [string, number | undefined][])
            if (index !== undefined) textures[slot] = textureIds[index];

        // Never over a slot the glTF itself filled: the conversion is the thing that lost these, so
        // anything that survived it is the more trustworthy of the two.
        const extra = recovered?.[mi];
        if (extra) {
            for (const [slot, raw] of Object.entries(extra) as [string, string | undefined][]) {
                if (!raw || textures[slot] !== undefined) continue;
                const id = resolveRecovered(raw, `material ${mi} · ${SLOT_LABELS[slot] ?? slot}`);
                if (id) textures[slot] = id;
            }
        }

        return materialFromDescriptor(d, textures);
    });
    if (report && parsed.notes?.length) report.materials = [...(report.materials ?? []), ...parsed.notes];
    return materials;
}
