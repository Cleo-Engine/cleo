import { Geometry } from "../core/geometry";
import { Material } from "./material";
import { OutputMaterial, AssimpParseResult, loadAssimpModel, parseMaterial, convertToGltf2FromFiles, parseAssimpFiles } from "./utils/assimpLoader";
import { GLTFLoader, ImportTransform } from "./utils/gltfLoader";
import { materialFromDescriptor } from "./utils/materialFromDescriptor";
export { materialFromDescriptor };
// A cycle (model.ts imports Loader), but benign: Model is only referenced inside method bodies.
import { Model } from "./model";
import { AnimatedModel, Animation, Skin } from "../animation/animatedModel";
import { TextureManager } from "./systems/textureManager";
import { Logger } from "../core/logger";
import { loadImage, imageToArray } from "./imageLoad";

/** Resolve an asset path against the current environment's base path. */

// The glTF assembly (and the texture helpers it shares with the assimp route) is its own module, so a published
// application that reads a model from a URL carries it without the assimp reader this file brings.
export { uniqueTextureId, type UnresolvedTexture, type TextureLoadReport } from "./utils/gltfAssemble";
import { assembleGltfModels, assembleGltfMaterials, dataOnlyImages, registerImages, SLOT_LABELS, textureBaseName, uniqueTextureId, type TextureLoadReport } from "./utils/gltfAssemble";

export class Loader {
    /**
     * Load models from file paths, detecting glTF automatically. For skinned glTF use
     * {@link loadAnimatedModelsFromPath} instead.
     */
    public static async loadModelsFromPath(filePaths: string[]): Promise<{name: string, geometry: Geometry, material: Material, transform?: ImportTransform}[]> {
        // Check if this is a GLTF file
        const mainFile = filePaths[0];
        if (mainFile && mainFile.toLowerCase().endsWith('.gltf')) {
            const gltfLoader = new GLTFLoader();
            return await gltfLoader.loadFromPath(mainFile);
        }

        // Fall back to Assimp loader for other formats
        return new Promise(async (resolve, reject) => {
            const output: {name: string, geometry: Geometry, material: Material }[] = [];
    
            const res = await loadAssimpModel(filePaths);

            const materials: { name: string; material: OutputMaterial; }[] = [];

            const relativePath = filePaths[0]?.split('/').slice(0, -1).join('/');
    
            Promise.all( res.materials.map(async (mat: any) => { materials.push(await parseMaterial(mat, res.textures)); } ) )
            .then(() => {
                const meshes:{
                    name: any;
                    positions: ([number, number, number] | Float32Array)[];
                    normals: ([number, number, number] | Float32Array)[];
                    tangents: ([number, number, number] | Float32Array)[];
                    bitangents: ([number, number, number] | Float32Array)[];
                    uvs: (Float32Array | [number, number])[];
                    indices: number[];
                    materialindex: any;
                }[] = []
                for (const m of res.meshes) {
                    const name = m.name;
                    const vertices: number[] = m.vertices;
                    const normals: number[] = m.normals;
                    if (!normals) throw new Error(`Mesh ${name} has no normals`);
                    const uvs: number[] = m.texturecoords[0];
                    if (!uvs) throw new Error(`Mesh ${name} has no UVs`);
                    const indices: number[] = m.faces.flat();
        
                    const tangents: number[] = m.tangents;
                    const bitangents: number[] = m.bitangents;
        
                    const positions: [number, number, number][] = [];
                    for (let i = 0; i < vertices.length; i += 3)
                        positions.push([vertices[i], vertices[i + 1], vertices[i + 2]]);
        
                    const normalsVec: [number, number, number][] = [];
                    for (let i = 0; i < normals.length; i += 3)
                        normalsVec.push([normals[i], normals[i + 1], normals[i + 2]]);
        
                    const uvsVec: [number, number][] = [];
                    for (let i = 0; i < uvs.length; i += 2)
                        uvsVec.push([uvs[i], uvs[i + 1]]);
        
                    const tangentsVec: [number, number, number][] = [];
                    for (let i = 0; i < tangents.length; i += 3)
                        tangentsVec.push([tangents[i], tangents[i + 1], tangents[i + 2]]);
        
                    const bitangentsVec: [number, number, number][] = [];
                    for (let i = 0; i < bitangents.length; i += 3)
                        bitangentsVec.push([bitangents[i], bitangents[i + 1], bitangents[i + 2]]);
        
                    meshes.push({name,
                                 positions,
                                 normals: normalsVec,
                                 uvs: uvsVec,
                                 tangents: tangentsVec, 
                                 bitangents: bitangentsVec,
                                 indices, materialindex: m.materialindex});
                }

                // Move helper functions to top-level scope of loadModelsFromPath
                const validateBase64Image = async (base64: string): Promise<boolean> => {
                    return new Promise((resolve) => {
                        const img = new Image();
                        img.onload = () => resolve(true);
                        img.onerror = () => resolve(false);
                        img.src = base64;
                    });
                };

                async function loadTextureSafe(base64: string | undefined, path: string | undefined, fallbackPath: string | undefined) {
                    if (base64) {
                        const isValid = await validateBase64Image(base64);
                        if (isValid) {
                            return TextureManager.Instance.addTextureFromBase64(base64, { wrapping: 'repeat', mipMap: false });
                        } else {
                            Logger.print('warn', ['Base64 texture data is not a valid image, skipping:', base64.slice(0, 50)], 'Loader');
                        }
                    }
                    if (path && !path.startsWith('*')) {
                        return TextureManager.Instance.addTextureFromPath(fallbackPath ?? path, { wrapping: 'repeat' });
                    }
                    return undefined;
                }

                // Replace mesh loop with async/await
                (async () => {
                    for (const mesh of meshes) {
                        const geometry = new Geometry(
                            mesh.positions as [number, number, number][],
                            mesh.normals as [number, number, number][],
                            mesh.uvs as [number, number][],
                            mesh.tangents as [number, number, number][],
                            mesh.bitangents as [number, number, number][],
                            mesh.indices
                        );
                        const matIndex = mesh.materialindex;
                        const materialDescription = materials[matIndex].material;
                        const textures = {
                            base: await loadTextureSafe(materialDescription.texturesData.base, materialDescription.texturesPaths.base, `${relativePath}/${materialDescription.texturesPaths.base}`),
                            specular: await loadTextureSafe(materialDescription.texturesData.specular, materialDescription.texturesPaths.specular, `${relativePath}/${materialDescription.texturesPaths.specular}`),
                            normal: await loadTextureSafe(materialDescription.texturesData.normal, materialDescription.texturesPaths.normal, `${relativePath}/${materialDescription.texturesPaths.normal}`),
                            emissive: await loadTextureSafe(materialDescription.texturesData.emissive, materialDescription.texturesPaths.emissive, `${relativePath}/${materialDescription.texturesPaths.emissive}`),
                            mask: await loadTextureSafe(materialDescription.texturesData.mask, materialDescription.texturesPaths.mask, `${relativePath}/${materialDescription.texturesPaths.mask}`),
                            reflectivity: await loadTextureSafe(materialDescription.texturesData.reflectivity, materialDescription.texturesPaths.reflectivity, `${relativePath}/${materialDescription.texturesPaths.reflectivity}`)
                        };
                        const material = Material.Default({
                            diffuse: materialDescription.diffuse,
                            specular: materialDescription.specular,
                            ambient: materialDescription.ambient,
                            emissive: materialDescription.emissive,
                            shininess: materialDescription.shininess,
                            opacity: materialDescription.opacity,
                            textures
                        });
                        output.push({ name: mesh.name, geometry, material });
                    }
                    const models: { name: string, geometry: Geometry, material: Material }[] = [];
                    for (const m of output) {
                        models.push({
                            name: m.name,
                            geometry: m.geometry,
                            material: m.material
                        });
                    }
                    resolve(models);
                })();
            });
        });

    }

    /**
     * Load models from uploaded files, detecting glTF automatically. For skinned glTF use
     * {@link loadAnimatedModelsFromFile} instead.
     */
    public static async loadModelsFromFile(files: File[]): Promise<{name: string, geometry: Geometry, material: Material, transform?: ImportTransform}[]> {
        // Check if this is a GLTF file
        const gltfFile = files.find(f => /\.(gltf|glb)$/i.test(f.name));
        if (gltfFile) {
            const gltfLoader = new GLTFLoader();
            return await gltfLoader.loadFromFiles(files);
        }

        // Split in two so the expensive half can run in a worker: parseAssimpFiles is pure data.
        return Loader.assembleAssimpModels(await parseAssimpFiles(files), files);
    }

    /**
     * Turn the pure output of `GLTFLoader.parseDescriptorsFromFiles` into live engine objects. Must run
     * on the main thread: it uploads every image as a GPU texture, once, shared across materials.
     */
    /** Live models from a parsed glTF (utils/gltfAssemble.ts `assembleGltfModels`). Main thread only: it makes textures. */
    public static assembleGltfModels(...args: Parameters<typeof assembleGltfModels>): ReturnType<typeof assembleGltfModels> {
        return assembleGltfModels(...args);
    }

    /** The engine materials of a parsed glTF (utils/gltfAssemble.ts `assembleGltfMaterials`). Main thread only. */
    public static assembleGltfMaterials(...args: Parameters<typeof assembleGltfMaterials>): Material[] {
        return assembleGltfMaterials(...args);
    }

    /**
     * Turn the pure output of `parseAssimpFiles` into live `Geometry` and `Material` objects. Must run
     * on the main thread: it creates textures. `files` resolves materials that name a texture by filename.
     */
    public static async assembleAssimpModels(
        parsed: AssimpParseResult,
        files: File[],
        report?: TextureLoadReport
    ): Promise<{ name: string, geometry: Geometry, material: Material, materialName?: string }[]> {
        const validateBase64Image = async (base64: string): Promise<boolean> => {
            return new Promise((resolve) => {
                const img = new Image();
                img.onload = () => resolve(true);
                img.onerror = () => resolve(false);
                img.src = base64;
            });
        };

        const loadTextureFromSources = async (
            texturePath: string | undefined, textureData: string | undefined, id: string, from: string
        ) => {
            // One line per reference: otherwise the only symptom of a failure below is an untextured model.
            if (texturePath)
                Logger.print('info', [`${from}: ${texturePath}${textureData ? ' (embedded data found)' : ''}`], 'Import');

            // First priority: use embedded base64 data if available and valid
            if (textureData) {
                const isValid = await validateBase64Image(textureData);
                if (isValid) {
                    return TextureManager.Instance.addTextureFromBase64(
                        textureData, { wrapping: 'repeat', mipMap: false }, uniqueTextureId(id));
                } else {
                    Logger.print('warn', ['Base64 texture data is not a valid image, skipping:', textureData.slice(0, 50)], 'Loader');
                    report?.unloadable.push({ name: id, from });
                    return undefined;
                }
            }

            if (!texturePath) return undefined;

            // `*N` is assimp's reference to an embedded texture, NOT a filename: reaching here means the
            // parse could not decode it, and searching the upload would report nothing.
            if (texturePath.startsWith('*')) {
                report?.unloadable.push({ name: `embedded texture ${texturePath}`, from });
                return undefined;
            }

            // Second priority: look for texture file in uploaded files
            const textureFileName = textureBaseName(texturePath);
            if (!textureFileName) return undefined;

            const textureFile = files.find(file =>
                file.name.toLowerCase().endsWith(textureFileName.toLowerCase()) ||
                file.name.toLowerCase() === textureFileName.toLowerCase()
            );
            if (!textureFile) {
                report?.missingFiles.push({ name: textureFileName, from });
                return undefined;
            }
            // Named after the file, not a UUID: the id is what the asset explorer shows.
            return TextureManager.Instance.addTextureFromFile(
                textureFile, { wrapping: 'repeat' }, uniqueTextureId(textureFile.name));
        };

        const models: { name: string, geometry: Geometry, material: Material, materialName?: string }[] = [];
        // PBR, through the import rules (graphics/utils/objMaterials.ts): the route every import takes now. The
        // Blinn-Phong build below stays for a result parsed without them.
        if (parsed.pbr) {
            const pbr = parsed.pbr;
            const ids = registerImages(pbr.images, files, report, i => `${pbr.imageNames[i] ?? `image #${i}`}`,
                                       dataOnlyImages(pbr.materials));
            const materials = pbr.materials.map(d => {
                const textures: Record<string, string | undefined> = {};
                for (const [slot, index] of Object.entries(d.textures) as [string, number | undefined][])
                    if (index !== undefined) textures[slot] = ids[index];
                return materialFromDescriptor(d, textures);
            });
            if (report && pbr.notes?.length) report.materials = [...(report.materials ?? []), ...pbr.notes];
            for (const mesh of parsed.meshes) {
                const geometry = new Geometry(mesh.positions, mesh.normals, mesh.uvs, mesh.tangents, mesh.bitangents, mesh.indices)
                    .setLightmapUVs(mesh.lightmapUVs);
                const materialName = pbr.materials[mesh.materialIndex]?.name;
                models.push({ name: mesh.name, geometry, material: materials[mesh.materialIndex] ?? Material.PBR({}),
                              ...(materialName ? { materialName } : {}) });
            }
            return models;
        }
        for (const mesh of parsed.meshes) {
            // Adopts the typed arrays directly; they may have been transferred from a worker.
            const geometry = new Geometry(
                mesh.positions, mesh.normals, mesh.uvs,
                mesh.tangents, mesh.bitangents, mesh.indices).setLightmapUVs(mesh.lightmapUVs);

            const description = parsed.materials[mesh.materialIndex]?.material;
            if (!description) {
                models.push({ name: mesh.name, geometry, material: Material.Default({}) });
                continue;
            }

            const matName = description.name || mesh.name || 'material';
            const slot = (name: keyof AssimpParseResult['materials'][number]['material']['texturesPaths']) =>
                loadTextureFromSources(
                    description.texturesPaths[name], description.texturesData[name],
                    `${matName}_${name}`, `${matName} · ${SLOT_LABELS[name] ?? name}`);

            const textures = {
                base: await slot('base'),
                specular: await slot('specular'),
                normal: await slot('normal'),
                emissive: await slot('emissive'),
                mask: await slot('mask'),
                reflectivity: await slot('reflectivity')
            };

            const material = Material.Default({
                diffuse: description.diffuse,
                specular: description.specular,
                ambient: description.ambient,
                emissive: description.emissive,
                shininess: description.shininess,
                opacity: description.opacity,
                textures
            });
            models.push({ name: mesh.name, geometry, material });
        }
        return models;
    }

    /** Load an image element from a URL or data URI (see imageLoad.ts, which the runtime imports instead). */
    public static loadImage(path: string): Promise<HTMLImageElement> {
        return loadImage(path);
    }

    /** Decode an image from a URL or data URI into RGBA8 pixels (see imageLoad.ts). */
    public static ImageToArray(path: string): Promise<{data: Uint8Array, width: number, height: number}> {
        return imageToArray(path);
    }

    /** Load skinned, animated models from file paths. glTF only; other formats fall back to {@link loadModelsFromPath}. */
    public static async loadAnimatedModelsFromPath(filePath: string): Promise<{name: string, model: AnimatedModel, transform?: ImportTransform}[]> {
        // Check if this is a GLTF file
        if (filePath.toLowerCase().endsWith('.gltf')) {
            const gltfLoader = new GLTFLoader();
            return await gltfLoader.loadAnimatedFromPath(filePath);
        }

        // For non-GLTF files, throw an error since they don't support skeletal animation
        throw new Error('Animated models are only supported for GLTF files. Use loadModelsFromPath for static models.');
    }

    /** Load skinned, animated models from uploaded files. glTF only; other formats fall back to {@link loadModelsFromFile}. */
    public static async loadAnimatedModelsFromFile(files: File[]): Promise<{name: string, model: AnimatedModel, transform?: ImportTransform}[]> {
        // Check if this is a GLTF file
        const gltfFile = files.find(f => /\.(gltf|glb)$/i.test(f.name));
        if (gltfFile) {
            const gltfLoader = new GLTFLoader();
            return await gltfLoader.loadAnimatedFromFiles(files);
        }

        // For non-GLTF files, throw an error since they don't support skeletal animation
        throw new Error('Animated models are only supported for GLTF files. Use loadModelsFromFile for static models.');
    }

    /**
     * Parse animation clips and their source skeleton from an uploaded model file, for retargeting.
     * glTF/glb natively; fbx/obj convert to glTF2 via assimp first. Returns the first model's clips.
     */
    public static async loadAnimationsFromFile(files: File[]): Promise<{ animations: Animation[]; skin: Skin | null }> {
        const hasGltf = files.some(f => /\.(gltf|glb)$/i.test(f.name));
        let parseFiles = files;
        if (!hasGltf) {
            // fbx/obj/… → convert to glTF2 (preserves skeleton + animations + node names).
            parseFiles = await convertToGltf2FromFiles(files);
        }
        const gltfLoader = new GLTFLoader();
        // Works whether or not the file contains a mesh/skin (animation-only files are supported).
        return await gltfLoader.loadAnimationsFromFiles(parseFiles);
    }
}
